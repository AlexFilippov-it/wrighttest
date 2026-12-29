'use strict';
const fs=require('node:fs');const net=require('node:net');const {chromium}=require('playwright');const p=require('./compose-protocol.cjs');
let server,bridge,closeVisual;let stopping=false;const sockets=new Set();
function track(s){sockets.add(s);s.on('error',()=>s.destroy());s.once('close',()=>sockets.delete(s));}
async function stop(){if(stopping)return;stopping=true;for(const s of sockets)s.destroy();bridge?.close();closeVisual?.();try{await server?.close();}finally{process.exit(0);}}
process.once('SIGTERM',()=>void stop());process.once('disconnect',()=>void stop());
const {verifySandbox}=require('./sandbox-check.cjs');
async function start(x){if(!p.validJob(x)||!p.strictPath(p.proxyPath(x.job),'socket'))throw Error('job');
 bridge=net.createServer(client=>{if(sockets.size>=64){client.destroy();return;}track(client);const dest=net.createConnection(p.proxyPath(x.job));track(dest);client.once('close',()=>dest.destroy());dest.once('close',()=>client.destroy());client.pipe(dest);dest.pipe(client);});
 bridge.maxConnections=32;await new Promise((ok,no)=>{bridge.once('error',no);bridge.listen(0,'127.0.0.1',ok);});
 const port=bridge.address().port;const path=p.browserPath(x.job);if(fs.existsSync(path))throw Error('stale');
 // Playwright 1.61's pinned WSServer.listen() handles a Unix socket path.
 // No TCP Playwright control listener is created. Fail closed if contract changes.
 server=await chromium.launchServer({headless:true,channel:'chromium',chromiumSandbox:true,port:path,wsPath:'/'+x.wsPath,
  env:{PATH:process.env.PATH||'/usr/local/bin:/usr/bin:/bin',HOME:process.env.HOME,TMPDIR:process.env.TMPDIR,LANG:'C.UTF-8',PLAYWRIGHT_BROWSERS_PATH:'/ms-playwright'},
  proxy:{server:`http://127.0.0.1:${port}`,bypass:'<-loopback>'},args:['--disable-background-networking','--disable-quic','--disable-features=EncryptedClientHello','--disable-sync','--force-webrtc-ip-handling-policy=disable_non_proxied_udp','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--proxy-bypass-list=<-loopback>'],timeout:Math.min(20000,Math.max(1,x.deadline-Date.now()))});
 if(server.wsEndpoint()!==path+'/'+x.wsPath||!p.strictPath(path,'socket'))throw Error('control-endpoint');
 await verifySandbox(chromium,`ws+unix://${path}:/${x.wsPath}`);
 closeVisual=await require('./visual-capture.cjs').setupVisualCapture(x.job,x.deadline,x.wsPath,p.visualPath(x.job));
 server.on('close',()=>process.exit(0));setTimeout(()=>void stop(),Math.max(1,x.deadline-Date.now())).unref();process.send({ready:true});
}
process.once('message',x=>{void start(x).catch(()=>{process.send?.({ready:false});void stop();});});
