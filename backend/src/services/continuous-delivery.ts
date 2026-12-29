import {randomUUID} from 'node:crypto';
import type {Prisma} from '@prisma/client';
import prisma from '../prisma';
import {deliverNotification,configMask,sealIntegrationConfig,openIntegrationConfig,IntegrationError,safeId,type ChannelType,type SafeDeliveryPayload,type IntegrationWire} from './continuous-integrations';
import {isCurrentScope} from './security-observations';

const dbJson=(value:unknown)=>value as Prisma.InputJsonValue;
const channelTypes=new Set(['slack','telegram','webhook','smtp']);
const attemptsMax=3;
const leaseMs=60000;
type TransitionInput={projectId:string;monitorId:string;incidentId:string;eventId:string;transition:'OPEN'|'RECOVERY'|'UNAVAILABLE';occurredAt:Date;runId?:string|null;checkId?:string|null;occurrence:number;destinations:{id:string;revision:number}[]};
type StoredPayload=SafeDeliveryPayload&{monitorRevision?:number};
const eventID=(s:string)=>/^[a-zA-Z0-9_.:-]{1,200}$/.test(s);
function validatePayload(payload:StoredPayload){
 if(!eventID(payload.eventId)||![payload.projectId,payload.monitorId,payload.incidentId,payload.checkId,payload.runId].filter(Boolean).every(v=>safeId.safeParse(v).success)||!Number.isFinite(Date.parse(payload.occurredAt))||
 !['OPEN','RECOVERY','UNAVAILABLE','RUN_FAILED','RUN_RECOVERY','RUN_PASSED','TEST'].includes(payload.kind)||!['FAIL','PASS','ERROR','TEST'].includes(payload.verdict))throw new IntegrationError('DELIVERY_PAYLOAD_INVALID');
}
function approval(channel:{enabled:boolean;egressApprovedAt:Date|null;revokedAt:Date|null;encryptedConfig:string|null}){return channel.enabled&&!!channel.egressApprovedAt&&!channel.revokedAt&&!!channel.encryptedConfig;}
export async function migrateLegacyNotificationChannels(){
 // Upgrade only the working database on its next intentional application startup.
 // Existing IDs/preferences preserved; no legacy destination automatically re-authorized.
 const candidates=await prisma.notificationChannel.findMany({where:{encryptedConfig:null,revokedAt:null},take:200});
 for(const row of candidates){
  try{
   if(!channelTypes.has(row.type))continue;
   const encryptedConfig=sealIntegrationConfig(row.projectId,row.id,row.type,row.revision,row.config);
   await prisma.notificationChannel.updateMany({where:{id:row.id,revision:row.revision,encryptedConfig:null},data:{encryptedConfig,config:dbJson(configMask(row.type as ChannelType,row.config)),egressApprovedAt:null}});
  }catch{/* Key unavailable: always masked and egress stays disabled; retry after setup. */}
 }
}
export async function enqueueMonitorTransition(tx:Prisma.TransactionClient,input:TransitionInput){
 const monitor=await tx.qualityMonitor.findFirst({where:{id:input.monitorId,projectId:input.projectId},select:{revision:true,approvalVersion:true}});
 if(!monitor?.approvalVersion)return 0;
 const kind=input.transition,verdict=kind==='OPEN'?'FAIL':kind==='RECOVERY'?'PASS':'ERROR';
 const payload:StoredPayload={eventId:input.eventId,kind,projectId:input.projectId,monitorId:input.monitorId,monitorRevision:monitor.revision,incidentId:input.incidentId,occurredAt:input.occurredAt.toISOString(),occurrence:Math.max(1,Math.min(1000000,input.occurrence)),verdict,...(input.runId?{runId:input.runId}:{}),...(input.checkId?{checkId:input.checkId}:{})};
 validatePayload(payload);
 const channels=await tx.notificationChannel.findMany({where:{projectId:input.projectId,id:{in:input.destinations.slice(0,20).map(x=>x.id)}}});
 const rows=channels.filter(c=>approval(c)&&input.destinations.some(d=>d.id===c.id&&d.revision===c.revision)&&
 (kind==='RECOVERY'?c.onRecovered:c.onFailed)).map(c=>({projectId:input.projectId,channelId:c.id,channelVersion:c.revision,eventId:payload.eventId,kind,payload:dbJson(payload),status:'PENDING',nextAttemptAt:new Date()}));
 return rows.length?(await tx.notificationDelivery.createMany({data:rows,skipDuplicates:true})).count:0;
}
export async function enqueueLegacyRunNotification(runId:string){
 return prisma.$transaction(async tx=>{
  const run=await tx.testRun.findUnique({where:{id:runId},select:{id:true,status:true,runMode:true,failureKind:true,testId:true,environmentId:true,scheduleId:true,suiteRunId:true,startedAt:true,finishedAt:true,definitionBinding:true,test:{select:{projectId:true}},suiteRun:{select:{scheduleId:true}}}});
  if(!run||run.runMode!=='NORMAL'||!['PASSED','FAILED'].includes(run.status))return 0;
  // A monitor's incident transitions own delivery; never duplicate its children.
  if(await tx.qualityMonitorTick.findFirst({where:{OR:[{runId:run.id},...(run.suiteRunId?[{runId:run.suiteRunId}]:[])]},select:{id:true}}))return 0;
  const scheduleId=run.scheduleId??run.suiteRun?.scheduleId;if(scheduleId&&await tx.qualityMonitor.findUnique({where:{scheduleId},select:{id:true}}))return 0;
  const previous=run.status==='PASSED'&&run.definitionBinding?await tx.testRun.findFirst({where:{testId:run.testId,environmentId:run.environmentId,definitionBinding:run.definitionBinding,runMode:'NORMAL',status:{in:['PASSED','FAILED']},startedAt:{lt:run.startedAt}},orderBy:{startedAt:'desc'},select:{status:true,failureKind:true}}):null;
  const recovered=previous?.status==='FAILED'&&previous.failureKind==='ASSERTION';
  const kind=run.status==='FAILED'?'RUN_FAILED':recovered?'RUN_RECOVERY':'RUN_PASSED';
  const payload:SafeDeliveryPayload={eventId:'run:'+run.id,projectId:run.test.projectId,checkId:run.testId,runId:run.id,kind,verdict:run.status==='PASSED'?'PASS':run.failureKind==='ASSERTION'?'FAIL':'ERROR',occurredAt:(run.finishedAt??run.startedAt).toISOString()};
  validatePayload(payload);
  const channels=await tx.notificationChannel.findMany({where:{projectId:run.test.projectId,enabled:true,revokedAt:null,egressApprovedAt:{not:null},encryptedConfig:{not:null}}});
  const rows=channels.filter(c=>kind==='RUN_FAILED'?c.onFailed:kind==='RUN_RECOVERY'?c.onRecovered||c.onPassed:c.onPassed).map(c=>({projectId:run.test.projectId,channelId:c.id,channelVersion:c.revision,eventId:payload.eventId,kind,payload:dbJson(payload),status:'PENDING',nextAttemptAt:new Date()}));
  return rows.length?(await tx.notificationDelivery.createMany({data:rows,skipDuplicates:true})).count:0;
 });
}
export async function enqueueTestDelivery(channelId:string,projectId:string){
 const channel=await prisma.notificationChannel.findFirst({where:{id:channelId,projectId}});
 if(!channel||!approval(channel))throw new IntegrationError('INTEGRATION_APPROVAL_REQUIRED',409);
 const payload:SafeDeliveryPayload={eventId:'test:'+randomUUID(),projectId,kind:'TEST',verdict:'TEST',occurredAt:new Date().toISOString()};
 return prisma.notificationDelivery.create({data:{projectId,channelId,channelVersion:channel.revision,eventId:payload.eventId,kind:'TEST',payload:dbJson(payload),nextAttemptAt:new Date()}});
}
async function currentMonitor(payload:StoredPayload,channelId:string,version:number){
 if(!payload.monitorId)return true;
 const m=await prisma.qualityMonitor.findFirst({where:{id:payload.monitorId,projectId:payload.projectId},select:{revision:true,approvalVersion:true,environmentId:true,state:true,maintenanceUntil:true,destinations:true,schedule:{select:{enabled:true}}}});
 if(!m||!m.schedule.enabled||m.revision!==payload.monitorRevision||!m.approvalVersion||m.state==='PAUSED'||m.maintenanceUntil&&m.maintenanceUntil>new Date())return false;
 const destinations=Array.isArray(m.destinations)?m.destinations:[];if(!destinations.some(d=>d&&typeof d==='object'&&!Array.isArray(d)&&d.id===channelId&&d.revision===version))return false;
 const scope=await prisma.securityConfiguration.findUnique({where:{projectId_environmentId:{projectId:payload.projectId,environmentId:m.environmentId}}});return isCurrentScope(scope);
}
export async function processContinuousDelivery(id:string,wire?:IntegrationWire){
 const now=new Date(),claimToken=randomUUID();
 const claimed=await prisma.notificationDelivery.updateMany({where:{id,status:{in:['PENDING','RETRY']},nextAttemptAt:{lte:now},attempts:{lt:attemptsMax}},data:{status:'SENDING',claimToken,claimedAt:now,attempts:{increment:1}}});
 if(!claimed.count)return;
 const row=await prisma.notificationDelivery.findUniqueOrThrow({where:{id}});
 let status='FAILED',code='INTEGRATION_APPROVAL_REQUIRED',nextAttemptAt:Date|null=null;
 try{
  const c=await prisma.notificationChannel.findFirst({where:{id:row.channelId,projectId:row.projectId}});
  if(!c||!approval(c)||c.revision!==row.channelVersion||!channelTypes.has(c.type)){status='SUPPRESSED';code='INTEGRATION_APPROVAL_REVOKED';}
  else{
   const payload=row.payload as unknown as StoredPayload;validatePayload(payload);
   if(!await currentMonitor(payload,c.id,c.revision)){status='SUPPRESSED';code='MONITOR_APPROVAL_REVOKED';}
   else{
    const config=openIntegrationConfig(c.projectId,c.id,c.type as ChannelType,c.revision,c.encryptedConfig!);
    // Re-read current revision immediately before sending. A concurrent revoke
    // after dispatch cannot unsend a message already accepted by the provider.
    const fresh=await prisma.notificationChannel.findUnique({where:{id:c.id}});
    if(!fresh||!approval(fresh)||fresh.revision!==c.revision||!await currentMonitor(payload,c.id,c.revision))throw new IntegrationError('INTEGRATION_APPROVAL_REVOKED',409);
    const outcome=await deliverNotification(c.type as ChannelType,config,payload,wire);
    status=outcome.status;code=outcome.code;
    if(status==='RETRY'){
     const delay=Math.max(outcome.retryMs??2000,2000*2**(row.attempts-1));
     if(row.attempts>=attemptsMax||delay>24*3600000){status='FAILED';code='RATE_LIMIT_RETRY_EXHAUSTED';}
     else nextAttemptAt=new Date(Date.now()+delay+Math.floor(Math.random()*500));
    }
   }
  }
 }catch(e){if(e instanceof IntegrationError){status=e.code==='DELIVERY_UNKNOWN'?'UNKNOWN':'FAILED';code=e.code;}else {status='UNKNOWN';code='DELIVERY_UNKNOWN';}}
 const written=await prisma.notificationDelivery.updateMany({where:{id,status:'SENDING',claimToken},data:{status,code,nextAttemptAt,claimToken:null,claimedAt:null}});
 if(written.count&&row.kind==='TEST')await prisma.notificationChannel.updateMany({where:{id:row.channelId,projectId:row.projectId,revision:row.channelVersion},data:{lastTestAt:new Date(),lastTestStatus:status}}).catch(()=>undefined);
}
export async function drainContinuousDeliveries(){
 const now=new Date();
 await prisma.notificationDelivery.updateMany({where:{status:'SENDING',claimedAt:{lt:new Date(now.getTime()-leaseMs)}},data:{status:'UNKNOWN',code:'DELIVERY_UNKNOWN',claimToken:null,claimedAt:null,nextAttemptAt:null}});
 const rows=await prisma.notificationDelivery.findMany({where:{status:{in:['PENDING','RETRY']},nextAttemptAt:{lte:now},attempts:{lt:attemptsMax}},orderBy:{createdAt:'asc'},take:10,select:{id:true}});
 // Bounded serial send; no parallel bursts to a configured channel.
 for(const row of rows)await processContinuousDelivery(row.id);
}
export function publicDelivery(row:any){return {id:row.id,eventId:row.eventId,channelId:row.channelId,channelVersion:row.channelVersion,kind:row.kind,status:row.status,code:row.code,attempts:row.attempts,nextAttemptAt:row.nextAttemptAt,createdAt:row.createdAt,updatedAt:row.updatedAt,payload:row.payload};}
