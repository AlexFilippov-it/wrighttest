'use strict';
// A real HTTPS sink only in disposable QA backend's loopback namespace.
const https=require('node:https'),fs=require('node:fs'),crypto=require('node:crypto');
const secret=process.env.WT09_WEBHOOK_SECRET,control=process.env.WT_V080_FIXTURE_CONTROL;if(process.env.NODE_ENV!=='test'||!secret||secret.length<32||!control||control.length<32)throw Error('fixture only');
const seen=new Map();let attempts=0,invalid=0,duplicates=0;
const equal=(a,b)=>{a=Buffer.from(a||'');b=Buffer.from(b||'');return a.length===b.length&&crypto.timingSafeEqual(a,b);};
function send(r,n,obj){r.writeHead(n,{'Content-Type':'application/json','Cache-Control':'no-store'});r.end(JSON.stringify(obj));}
const allowed=new Set(['eventId','kind','projectId','monitorId','monitorRevision','incidentId','occurredAt','occurrence','verdict','runId','checkId']);
const server=https.createServer({key:fs.readFileSync('/run/wt-monitor-fixture/webhook.key'),cert:fs.readFileSync('/run/wt-monitor-fixture/webhook.pem')},async(q,r)=>{
 if(q.url==='/status'&&q.method==='GET'&&equal(q.headers.authorization,'Bearer '+control))return send(r,200,{attempts,invalid,duplicates,events:[...seen.values()]});
 if(q.url!=='/events'||q.method!=='POST')return send(r,404,{error:'unknown'});attempts++;
 try{let size=0;const chunks=[];for await(const c of q){size+=c.length;if(size>4096)throw Error();chunks.push(c);}const bytes=Buffer.concat(chunks).toString('utf8'),payload=JSON.parse(bytes),id=q.headers['x-wrighttest-event-id'],ts=q.headers['x-wrighttest-timestamp'];const sig='sha256='+crypto.createHmac('sha256',secret).update(ts+'.'+bytes).digest('hex');if(!payload||Object.keys(payload).some(k=>!allowed.has(k))||id!==payload.eventId||ts!==payload.occurredAt||!equal(q.headers['x-wrighttest-signature'],sig)||!['OPEN','RECOVERY','UNAVAILABLE'].includes(payload.kind))throw Error();if(seen.has(id))duplicates++;else seen.set(id,{eventId:id,kind:payload.kind,verdict:payload.verdict,occurredAt:ts,monitorId:payload.monitorId,incidentId:payload.incidentId,signatureVerified:true});return send(r,200,{accepted:true});}catch{invalid++;return send(r,400,{error:'invalid'});}
});server.listen(8444,'127.0.0.1');server.requestTimeout=10000;server.headersTimeout=5000;
