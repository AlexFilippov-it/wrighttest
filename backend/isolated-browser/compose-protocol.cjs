'use strict';
const fs=require('node:fs');
const net=require('node:net');
const crypto=require('node:crypto');
const MAX=32768;
const JOB=/^[a-f0-9]{32}$/;
const TOKEN=/^[a-f0-9]{64}$/;
const PROXY_DIR='/run/wt-proxy';
const GATEWAY_CONTROL='/run/wt-gateway-control/control.sock';
const BROWSER_CONTROL='/run/wt-browser-control/control.sock';
const PUBLIC_KEY=PROXY_DIR+'/gateway-public.pem';
const proxyPath=job=>`${PROXY_DIR}/${job}.sock`;
const browserPath=job=>`/run/wt-browser-control/${job}.sock`;
const visualPath=job=>`/run/wt-browser-control/${job}.visual.sock`;
const canonicalTicket=(job,deadline,wsPath,browserChallenge)=>JSON.stringify({audience:'wrighttest-isolated-browser-v1',job,deadline,wsPath,browserChallenge});
function strictPath(path,kind){try{const st=fs.lstatSync(path);return !st.isSymbolicLink()&&(kind==='socket'?st.isSocket():st.isFile());}catch{return false;}}
function unlinkOwned(path){try{const st=fs.lstatSync(path);if(!st.isSocket()||st.isSymbolicLink())throw Error('unsafe-path');fs.unlinkSync(path);}catch(e){if(e.code!=='ENOENT')throw e;}}
function readFrame(socket,limit=MAX,timeout=5000){return new Promise((resolve,reject)=>{
 let data=Buffer.alloc(0);const timer=setTimeout(()=>done(Error('frame-timeout')),timeout);timer.unref();
 const done=(err,value)=>{clearTimeout(timer);socket.removeListener('data',onData);socket.removeListener('error',onError);socket.removeListener('close',onClose);err?reject(err):resolve(value);};
 const onError=()=>done(Error('frame-error'));const onClose=()=>done(Error('frame-close'));
 const onData=chunk=>{if(data.length+chunk.length>limit)return done(Error('frame-limit'));data=Buffer.concat([data,chunk]);const n=data.indexOf(10);if(n<0)return;if(n!==data.length-1)return done(Error('unexpected-data'));try{done(null,JSON.parse(data.subarray(0,n).toString('utf8')))}catch{done(Error('frame-json'));}};
 socket.on('data',onData);socket.once('error',onError);socket.once('close',onClose);
});}
const writeFrame=(socket,value)=>socket.write(JSON.stringify(value)+'\n');
function validJob(x){return x&&JOB.test(x.job)&&TOKEN.test(x.wsPath)&&Number.isSafeInteger(x.deadline)&&x.deadline-Date.now()>=2000&&x.deadline-Date.now()<=900000;}
function startAdmin(path,handler){process.umask(0o077);const server=net.createServer({allowHalfOpen:true},socket=>{socket.on('error',()=>socket.destroy());void handler(socket).catch(()=>socket.destroy());});server.maxConnections=8;
 const listen=()=>server.listen(path);if(strictPath(path,'socket')){const probe=net.createConnection(path);probe.once('connect',()=>{probe.destroy();process.exit(1);});probe.once('error',e=>{if(e.code!=='ECONNREFUSED')process.exit(1);unlinkOwned(path);listen();});}else listen();return server;}
function sign(secret,payload){return crypto.createHmac('sha256',Buffer.from(secret,'hex')).update(JSON.stringify(payload)).digest('hex');}
function equalHex(a,b){return TOKEN.test(a)&&TOKEN.test(b)&&crypto.timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));}
function onlyKeys(x,keys){return x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.slice().sort().join(',');}
module.exports={MAX,JOB,TOKEN,PROXY_DIR,GATEWAY_CONTROL,BROWSER_CONTROL,PUBLIC_KEY,proxyPath,browserPath,visualPath,canonicalTicket,strictPath,unlinkOwned,readFrame,writeFrame,validJob,startAdmin,sign,equalHex,onlyKeys};
