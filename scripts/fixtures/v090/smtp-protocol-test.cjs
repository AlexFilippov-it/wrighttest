'use strict';
// Run only as a short-lived process inside explicitly disposable QA backend,
// with the local synthetic CA trusted via NODE_EXTRA_CA_CERTS. No external SMTP.
const tls=require('node:tls'),fs=require('node:fs'),assert=require('node:assert/strict');
if(process.env.NODE_ENV!=='test'||process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK!=='1'||!process.env.WT09_WEBHOOK_SECRET)throw Error('Explicit QA fixture process required');
const {deliverNotification}=require('/app/backend/dist/src/services/continuous-integrations.js');
const username='fixture@example.test',password='synthetic-smtp-password-no-real-secret',from='sender@example.test',to='recipient@example.test';
let mode='ok',submitted=0,accepted=0,auths=0,connections=0;
const sockets=new Set();
const server=tls.createServer({key:fs.readFileSync('/run/wt-monitor-fixture/webhook.key'),cert:fs.readFileSync('/run/wt-monitor-fixture/webhook.pem'),minVersion:'TLSv1.2'},socket=>{
 connections++;sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.setTimeout(8000,()=>socket.destroy());
 let buffer='',data=false,message='',authPending=false,authenticated=false,envelopeFrom=false,envelopeTo=false;
 const send=line=>socket.write(line+'\r\n'),auth=value=>{let decoded;try{decoded=Buffer.from(value,'base64').toString('utf8');}catch{}if(decoded==='\0'+username+'\0'+password){authenticated=true;auths++;send('235 2.7.0 authenticated');}else send('535 5.7.8 denied');};
 send('220 fixture.example.test ESMTP');
 socket.on('data',chunk=>{
  buffer+=chunk.toString('utf8');if(buffer.length>65536){socket.destroy();return;}
  while(buffer.includes('\r\n')){
   const end=buffer.indexOf('\r\n'),line=buffer.slice(0,end);buffer=buffer.slice(end+2);
   if(data){if(line==='.') {data=false;submitted++;assert(authenticated&&envelopeFrom&&envelopeTo);assert(message.includes('Project: synthetic-project'));assert(!message.includes(password));if(mode==='drop'){socket.destroy();return;}accepted++;send('250 2.0.0 accepted');}else{message+=line+'\r\n';if(message.length>65536){socket.destroy();return;}}continue;}
   if(authPending){authPending=false;auth(line);continue;}
   if(/^EHLO /i.test(line)){send('250-fixture.example.test');send('250 AUTH PLAIN');}
   else if(/^AUTH PLAIN(?: |$)/i.test(line)){const value=line.split(' ')[2];if(value)auth(value);else{authPending=true;send('334 ');}}
   else if(line==='MAIL FROM:<'+from+'>'){if(!authenticated){send('530 auth required');continue;}envelopeFrom=true;send('250 sender OK');}
   else if(line==='RCPT TO:<'+to+'>'){if(mode==='reject'){send('550 5.1.1 rejected');continue;}if(mode==='temporary'){send('451 4.3.0 temporary');continue;}envelopeTo=true;send('250 recipient OK');}
   else if(line==='DATA'&&authenticated&&envelopeFrom&&envelopeTo){data=true;message='';send('354 continue');}
   else if(line==='QUIT'){send('221 goodbye');socket.end();}
   else if(line==='RSET'){envelopeFrom=false;envelopeTo=false;send('250 reset');}
   else send('500 command not allowed');
  }
 });
 socket.on('error',()=>{});
});
(async()=>{
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const port=server.address().port;process.env.WRIGHTTEST_INTEGRATION_SMTP_TARGETS=JSON.stringify([{host:'127.0.0.1',port,recipient:to}]);
 const config={host:'127.0.0.1',port,username,password,from,to},payload={eventId:'smtp-local-fixture-event',kind:'OPEN',projectId:'synthetic-project',occurredAt:new Date().toISOString(),verdict:'FAIL'};
 try{
  const result=await deliverNotification('smtp',config,payload);assert.equal(result.status,'DELIVERED',JSON.stringify(result));assert.equal(accepted,1);
  mode='reject';assert.equal((await deliverNotification('smtp',config,payload)).status,'FAILED');assert.equal(submitted,1);
  mode='temporary';assert.equal((await deliverNotification('smtp',config,payload)).status,'RETRY');assert.equal(submitted,1);
  mode='drop';assert.equal((await deliverNotification('smtp',config,payload)).status,'UNKNOWN');assert.equal(submitted,2);assert.equal(accepted,1);
  await deliverNotification('smtp',{...config,to:'unauthorized@example.test'},payload).then(r=>assert.equal(r.code,'INTEGRATION_DESTINATION_DENIED'));assert.equal(connections,4);
  console.log(JSON.stringify({protocol:'SMTP implicit TLS local fixture',success:'DELIVERED',explicitReject:'FAILED',temporaryReject:'RETRY',afterDataDisconnect:'UNKNOWN',unauthorizedRecipient:'DENIED',connections,authenticated:auths,submitted,accepted}));
 }finally{for(const socket of sockets)socket.destroy();await new Promise(r=>server.close(r));}
})().catch(err=>{console.error('SMTP fixture failed: '+String(err.message).split('\n')[0]);process.exitCode=1;});
