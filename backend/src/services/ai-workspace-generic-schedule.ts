import {Prisma,type Schedule,type AiWorkspaceTask,type AiWorkspaceSession,type TestRun} from '@prisma/client';
import prisma from '../prisma';
import {requireProjectRole} from '../utils/project-access';
import {WorkspaceError,workspacePlanVersion,safeWorkspaceText} from './ai-workspace-policy';
import {genericDigest,genericPlanSchema,isGenericWorkflow,type GenericOperation} from './ai-workspace-generic-policy';
import {bindGenericPlan,genericScope} from './ai-workspace-generic';
import {buildDataCaseSnapshot} from '../utils/test-data';
import {genericScheduleActivationSchema,isControlledGenericSchedule,isolatedScheduleFixture,nextOneShotOccurrence,matchesOneShotOccurrence,oneShotRequestKey,type ArmedActivation} from './ai-workspace-schedule-policy';

type Tx=Prisma.TransactionClient;
type TaskRow=AiWorkspaceTask&{session:AiWorkspaceSession};
const json=(value:unknown)=>JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const stale=()=>new WorkspaceError(409,'PLAN_STALE');
const denied=()=>new WorkspaceError(403,'SCOPE_DENIED');
const unsupported=()=>new WorkspaceError(400,'UNSUPPORTED_TASK');

async function bindSchedule(tx:Tx,row:Schedule,actor:string,lock=false){
  const fixture=isolatedScheduleFixture();if(!fixture)throw denied();
  if(!row.workspaceTaskRef||!isControlledGenericSchedule(row)||!row.suiteId||row.testId||!row.environmentId||!row.timezone)throw stale();
  const source=await tx.aiWorkspaceTask.findUnique({where:{id:row.workspaceTaskRef},include:{session:true}});
  if(!source||source.status!=='SUCCEEDED'||source.actorId!==actor||source.session.ownerId!==actor||source.scheduleId!==row.id||source.suiteId!==row.suiteId||source.session.projectId!==row.projectId||source.session.environmentId!==row.environmentId||!isGenericWorkflow(source.workflow))throw stale();
  const scope={projectId:row.projectId,environmentId:row.environmentId};
  const parsed=genericPlanSchema.safeParse(source.plan);
  if(!parsed.success||!source.planVersion||workspacePlanVersion(source.id,source.scopeRevision,source.providerId,source.providerRevision,parsed.data)!==source.planVersion)throw stale();
  const op=parsed.data.operation;
  // Only a new compound that passed its already-approved immediate run may
  // receive the one-shot test permission. No old ordinary schedule or create-only plans.
  if(op.kind!=='CREATE_WORKFLOW'||!op.run||!op.schedule||!source.suiteRunId||op.browserRequests?.length)throw unsupported();
  const passed=await tx.suiteRun.findUnique({where:{id:source.suiteRunId},select:{status:true,suiteId:true,workspaceTaskRef:true,projectId:true,environmentId:true,scheduleId:true}});
  if(!passed||passed.status!=='PASSED'||passed.suiteId!==row.suiteId||passed.workspaceTaskRef!==source.id||passed.projectId!==row.projectId||passed.environmentId!==row.environmentId||passed.scheduleId)throw stale();
  const config=await genericScope(tx,scope,actor,source.scopeRevision,lock,true);
  if(!config?.origins.includes(fixture.origin))throw denied();
  const operation:GenericOperation={kind:'RUN_SUITE',suiteId:row.suiteId,passive:op.passive,...(op.browserRequests?{browserRequests:op.browserRequests}:{})};
  const bound=await bindGenericPlan(tx,scope,actor,operation,source.scopeRevision,lock);
  const prepare=(Array.isArray(source.steps)?source.steps as Array<{kind:string,result?:{suiteRuntimeBinding?:string}}>:[]).find(x=>x.kind==='PREPARE');
  if(!prepare?.result?.suiteRuntimeBinding||prepare.result.suiteRuntimeBinding!==bound.binding||bound.suite?.row?.executionMode!=='SEQUENTIAL'||!bound.checks.length)throw new WorkspaceError(409,'CHECK_CHANGED');
  for(const item of bound.checks){
    if([...item.browserOrigins,...item.httpOrigins].some(origin=>origin!==fixture.origin))throw denied();
    for(const step of item.expanded.steps){
      if(step.action==='httpRequest'&&!['GET','HEAD','OPTIONS'].includes(step.http!.method))throw unsupported();
    }
    for(const db of item.connections){if(!fixture.db||db.host!==fixture.db.host||db.port!==fixture.db.port||db.database!==fixture.db.database||db.accessMode!=='READ_ONLY')throw denied();}
  }
  return {source,scope,config,bound,operation,fixture};
}
export async function verifyGenericScheduleDraft(tx:Tx,row:Schedule,actor:string,lock=false){
  if(row.enabled||genericScheduleActivationSchema.safeParse(row.workspaceActivation).data?.state!=='DRAFT')throw stale();
  await bindSchedule(tx,row,actor,lock);
}
async function lockSchedule(tx:Tx,id:string,projectId:string){
  await tx.$queryRaw`SELECT id FROM "Project" WHERE id=${projectId} FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM "Schedule" WHERE id=${id} FOR UPDATE`;
  const row=await tx.schedule.findUnique({where:{id}});
  if(!row||row.projectId!==projectId)throw stale();return row;
}
export async function makeGenericSchedulePreview(tx:Tx,row:Schedule,actor:string,now:Date,lock=false){
  if(row.enabled||genericScheduleActivationSchema.safeParse(row.workspaceActivation).data?.state!=='DRAFT')throw stale();
  const checked=await bindSchedule(tx,row,actor,lock);
  const slot=nextOneShotOccurrence(row.cron,row.timezone!,now);if(!slot)throw new WorkspaceError(400,'INVALID_INPUT');
  // Approval and run must both fit within the exact current owner's scope.
  if(!checked.config.expiresAt||checked.config.expiresAt.getTime()<=Date.parse(slot.expiresAt)+checked.config.runTimeoutMs)throw denied();
  const approval={actorId:actor,sourcePlanVersion:checked.source.planVersion!,binding:checked.bound.binding,scopeRevision:checked.source.scopeRevision,
    fixtureDigest:checked.fixture.digest,cron:row.cron,timezone:row.timezone!,...slot};
  const version=genericDigest({scheduleId:row.id,suiteId:row.suiteId,lastRunAt:row.lastRunAt,sourceTaskId:row.workspaceTaskRef,approval});
  return {approval,preview:{scheduleId:row.id,version,cron:row.cron,timezone:row.timezone!,...slot,scopeRevision:checked.source.scopeRevision,
    checks:checked.bound.checks.map(c=>({id:c.check!.id,name:safeWorkspaceText(c.name,200)??'[redacted]'})),oneShot:true as const}};
}
export async function activateGenericSchedule(row:Schedule,actor:string,version:string){
  return prisma.$transaction(async tx=>{
    const current=await lockSchedule(tx,row.id,row.projectId);
    const {approval,preview}=await makeGenericSchedulePreview(tx,current,actor,new Date(),true);
    if(preview.version!==version)throw stale();
    return tx.schedule.update({where:{id:current.id},data:{enabled:true,workspaceActivation:json({kind:'GENERIC_ONESHOT',state:'ARMED',version,...approval})}});
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:15000});
}
export async function revokeGenericSchedule(row:Schedule,actor:string){
  return prisma.$transaction(async tx=>{
    const current=await lockSchedule(tx,row.id,row.projectId);
    await requireProjectRole(current.projectId,actor,['OWNER','EDITOR'],tx);
    if(!isControlledGenericSchedule(current))throw stale();
    // Revocation also invalidates a consumed child at its next guarded step.
    return tx.schedule.update({where:{id:current.id},data:{enabled:false,workspaceActivation:json({kind:'GENERIC_ONESHOT',state:'REVOKED'})}});
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
}
export async function updateGenericScheduleTime(row:Schedule,actor:string,cron:string,timezone:string){
  // Only a protected disabled, unused draft can be edited. The activation
  // version binds its exact time, and changes can never broaden permission.
  if(!nextOneShotOccurrence(cron,timezone,new Date())){
    // A draft may carry an ordinary future calendar schedule; enforce syntax
    // separately (activation is only for a tick within ten minutes).
    const {CronExpressionParser}=await import('cron-parser');
    try{if(cron.trim().split(/\s+/).length!==5)throw new Error();CronExpressionParser.parse(cron,{tz:timezone}).next();}catch{throw new WorkspaceError(400,'INVALID_INPUT');}
  }
  return prisma.$transaction(async tx=>{
    const current=await lockSchedule(tx,row.id,row.projectId);
    await requireProjectRole(current.projectId,actor,['OWNER','EDITOR'],tx);
    if(current.enabled||genericScheduleActivationSchema.safeParse(current.workspaceActivation).data?.state!=='DRAFT')throw stale();
    await bindSchedule(tx,current,actor,true);
    return tx.schedule.update({where:{id:current.id},data:{cron,timezone}});
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:15000});
}
async function markRejected(current:Schedule,activation:ArmedActivation){
  await prisma.$transaction(async tx=>{
    const fresh=await lockSchedule(tx,current.id,current.projectId);
    const read=genericScheduleActivationSchema.safeParse(fresh.workspaceActivation).data;
    if(fresh.enabled&&read?.state==='ARMED'&&read.version===activation.version)
      await tx.schedule.update({where:{id:fresh.id},data:{enabled:false,workspaceActivation:json({kind:'GENERIC_ONESHOT',state:'REVOKED'})}});
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
}
export async function runScheduledGeneric(schedule:Schedule,scheduledAt:Date){
  const activation=genericScheduleActivationSchema.safeParse(schedule.workspaceActivation).data;
  if(!activation||activation.state!=='ARMED')return 'STOP' as const;
  try{return await prisma.$transaction(async tx=>{
    const current=await lockSchedule(tx,schedule.id,schedule.projectId),read=genericScheduleActivationSchema.safeParse(current.workspaceActivation).data;
    if(!current.enabled||read?.state!=='ARMED'||read.version!==activation.version)return 'STOP' as const;
    const now=new Date();
    if(scheduledAt.getTime()<Date.parse(read.nextRunAt)&&now.getTime()<Date.parse(read.expiresAt))return 'IGNORE' as const;
    if(!matchesOneShotOccurrence(read,scheduledAt,now)||current.cron!==read.cron||current.timezone!==read.timezone)throw stale();
    const checked=await bindSchedule(tx,current,read.actorId,true);
    if(checked.fixture.digest!==read.fixtureDigest||checked.source.planVersion!==read.sourcePlanVersion||checked.source.scopeRevision!==read.scopeRevision||checked.bound.binding!==read.binding)throw stale();
    if(await tx.suiteRun.count({where:{projectId:current.projectId,workspaceTaskRef:{not:null},status:'RUNNING'}})||await tx.aiWorkspaceTask.count({where:{session:{projectId:current.projectId},status:{in:['PLANNING','AWAITING_CONFIRMATION','RUNNING','WAITING_RUN']}}}))throw new WorkspaceError(409,'BUSY');
    const requestKey=oneShotRequestKey(current.id,read.nextRunAt);
    // Atomic durable occurrence consumption + child creation. The unique task
    // request key is the additional database guard across callback replicas.
    if(await tx.aiWorkspaceTask.findUnique({where:{sessionId_requestKey:{sessionId:checked.source.sessionId,requestKey}}}))throw stale();
    const steps=['PREPARE','EXECUTE','REPORT'].map(kind=>({kind,title:kind}));
    const plan=genericPlanSchema.parse({targetUrl:checked.fixture.origin+'/',expectedStatus:200,checkId:null,timeoutMs:Math.min(checked.config.requestTimeoutMs,30000),
      explanation:'Human-approved isolated one-shot scheduled execution; no AI request.',operation:checked.operation,binding:checked.bound.binding,details:checked.bound.details,steps});
    const maxRun=Math.min(300000,checked.config.runTimeoutMs);
    const task=await tx.aiWorkspaceTask.create({data:{sessionId:checked.source.sessionId,actorId:read.actorId,requestKey,prompt:'Scheduled isolated one-shot run (no AI call)',targetUrl:plan.targetUrl,expectedStatus:200,
      scopeRevision:read.scopeRevision,providerId:checked.source.providerId,providerRevision:checked.source.providerRevision,providerName:checked.source.providerName,model:checked.source.model,destination:checked.source.destination,language:checked.source.language,
      workflow:{kind:'GENERIC'},status:'WAITING_RUN',deadlineAt:new Date(now.getTime()+maxRun),suiteId:current.suiteId,scheduleId:current.id,plan:json(plan)}});
    const suite=checked.bound.suite!.row!,sc=checked.bound.suite!.config;
    const suiteRun=await tx.suiteRun.create({data:{workspaceTaskRef:task.id,suiteId:suite.id,projectId:current.projectId,suiteName:suite.name,environmentId:current.environmentId,scheduleId:current.id,triggeredBy:read.actorId,
      executionMode:'SEQUENTIAL',status:'RUNNING',currentOrder:0,configSnapshot:json(sc),startedAt:now}});
    const first=checked.bound.checks[0],dataCase=first.selectedCase===undefined?undefined:buildDataCaseSnapshot(first.input.testData,first.selectedCase);
    const child=await tx.testRun.create({data:{testId:first.check!.id,environmentId:current.environmentId,scheduleId:current.id,workspaceTaskRef:task.id,suiteRunId:suiteRun.id,suiteOrder:0,stepsSnapshot:json(first.expanded),
      ...(dataCase?{dataCaseName:dataCase.dataCaseName,dataCaseIndex:dataCase.dataCaseIndex,dataCaseVariables:json(dataCase.dataCaseVariables)}:{})}});
    await tx.aiWorkspaceTask.update({where:{id:task.id},data:{planVersion:workspacePlanVersion(task.id,read.scopeRevision,task.providerId,task.providerRevision,plan),checkId:first.check!.id,runId:child.id,suiteRunId:suiteRun.id,
      steps:json([{kind:'PREPARE',status:'SUCCEEDED'},{kind:'EXECUTE',status:'RUNNING',result:{suiteRunId:suiteRun.id}},{kind:'REPORT',status:'PENDING'}])}});
    await tx.schedule.update({where:{id:current.id},data:{enabled:false,lastRunAt:now,workspaceActivation:json({...read,state:'CONSUMED',childTaskId:task.id,consumedAt:now.toISOString()})}});
    return 'STOP' as const;
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:15000});}catch{await markRejected(schedule,activation).catch(()=>{});return 'STOP' as const;}
}
export async function verifyScheduledGenericRun(run:TestRun,task:TaskRow){
  if(!run.scheduleId)throw stale();
  const current=await prisma.schedule.findUnique({where:{id:run.scheduleId}}),fixture=isolatedScheduleFixture();
  const read=genericScheduleActivationSchema.safeParse(current?.workspaceActivation).data;
  if(!current||!fixture||!isControlledGenericSchedule(current)||current.enabled||read?.state!=='CONSUMED'||read.childTaskId!==task.id||current.id!==task.scheduleId||current.projectId!==task.session.projectId||current.environmentId!==task.session.environmentId||current.suiteId!==task.suiteId||current.cron!==read.cron||current.timezone!==read.timezone||task.actorId!==read.actorId||task.scopeRevision!==read.scopeRevision||read.fixtureDigest!==fixture.digest||task.requestKey!==oneShotRequestKey(current.id,read.nextRunAt))throw stale();
  if(!run.suiteRunId||task.suiteRunId!==run.suiteRunId)throw stale();
  const suiteRun=await prisma.suiteRun.findUnique({where:{id:run.suiteRunId},select:{workspaceTaskRef:true,scheduleId:true,suiteId:true,projectId:true,environmentId:true,triggeredBy:true}});
  if(!suiteRun||suiteRun.workspaceTaskRef!==task.id||suiteRun.scheduleId!==current.id||suiteRun.suiteId!==current.suiteId||suiteRun.projectId!==current.projectId||suiteRun.environmentId!==current.environmentId||suiteRun.triggeredBy!==read.actorId)throw stale();
  const source=await prisma.aiWorkspaceTask.findUnique({where:{id:current.workspaceTaskRef??''},select:{planVersion:true,status:true,actorId:true,sessionId:true}});
  if(!source||source.planVersion!==read.sourcePlanVersion||source.status!=='SUCCEEDED'||source.actorId!==read.actorId||source.sessionId!==task.sessionId)throw stale();
  const plan=genericPlanSchema.safeParse(task.plan);
  if(!plan.success||plan.data.binding!==read.binding)throw stale();
}
let lastExpirySweep=0;
export async function revokeExpiredGenericSchedules(){
  if(Date.now()-lastExpirySweep<20_000)return;lastExpirySweep=Date.now();
  const rows=await prisma.schedule.findMany({where:{enabled:true,workspaceActivation:{path:['kind'],equals:'GENERIC_ONESHOT'}},take:100});
  for(const row of rows){const read=genericScheduleActivationSchema.safeParse(row.workspaceActivation).data;
    if(read?.state==='ARMED'&&(Date.parse(read.expiresAt)<Date.now()||!isolatedScheduleFixture()))await markRejected(row,read).catch(()=>{});}
}
