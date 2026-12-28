'use strict';
const fs=require('node:fs');const os=require('node:os');const net=require('node:net');const crypto=require('node:crypto');const {spawn}=require('node:child_process');const ipaddr=require('ipaddr.js');
const p=require('./compose-protocol.cjs');
const secret=process.env.WT_GATEWAY_SECRET||'';
if(!p.TOKEN.test(secret))process.exit(1);
const fixtureList=process.env.NODE_ENV==='test'&&process.env.WT_COMPOSE_TEST_ORIGINS?new Set(process.env.WT_COMPOSE_TEST_ORIGINS.split(',')):null;
const privateTargets=JSON.parse(process.env.WT_PRIVATE_BROWSER_TARGETS||'[]');
if(!Array.isArray(privateTargets)||privateTargets.length>50||privateTargets.some(t=>!p.onlyKeys(t,['origin','addresses'])||!Array.isArray(t.addresses)||t.addresses.length<1||t.addresses.length>8||t.addresses.some(a=>!net.isIPv4(a)||ipaddr.parse(a).range()!=='private')||!/^https:\/\/[a-zA-Z0-9.-]+(?::[0-9]{1,5})?$/.test(t.origin)))process.exit(1);
if(new Set(privateTargets.map(t=>t.origin)).size!==privateTargets.length)process.exit(1);
const iface=Object.values(os.networkInterfaces()).flat().filter(a=>a&&a.family==='IPv4'&&!a.internal);
const defaultRoute=fs.readFileSync('/proc/net/route','utf8').split('\n').slice(1).some(l=>l.trim().split(/\s+/)[1]==='00000000');
if(iface.length!==1||fixtureList&&defaultRoute||!fixtureList&&!defaultRoute||process.env.WT_COMPOSE_TEST_ORIGINS&&!fixtureList||fs.readFileSync('/proc/sys/net/ipv4/ip_forward','utf8').trim()!=='0')process.exit(1);
// Ephemeral signing key never leaves this trusted gateway. Only the public key
// is written to the data volume, mounted read-only in browser.
const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
const keyTmp=p.PUBLIC_KEY+'.'+crypto.randomBytes(8).toString('hex');
fs.writeFileSync(keyTmp,publicKey.export({type:'spki',format:'pem'}),{mode:0o600,flag:'wx'});fs.renameSync(keyTmp,p.PUBLIC_KEY);
function validateTarget(t){if(!p.onlyKeys(t,['origin','address'])||typeof t.origin!=='string'||t.origin.length>1024||!net.isIPv4(t.address))return false;
 try{const u=new URL(t.origin);if(u.origin!==t.origin||u.username||u.password)return false;const ip=ipaddr.parse(t.address);
 if(fixtureList)return fixtureList.has(t.origin)&&u.hostname===t.address&&ip.range()==='private'&&(u.protocol==='http:'||u.protocol==='https:'&&!u.port);
 if(privateTargets.some(x=>x.origin===t.origin&&x.addresses.includes(t.address))&&u.protocol==='https:'&&!ipaddr.isValid(u.hostname)&&ip.range()==='private'&&!['localhost','backend','frontend','postgres','redis','novnc','host.docker.internal','gateway.docker.internal','isolated-browser','isolated-gateway'].includes(u.hostname)&&![22,23,2375,2376,3000,5173,5900,6080,6379,6443,10250].includes(Number(u.port||443)))return true;
 return u.protocol==='https:'&&!u.port&&!ipaddr.isValid(u.hostname)&&/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z][a-z0-9-]*$/i.test(u.hostname)&&! /\.(?:local|localhost|internal|test|invalid|example|home|lan|arpa)$/i.test(u.hostname)&&ip.range()==='unicast';
 }catch{return false;}}
let active=null;const seen=new Map();
function prune(){for(const [id,expiry] of seen)if(expiry<=Date.now())seen.delete(id);}
async function stop(job,ack=false){if(job.stopping)return job.stopping;job.stopping=(async()=>{clearTimeout(job.timer);if(!ack)job.socket.destroy();if(job.child&&!job.exited){job.child.kill('SIGTERM');await Promise.race([job.exit,new Promise(r=>setTimeout(r,1500))]);if(!job.exited){job.child.kill('SIGKILL');await Promise.race([job.exit,new Promise(r=>setTimeout(r,1500))]);}}if(!job.exited)process.exit(1);p.unlinkOwned(p.proxyPath(job.id));if(active===job)active=null;if(ack&&!job.socket.destroyed)job.socket.end(JSON.stringify({closed:true})+'\n');})();return job.stopping;}
const server=p.startAdmin(p.GATEWAY_CONTROL,async socket=>{
 let job;try{const challenge=crypto.randomBytes(32).toString('hex');p.writeFrame(socket,{ok:true,challenge});const r=await p.readFrame(socket);if(!p.onlyKeys(r,['payload','mac'])||!p.onlyKeys(r.payload,['audience','challenge','browserChallenge','job','deadline','wsPath','budget','targets'])||r.payload.audience!=='wrighttest-isolated-gateway-v1'||!p.TOKEN.test(r.payload.browserChallenge)||!p.equalHex(r.payload.challenge,challenge)||!p.equalHex(r.mac,p.sign(secret,r.payload)))throw Error('auth');const x=r.payload;prune();if(active||seen.size>=4096||seen.has(x.job)||!p.validJob(x)||!Number.isSafeInteger(x.budget)||x.budget<1||x.budget>10000||!Array.isArray(x.targets)||!x.targets.length||x.targets.length>64||new Set(x.targets.map(t=>t.origin)).size!==x.targets.length||!x.targets.every(validateTarget))throw Error('policy');
 const path=p.proxyPath(x.job);if(fs.existsSync(path))throw Error('stale');seen.set(x.job,x.deadline);job={id:x.job,socket,exited:false};active=job;socket.once('close',()=>void stop(job));socket.once('end',()=>void stop(job,true));socket.on('data',()=>void stop(job));
 job.child=spawn(process.execPath,['/runtime/proxy.cjs'],{env:{PATH:process.env.PATH||'/usr/local/bin:/usr/bin:/bin',WT_PROXY_SOCKET:path,WT_PROXY_CONFIG:Buffer.from(JSON.stringify({targets:x.targets,deadline:x.deadline,budget:x.budget,test:!!fixtureList,privateHttpsOrigins:x.targets.filter(t=>privateTargets.some(v=>v.origin===t.origin&&v.addresses.includes(t.address))).map(t=>t.origin)})).toString('base64url')},stdio:['ignore','pipe','ignore']});
 job.exit=new Promise(resolve=>job.child.once('exit',()=>{job.exited=true;resolve();void stop(job);}));job.child.once('error',()=>{job.exited=true;void stop(job);});job.timer=setTimeout(()=>void stop(job),x.deadline-Date.now());job.timer.unref();
 await new Promise((resolve,reject)=>{let buf='';const t=setTimeout(()=>reject(Error('ready-timeout')),5000);job.child.stdout.on('data',c=>{buf+=c.toString();if(buf.includes('READY\n')){clearTimeout(t);resolve();}if(buf.length>128){clearTimeout(t);reject(Error('ready-frame'));}});job.exit.then(()=>{clearTimeout(t);reject(Error('child-exit'));});});
 if(active!==job||socket.destroyed||!p.strictPath(path,'socket'))throw Error('ready');const signature=crypto.sign(null,Buffer.from(p.canonicalTicket(x.job,x.deadline,x.wsPath,x.browserChallenge)),privateKey).toString('base64url');p.writeFrame(socket,{ok:true,signature});
 }catch{if(job)await stop(job);else socket.destroy();}
});
server.once('listening',()=>{for(const f of fs.readdirSync(p.PROXY_DIR))if(/^[a-f0-9]{32}\.sock$/.test(f))p.unlinkOwned(p.PROXY_DIR+'/'+f);});server.on('error',()=>process.exit(1));process.once('SIGTERM',()=>{server.close();if(active)void stop(active).finally(()=>process.exit(0));else process.exit(0);});
