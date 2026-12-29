
import {CronExpressionParser} from 'cron-parser';
import type {Prisma,Schedule} from '@prisma/client';
import prisma from '../prisma';
import {requireProjectRole} from '../utils/project-access';
import {genericDigest} from './ai-workspace-generic-policy';
import {WorkspaceError} from './ai-workspace-policy';
import {createExecutionAuthority,executionBinding,savedScopeSchema,triggerExecution,ExecutionError} from './execution';
const deny=()=>new ExecutionError(403,'RECURRING_SCOPE_DENIED');
type ReadActivation={kind:'RECURRING_EXECUTION';tokenId:string;actorId:string;cron:string;timezone:string;version:string};
export const isRecurringSchedule=(row:{workspaceActivation:unknown})=>{
 const activation=row.workspaceActivation as {kind?:string}|null;
 return activation?.kind==='RECURRING_EXECUTION'||activation?.kind==='RECURRING_EXECUTION_DRAFT';
};
function nextOccurrence(row:Schedule,now:Date){
 const parts=row.cron.trim().split(/\s+/).length;
 if(parts!==5&&!(parts===6&&process.env.NODE_ENV==='test'&&process.env.WRIGHTTEST_RECURRING_TEST_SECONDS==='1'))throw deny();
 try{return CronExpressionParser.parse(row.cron,{currentDate:now,tz:row.timezone??'UTC'}).next().toDate();}catch{throw deny();}
}
async function approval(tx:Prisma.TransactionClient,row:Schedule,actor:string){
 await requireProjectRole(row.projectId,actor,['OWNER'],tx);
 if(await tx.qualityMonitor.findUnique({where:{scheduleId:row.id},select:{id:true}}))throw deny();
 if(row.enabled||!row.suiteId||row.testId||!row.environmentId)throw deny();
 const scope={projectId:row.projectId,environmentId:row.environmentId,kind:'suite' as const,targetId:row.suiteId,sideEffects:'READ_ONLY' as const,browserRequests:[]};
 const {cfg,bound}=await executionBinding(tx,actor,scope);
 const next=nextOccurrence(row,new Date());
 if(!cfg.expiresAt||next>=cfg.expiresAt)throw deny();
 const version=genericDigest({scheduleId:row.id,cron:row.cron,timezone:row.timezone??'UTC',scope,binding:bound.binding,scopeRevision:cfg.revision});
 return {scope,version,preview:{version,scheduleId:row.id,cron:row.cron,timezone:row.timezone??'UTC',nextRunAt:next.toISOString(),expiresAt:cfg.expiresAt.toISOString(),checks:bound.checks.map(x=>({id:x.check!.id,name:x.name})),sideEffects:'READ_ONLY'}};
}
export async function recurringPreview(id:string,actor:string){
 const row=await prisma.schedule.findUnique({where:{id}});if(!row)throw deny();
 await requireProjectRole(row.projectId,actor,['OWNER']);
 const activation=row.workspaceActivation as ReadActivation|null;
 if(row.enabled&&activation?.kind==='RECURRING_EXECUTION')return {enabled:true,cron:row.cron,timezone:row.timezone??'UTC',nextRunAt:nextOccurrence(row,new Date()).toISOString(),lastRunAt:row.lastRunAt?.toISOString()??null};
 try{return {enabled:false,...(await approval(prisma,row,actor)).preview};}
 catch(error){
  // The disabled state remains observable even when the next occurrence is
  // outside the old permission window. Do not return an activation version.
  if(activation?.kind==='RECURRING_EXECUTION'&&(error instanceof ExecutionError||error instanceof WorkspaceError)&&error.statusCode>=400&&error.statusCode<500)
   return {enabled:false,cron:row.cron,timezone:row.timezone??'UTC',lastRunAt:row.lastRunAt?.toISOString()??null,reactivationBlocked:true};
  throw error;
 }
}
export async function activateRecurring(id:string,actor:string,version:string){
 return prisma.$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM "Schedule" WHERE id=${id} FOR UPDATE`;
  const row=await tx.schedule.findUnique({where:{id}});if(!row)throw deny();
  const checked=await approval(tx,row,actor);
  if(checked.version!==version)throw new ExecutionError(409,'RECURRING_STALE');
  const existing=row.workspaceActivation as ReadActivation|null;
  if(existing?.kind==='RECURRING_EXECUTION')await tx.apiToken.updateMany({where:{id:existing.tokenId,profile:'CI_EXECUTION',revokedAt:null},data:{revokedAt:new Date()}});
  const credential=await createExecutionAuthority(tx,actor,{...checked.scope,name:'Recurring '+row.id,expiresInDays:30});
  const activation={kind:'RECURRING_EXECUTION',tokenId:credential.id,actorId:actor,cron:row.cron,timezone:row.timezone??'UTC',version};
  const result=await tx.schedule.update({where:{id},data:{enabled:true,timezone:activation.timezone,workspaceActivation:activation as Prisma.InputJsonValue}});
  await tx.executionAudit.create({data:{projectId:row.projectId,actorId:actor,action:'RECURRING_ENABLED',targetId:row.id}});
  return result;
 },{isolationLevel:'Serializable',timeout:30000,maxWait:10000});
}
export async function pauseRecurring(id:string,actor:string){
 return prisma.$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM "Schedule" WHERE id=${id} FOR UPDATE`;
  const row=await tx.schedule.findUnique({where:{id}});if(!row||!isRecurringSchedule(row))throw deny();
  await requireProjectRole(row.projectId,actor,['OWNER'],tx);
  if(await tx.qualityMonitor.findUnique({where:{scheduleId:id},select:{id:true}}))throw deny();
  const a=row.workspaceActivation as ReadActivation|null;
  if(a?.kind==='RECURRING_EXECUTION')await tx.apiToken.updateMany({where:{id:a.tokenId,profile:'CI_EXECUTION',revokedAt:null},data:{revokedAt:new Date()}});
  const result=await tx.schedule.update({where:{id},data:{enabled:false}});
  await tx.executionAudit.create({data:{projectId:row.projectId,actorId:actor,action:'RECURRING_PAUSED',targetId:row.id}});
  return result;
 });
}
export async function runRecurringSchedule(schedule:Schedule,scheduledAt:Date){
 const latest=await prisma.schedule.findUnique({where:{id:schedule.id}});
 const a=latest?.workspaceActivation as ReadActivation|null;
 if(!latest?.enabled||a?.kind!=='RECURRING_EXECUTION'||latest.cron!==a.cron||latest.timezone!==a.timezone)return 'STOP' as const;
 try{
  // Reject stale missed occurrences; cron callback is not caller-supplied.
  const now=Date.now();if(now<scheduledAt.getTime()||now-scheduledAt.getTime()>20000||nextOccurrence(latest,new Date(scheduledAt.getTime()-1000)).getTime()!==scheduledAt.getTime())return 'IGNORE' as const;
  const token=await prisma.apiToken.findUnique({where:{id:a.tokenId}}),scope=savedScopeSchema.safeParse(token?.ciScope);
  if(!token||!scope.success||token.revokedAt||!token.expiresAt||token.expiresAt<=new Date()||scope.data.sideEffects!=='READ_ONLY')throw deny();
  await triggerExecution({tokenId:a.tokenId,actorId:a.actorId,scope:scope.data},{
    projectId:latest.projectId,environmentId:latest.environmentId!,kind:'suite',targetId:latest.suiteId!,
    idempotencyKey:'schedule:'+latest.id+':'+scheduledAt.toISOString(),metadata:{source:'CLI'}
  },latest.id);
  await prisma.schedule.updateMany({where:{id:latest.id,enabled:true,workspaceActivation:{path:['tokenId'],equals:a.tokenId}},data:{lastRunAt:scheduledAt}});
  return 'RUN' as const;
 }catch{
  // Preserve evidence and fail closed. No automatic fallback or LLM.
  await prisma.schedule.updateMany({where:{id:latest.id,enabled:true,workspaceActivation:{path:['tokenId'],equals:a.tokenId}},data:{enabled:false}});
  await prisma.apiToken.updateMany({where:{id:a.tokenId,profile:'CI_EXECUTION',revokedAt:null},data:{revokedAt:new Date()}});
  return 'STOP' as const;
 }
}
