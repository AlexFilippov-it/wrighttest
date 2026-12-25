'use strict';
const {chromium}=require('playwright');
const net=require('node:net');
const {verifySandbox}=require('./sandbox-check.cjs');
const deadline=Number(process.env.WT_BROWSER_DEADLINE);
const proxy=process.env.WT_BROWSER_PROXY;
if(!Number.isSafeInteger(deadline)||deadline<=Date.now()||deadline-Date.now()>900000||!net.isIPv4(proxy))process.exit(1);
(async()=>{
  const server=await chromium.launchServer({headless:true,channel:'chromium',chromiumSandbox:true,host:'127.0.0.1',port:0,proxy:{server:'http://'+proxy+':3128',bypass:'<-loopback>'},
    args:['--disable-background-networking','--disable-quic','--disable-features=EncryptedClientHello','--disable-sync','--force-webrtc-ip-handling-policy=disable_non_proxied_udp','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE '+proxy,'--proxy-bypass-list=<-loopback>'],
    timeout:Math.min(20000,Math.max(1,deadline-Date.now()))});
  try{await verifySandbox(chromium,server.wsEndpoint());}catch(e){await server.close().catch(()=>{});throw e;}
  const endpoint=new URL(server.wsEndpoint());
  console.log('READY '+endpoint.port+' '+endpoint.pathname);
  const close=()=>{void server.close().finally(()=>process.exit(0));setTimeout(()=>process.exit(0),1500).unref();};
  server.on('close',()=>process.exit(0));
  setTimeout(close,Math.max(1,deadline-Date.now())).unref();
  process.once('SIGTERM',close);
})().catch(()=>process.exit(1));
