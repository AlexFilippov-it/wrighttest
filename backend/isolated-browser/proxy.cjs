'use strict';
// Trusted per-job egress process. All targets are IPv4 pins prepared and
// validated by the host controller; no DNS resolution or outbound discovery.
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const { Buffer } = require('node:buffer');
const {tlsAuthority,MAX_HELLO}=require('./tls-authority.cjs');
const conf = JSON.parse(Buffer.from(process.env.WT_PROXY_CONFIG, 'base64url').toString('utf8'));
const targets = new Map(conf.targets.map(x => [x.origin, x]));
const deadline = Number(conf.deadline);
const budget = Number(conf.budget);
if (!Number.isSafeInteger(budget) || budget < 1 || budget > 10000 || !Number.isSafeInteger(deadline) ||
    deadline <= Date.now() || deadline - Date.now() > 900000 ||
    !targets.size || targets.size > 64 ||
    [...targets.values()].some(t => !net.isIPv4(t.address))) process.exit(1);
const interfaces = Object.values(os.networkInterfaces()).flat().filter(x => x && x.family === 'IPv4' && !x.internal);
const socketPath=process.env.WT_PROXY_SOCKET;
if(socketPath&&!/^\/run\/wt-proxy\/[a-f0-9]{32}\.sock$/.test(socketPath))process.exit(1);
if (!socketPath && interfaces.length !== 1) process.exit(1); // host preview ingress only
const bindAddress = interfaces[0]?.address;
if(socketPath)process.umask(0o077);
let remaining = budget;
let active = 0;
const sockets = new Set();
const server = http.createServer({maxHeaderSize: 16384, requestTimeout: 25000, headersTimeout: 10000}, (req,res) => {
  let target;
  try {
    const u = new URL(req.url);
    target = targets.get(u.origin);
    if (!conf.test || u.protocol !== 'http:' || u.username || u.password || u.hash ||
        !target || !['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'].includes(req.method) ||
        req.headers.upgrade || req.headers['proxy-authorization']) throw Error();
    if (!take()) throw Error();
    // Never use the inbound Host to choose a destination. Pin to the
    // approved literal IP and preserve only the approved target authority.
    const headers = {...req.headers, host:u.host, connection:'close'};
    for (const k of ['proxy-connection','proxy-authorization','keep-alive','upgrade','te','trailer']) delete headers[k];
    const upstream = http.request({hostname:target.address,port:Number(u.port || 80),method:req.method,
      path:u.pathname+u.search,headers,agent:false,timeout:Math.min(25000,Math.max(1,deadline-Date.now()))},r=>{
        res.writeHead(r.statusCode || 502,r.headers); r.pipe(res);
    });
    let closed = false; const finish = ()=>{ if (!closed) {closed=true;active--;} };
    track(upstream);
    upstream.once('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});
    upstream.once('timeout',()=>upstream.destroy());
    upstream.once('close',finish);
    req.once('aborted',()=>upstream.destroy());res.once('close',()=>upstream.destroy());
    req.pipe(upstream);
  } catch {denyHttp(res);}
});
function denyHttp(res){ if(!res.headersSent)res.writeHead(403,{'connection':'close','content-length':'0'});res.end(); }
function denySocket(socket,status=403){if(!socket.destroyed)socket.end('HTTP/1.1 '+status+' Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');}
function take(){if(Date.now()>=deadline||remaining<=0||active>=16)return false;remaining--;active++;return true;}
function track(s){sockets.add(s);s.once('close',()=>sockets.delete(s));}
server.on('connection',s=>{track(s);s.setTimeout(Math.min(30000,Math.max(1,deadline-Date.now())),()=>s.destroy());});
server.on('upgrade',(_r,s)=>denySocket(s));
server.on('connect',(req,client,head)=>{
  let upstream;
  let consumed=false;
  const release=()=>{if(consumed){consumed=false;active--;}};
  try {
    const raw=req.url||'';
    if (!/^[a-zA-Z0-9.-]+:[0-9]{1,5}$/.test(raw)) throw Error();
    const authority=new URL('http://'+raw);
    const port=Number(raw.split(':').at(-1));
    if(port<1||port>65535)throw Error();
    // Playwright's own APIRequestContext uses CONNECT even for plain HTTP.
    // Permit that transport only in the label-verified synthetic test net.
    // Production accepts only CONNECT host:443 for a pinned HTTPS origin.
    const tlsOrigin=new URL('https://'+raw).origin;
    const target=(port===443||conf.privateHttpsOrigins?.includes(tlsOrigin))?targets.get(tlsOrigin):
      conf.test?targets.get(authority.origin):undefined;
    if (!target || !take()) throw Error();
    consumed=true;
    const connect=(initial,respond)=>{
      if(client.destroyed){release();return;}
      upstream=net.connect({host:target.address,port,timeout:Math.min(25000,Math.max(1,deadline-Date.now()))});
      track(upstream);
      upstream.once('connect',()=>{
        if(client.destroyed){upstream.destroy();return;}
        if(respond)client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if(initial.length)upstream.write(initial);client.pipe(upstream);upstream.pipe(client);client.resume();
      });
      upstream.once('error',()=>client.destroy());
      upstream.once('timeout',()=>upstream.destroy());
      upstream.once('close',()=>{release();client.destroy();});
    };
    client.once('error',()=>{release();upstream?.destroy();});
    client.once('close',()=>{release();upstream?.destroy();});
    if(new URL(target.origin).protocol==='https:'){
      // An exact CONNECT authority is not sufficient with a shared IP.
      // Require matching public TLS SNI before opening an upstream socket.
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      let buffered=Buffer.alloc(0);
      const inspect=(chunk)=>{
        if(buffered.length+chunk.length>MAX_HELLO){client.destroy();return;}
        buffered=Buffer.concat([buffered,chunk]);
        const ok=tlsAuthority(buffered,new URL(target.origin).hostname,!!conf.test);
        if(ok===null)return;
        client.removeListener('data',inspect);client.pause();
        if(!ok){client.destroy();return;}
        try{connect(buffered,false);}catch{client.destroy();}
      };
      client.on('data',inspect);if(head.length)inspect(head);
    }else connect(head,true);
  } catch {release();denySocket(client);}
});
server.on('clientError',(_e,s)=>denySocket(s,400));
if(socketPath){server.listen(socketPath,()=>console.log('READY'));}else server.listen(3128,bindAddress,()=>console.log('READY'));
const close=()=>{for(const socket of sockets)socket.destroy();server.close(()=>process.exit(0));setTimeout(()=>process.exit(0),1000).unref();};
const expiry=setTimeout(close,deadline-Date.now());
process.once('SIGTERM',()=>{clearTimeout(expiry);close();});
