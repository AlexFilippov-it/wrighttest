'use strict';
// Synthetic-only protocol regression. Secrets and captured messages stay in process memory.
const net=require('node:net');const crypto=require('node:crypto');const assert=require('node:assert/strict');
assert.equal(process.env.NODE_ENV,'test');assert.equal(process.env.WRIGHTTEST_ISOLATED_BROWSER_RUNTIME,'compose');
const secret=process.env.WRIGHTTEST_ISOLATED_BROWSER_GATEWAY_SECRET;assert(/^[a-f0-9]{64}$/.test(secret));
const gatewayPath='/run/wt-gateway-control/control.sock',browserPath='/run/wt-browser-control/control.sock';
const origin=String(process.env.WT_COMPOSE_TEST_ORIGINS||'').split(',')[0];assert(origin);const address=new URL(origin).hostname;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function open(path){for(let i=0;i<30;i++){const s=net.createConnection(path);try{await new Promise((ok,no)=>{s.once('connect',ok);s.once('error',no);});s.on('error',()=>s.destroy());return s;}catch{s.destroy();await sleep(100);}}throw Error('control unavailable');}
function read(s){return new Promise((ok,no)=>{let buf='';const t=setTimeout(()=>finish(Error('timeout')),6000);const close=()=>finish(Error('closed'));const data=c=>{buf+=c.toString();if(buf.length>32768)return finish(Error('size'));const n=buf.indexOf('\n');if(n>=0){try{finish(null,JSON.parse(buf.slice(0,n)))}catch{finish(Error('invalid'));}}};const finish=(e,x)=>{clearTimeout(t);s.removeListener('data',data);s.removeListener('close',close);s.removeListener('end',close);e?no(e):ok(x);};s.once('close',close);s.once('end',close);s.on('data',data);});}
const write=(s,x)=>s.write(JSON.stringify(x)+'\n');
async function challenge(path){const s=await open(path);const x=await read(s);assert(x.ok&&/^[a-f0-9]{64}$/.test(x.challenge));return{s,nonce:x.challenge};}
function waitClosed(s){return new Promise((ok,no)=>{if(s.destroyed){ok();return;}const t=setTimeout(()=>no(Error('restart did not close control')),12000);s.once('close',()=>{clearTimeout(t);ok();});});}
async function rejected(s,msg){const response=read(s);write(s,msg);await assert.rejects(response,/closed/);s.destroy();}
(async()=>{let b,g,probe;try{
 b=await challenge(browserPath);g=await challenge(gatewayPath);const job=crypto.randomBytes(16).toString('hex'),wsPath=crypto.randomBytes(32).toString('hex'),deadline=Date.now()+60000;
 const payload={audience:'wrighttest-isolated-gateway-v1',challenge:g.nonce,browserChallenge:b.nonce,job,deadline,wsPath,budget:2,targets:[{origin,address}]};const mac=crypto.createHmac('sha256',Buffer.from(secret,'hex')).update(JSON.stringify(payload)).digest('hex');const oldGateway={payload,mac};const issued=read(g.s);write(g.s,oldGateway);const ticket=await issued;assert(ticket.ok&&typeof ticket.signature==='string');const oldBrowser={job,deadline,wsPath,signature:ticket.signature};
 // The gateway is deliberately kept alive, even though browser control is restarted.
 console.log('BROWSER_REPLAY_READY');await waitClosed(b.s);const freshBrowser=await challenge(browserPath);assert.notEqual(freshBrowser.nonce,b.nonce);await rejected(freshBrowser.s,oldBrowser);assert(!g.s.destroyed);console.log('old signed browser ticket rejected after browser restart while gateway lease alive PASS');
 const ack=read(g.s);g.s.end();assert.deepEqual(await ack,{closed:true});
 const sign=payload=>({payload,mac:crypto.createHmac('sha256',Buffer.from(secret,'hex')).update(JSON.stringify(payload)).digest('hex')});
 const duplicate=await challenge(gatewayPath);await rejected(duplicate.s,sign({...payload,challenge:duplicate.nonce}));console.log('duplicate job with fresh gateway challenge rejected PASS');
 const expired=await challenge(gatewayPath);await rejected(expired.s,sign({...payload,challenge:expired.nonce,job:crypto.randomBytes(16).toString('hex'),deadline:Date.now()-1}));console.log('expired correctly signed lease rejected PASS');
 probe=await challenge(gatewayPath);console.log('GATEWAY_REPLAY_READY');await waitClosed(probe.s);const freshGateway=await challenge(gatewayPath);assert.notEqual(freshGateway.nonce,g.nonce);await rejected(freshGateway.s,oldGateway);console.log('old signed gateway lease rejected after gateway restart PASS');
 }finally{b?.s.destroy();g?.s.destroy();probe?.s.destroy();}})().catch(e=>{console.error('Compose challenge replay acceptance failed:',e.name,e.message);process.exit(1);});
