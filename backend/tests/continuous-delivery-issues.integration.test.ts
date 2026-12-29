import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import prisma from '../src/prisma';
import {sealIntegrationConfig,configMask,type IntegrationWire} from '../src/services/continuous-integrations';
import {enqueueMonitorTransition,processContinuousDelivery,drainContinuousDeliveries,migrateLegacyNotificationChannels,enqueueTestDelivery} from '../src/services/continuous-delivery';
import {getIssueDraft,prepareIssuePreview,approveIssueCreate,linkExistingIssue,recoverContinuousIssues} from '../src/services/continuous-issues';
const slack={webhookUrl:'https://hooks.slack.com/services/WT09/WT09/WT09_fixture_fake_token'};
const jira={siteUrl:'https://wt09-fixture.atlassian.net',email:'qa@example.test',apiToken:'synthetic-jira-api-token-nonreal',projectKey:'WTQA',issueTypeId:'10001'};
const linear={apiKey:'synthetic-linear-api-token-nonreal',teamId:'5b2ebbdb-d36b-40ef-a792-99f83d263177'};
const linearIssueId='291041d7-fc78-4d08-9fd6-29a1be645176';
test('DB durable outbox dedup/restart/revocation and issue previews/concurrent create/unknown link', {timeout:30000},async t=>{
 const oldKey=process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY;process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY='aa'.repeat(32);
 const user=await prisma.user.create({data:{email:'continuous-'+randomUUID()+'@example.test',passwordHash:'synthetic'}});
 const other=await prisma.user.create({data:{email:'continuous-'+randomUUID()+'@example.test',passwordHash:'synthetic'}});
 const p=await prisma.project.create({data:{name:'Continuous delivery synthetic'}});const foreign=await prisma.project.create({data:{name:'Other project'}});
 await prisma.projectMember.create({data:{projectId:p.id,userId:user.id,email:user.email,role:'OWNER'}});
 await prisma.projectMember.create({data:{projectId:foreign.id,userId:other.id,email:other.email,role:'OWNER'}});
 const env=await prisma.environment.create({data:{name:'fixture',projectId:p.id,baseUrl:'https://example.test'}});
 const check=await prisma.test.create({data:{name:'fixture',projectId:p.id,environmentId:env.id,url:'https://example.test',steps:[]}});
 await prisma.securityConfiguration.create({data:{projectId:p.id,environmentId:env.id,enabled:true,origins:['https://example.test'],expiresAt:new Date(Date.now()+3600000),updatedById:user.id}});
 const legacy=await prisma.notificationChannel.create({data:{projectId:p.id,type:'slack',name:'Legacy',config:slack}});
 await migrateLegacyNotificationChannels();const migrated=await prisma.notificationChannel.findUniqueOrThrow({where:{id:legacy.id}});assert(migrated.encryptedConfig&&!JSON.stringify(migrated.config).includes(slack.webhookUrl));assert.equal(migrated.egressApprovedAt,null);
 const channelId=randomUUID(),channel=await prisma.notificationChannel.create({data:{id:channelId,projectId:p.id,type:'slack',name:'Local sink',config:configMask('slack',slack),encryptedConfig:sealIntegrationConfig(p.id,channelId,'slack',1,slack),egressApprovedAt:new Date()}});
 const schedule=await prisma.schedule.create({data:{projectId:p.id,name:'Fixture',cron:'*/15 * * * *',testId:check.id,environmentId:env.id,enabled:true}});
 const monitor=await prisma.qualityMonitor.create({data:{projectId:p.id,scheduleId:schedule.id,name:'Fixture',environmentId:env.id,targetKind:'check',targetId:check.id,intervalMinutes:15,timezone:'UTC',approvalVersion:'fixture-approved',destinations:[{id:channel.id,revision:1}],state:'INCIDENT_OPEN'}});
 const incident=await prisma.qualityMonitorIncident.create({data:{projectId:p.id,monitorId:monitor.id,revision:1,openingTickId:randomUUID(),openedAt:new Date()}});
 const group=await prisma.failureGroup.create({data:{projectId:p.id,environmentId:env.id,checkId:check.id,fingerprint:randomUUID(),code:'ASSERTION',category:'likely_application',confidence:'unknown',facts:{},firstSeen:new Date(),lastSeen:new Date(),count:3,lastRunId:'fixture-run',lastSource:'MANUAL'}});
 let mode='ok',slackCalls=0,jiraCalls=0,linearCalls=0,lookupCalls=0;
 const server=createServer(async(req,res)=>{
  try{const chunks=[];for await(const chunk of req)chunks.push(chunk);const raw=Buffer.concat(chunks).toString('utf8'),u=new URL(req.url!,'http://127.0.0.1'),host=req.headers['x-fixture-logical-host'];const send=(status:number,body:any,headers:any={})=>{res.writeHead(status,headers);res.end(typeof body==='string'?body:JSON.stringify(body));};
   if(host==='hooks.slack.com'){slackCalls++;assert.equal(JSON.parse(raw).text.includes('Project: '+p.id),true);if(mode==='429')return send(429,'rate',{'Retry-After':'4'});if(mode==='drop'){req.socket.destroy();return;}return send(200,'ok');}
   if(host==='wt09-fixture.atlassian.net'){
    if(u.pathname.includes('createmeta'))return send(200,{fields:['summary','description'].map(fieldId=>({fieldId,required:true,hasDefaultValue:false,operations:['set']})),startAt:0,total:2});
    if(req.method==='GET'){lookupCalls++;return send(200,{id:'10000',key:'WTQA-1',fields:{project:{key:'WTQA'}}});}
    jiraCalls++;const b=JSON.parse(raw);assert.equal(b.fields.description.type,'doc');assert.equal(b.fields.description.version,1);if(mode==='drop'){req.socket.destroy();return;}return send(201,{id:'10000',key:'WTQA-1'});
   }
   if(host==='api.linear.app'){const b=JSON.parse(raw);if(b.query.startsWith('query')){lookupCalls++;return send(200,{data:{issue:{id:linearIssueId,identifier:'WTQA-2',url:'https://linear.app/fixture/issue/WTQA-2/synthetic',team:{id:linear.teamId}}}});}
    linearCalls++;if(mode==='drop'){req.socket.destroy();return;}return send(200,{data:{issueCreate:{success:true,issue:{id:linearIssueId,identifier:'WTQA-2',url:'https://linear.app/fixture/issue/WTQA-2/synthetic',team:{id:linear.teamId}}}}});}
   throw Error();
  }catch{res.writeHead(500);res.end('fixture rejected');}
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const address=server.address();assert(address&&typeof address!=='string');const sink='http://127.0.0.1:'+address.port;
 const wire:IntegrationWire=async(r)=>{const u=new URL(r.url);const response=await fetch(sink+u.pathname+u.search,{method:r.method,headers:{...r.headers,'x-fixture-logical-host':u.hostname},...(r.body===undefined?{}:{body:r.body}),redirect:'error'});return {status:response.status,body:await response.text(),headers:Object.fromEntries(response.headers)};};
 t.after(async()=>{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));await prisma.failureGroup.deleteMany({where:{projectId:p.id}});await prisma.project.deleteMany({where:{id:{in:[p.id,foreign.id]}}});await prisma.user.deleteMany({where:{id:{in:[user.id,other.id]}}});if(oldKey===undefined)delete process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY;else process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY=oldKey;});
 const event={projectId:p.id,monitorId:monitor.id,incidentId:incident.id,eventId:'fixture:'+randomUUID(),transition:'OPEN' as const,occurredAt:new Date(),checkId:check.id,occurrence:2,destinations:[{id:channel.id,revision:1}]};
 assert.equal(await prisma.$transaction(tx=>enqueueMonitorTransition(tx,event)),1);assert.equal(await prisma.$transaction(tx=>enqueueMonitorTransition(tx,event)),0);
 const delivery=await prisma.notificationDelivery.findFirstOrThrow({where:{eventId:event.eventId}});
 await Promise.all([processContinuousDelivery(delivery.id,wire),processContinuousDelivery(delivery.id,wire)]);assert.equal(slackCalls,1);assert.equal((await prisma.notificationDelivery.findUniqueOrThrow({where:{id:delivery.id}})).status,'DELIVERED');
 const recovered={...event,eventId:'fixture:'+randomUUID(),transition:'RECOVERY' as const,occurredAt:new Date()};
 assert.equal(await prisma.$transaction(tx=>enqueueMonitorTransition(tx,recovered)),1);
 const d2=await prisma.notificationDelivery.findFirstOrThrow({where:{eventId:recovered.eventId}});mode='429';await processContinuousDelivery(d2.id,wire);const retry=await prisma.notificationDelivery.findUniqueOrThrow({where:{id:d2.id}});assert.equal(retry.status,'RETRY');assert(retry.nextAttemptAt!>new Date());
 await processContinuousDelivery(d2.id,wire);assert.equal(slackCalls,2);
 // Accelerated test only: move nextAttemptAt after checking the actual Retry-After.
 await prisma.notificationDelivery.update({where:{id:d2.id},data:{nextAttemptAt:new Date(Date.now()-1000)}});mode='ok';await processContinuousDelivery(d2.id,wire);assert.equal(slackCalls,3);assert.equal((await prisma.notificationDelivery.findUniqueOrThrow({where:{id:d2.id}})).status,'DELIVERED');
 const d3=await enqueueTestDelivery(channel.id,p.id);mode='drop';await processContinuousDelivery(d3.id,wire);assert.equal((await prisma.notificationDelivery.findUniqueOrThrow({where:{id:d3.id}})).status,'UNKNOWN');await processContinuousDelivery(d3.id,wire);assert.equal(slackCalls,4);
 const d4=await enqueueTestDelivery(channel.id,p.id);await prisma.notificationDelivery.update({where:{id:d4.id},data:{status:'SENDING',claimedAt:new Date(Date.now()-70000),claimToken:'old-lease',attempts:1}});await drainContinuousDeliveries();assert.equal((await prisma.notificationDelivery.findUniqueOrThrow({where:{id:d4.id}})).status,'UNKNOWN');assert.equal(slackCalls,4);
 const d5=await enqueueTestDelivery(channel.id,p.id);await prisma.notificationChannel.update({where:{id:channel.id},data:{egressApprovedAt:null,revision:2}});await processContinuousDelivery(d5.id,wire);assert.equal((await prisma.notificationDelivery.findUniqueOrThrow({where:{id:d5.id}})).status,'SUPPRESSED');assert.equal(slackCalls,4);
 async function connector(provider:'jira'|'linear',config:any){const id=randomUUID();return prisma.issueConnector.create({data:{id,projectId:p.id,provider,name:'Local fixture '+provider,config:configMask(provider,config),encryptedConfig:sealIntegrationConfig(p.id,id,provider,1,config),egressApprovedAt:new Date()}});}
 const j=await connector('jira',jira),l=await connector('linear',linear),input={projectId:p.id,userId:user.id,subjectType:'FAILURE_GROUP' as const,subjectId:group.id};
 const draft=await getIssueDraft(input);assert(draft.description.includes('Occurrence count: 3'));assert(!draft.description.includes(jira.apiToken));await assert.rejects(getIssueDraft({...input,userId:other.id}));
 const a=await prepareIssuePreview({...input,connectorId:j.id}),b=await prepareIssuePreview({...input,connectorId:j.id});assert.equal(jiraCalls,0);mode='ok';
 const [first,second]=await Promise.all([approveIssueCreate({...input,previewId:a.previewId,digest:a.digest},wire),approveIssueCreate({...input,previewId:b.previewId,digest:b.digest},wire)]);assert.equal(first.id,second.id);assert.equal(jiraCalls,1);assert.equal((await prisma.externalIssueLink.findUniqueOrThrow({where:{id:first.id}})).status,'CREATED');
 const lp=await prepareIssuePreview({...input,connectorId:l.id});mode='drop';const dropped=await approveIssueCreate({...input,previewId:lp.previewId,digest:lp.digest},wire);assert.equal(dropped.status,'UNKNOWN');assert.equal(linearCalls,1);
 const lp2=await prepareIssuePreview({...input,connectorId:l.id});await approveIssueCreate({...input,previewId:lp2.previewId,digest:lp2.digest},wire);assert.equal(linearCalls,1);
 mode='ok';const linked=await linkExistingIssue({...input,connectorId:l.id,externalId:'WTQA-2'},wire);assert.equal(linked.status,'LINKED');assert.equal(lookupCalls,1);assert.equal(linearCalls,1);
 // Existing issue is never closed/recreated; exact payload preview stales with changed group facts.
 const j2=await connector('jira',jira);const stale=await prepareIssuePreview({...input,connectorId:j2.id});await prisma.failureGroup.update({where:{id:group.id},data:{count:4,lastSeen:new Date(Date.now()+1000)}});
 await assert.rejects(approveIssueCreate({...input,previewId:stale.previewId,digest:stale.digest},wire),/ISSUE_PREVIEW_STALE/);assert.equal(jiraCalls,1);
 await recoverContinuousIssues();assert.equal((await prisma.externalIssueLink.count({where:{projectId:p.id,status:'LINKED'}})),1);
});
test.after(async()=>{await prisma.$disconnect();});
