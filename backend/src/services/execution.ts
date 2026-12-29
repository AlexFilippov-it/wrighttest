
import { createHash, randomBytes } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { Prisma, type ApiToken, type TestRun } from '@prisma/client';
import { z } from 'zod';
import prisma from '../prisma';
import { getProjectAccess, requireProjectRole } from '../utils/project-access';
import { bindGenericPlan, genericScope, type GenericRunGuard } from './ai-workspace-generic';
import { genericDigest, genericEqual, type GenericOperation } from './ai-workspace-generic-policy';
import { createSuiteRunRows, submitSuiteRun } from './suite-runner';
import {createNativeCheckRunRows} from './native-execution';
import { enqueueTestRun } from '../queue/batch-sequencer';
import {currentPrivateGrant} from './private-execution';
import {monitorReadOnlySteps} from './monitor-policy';
import type {Step} from '../types/step';

export const executionBase = '/v1/executions';
const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const baseScope = z.strictObject({
  projectId: id, environmentId: id, kind: z.enum(['check', 'suite']), targetId: id,
  dataCaseIndex: z.number().int().min(0).max(99).optional(),
  // By default requests with side effects are not allowed. The owner has to
  // approve the exact revision and explicitly acknowledge a synthetic sandbox.
  sideEffects: z.enum(['READ_ONLY', 'SYNTHETIC_ISOLATED']).default('READ_ONLY'),
  browserRequests: z.array(z.strictObject({method:z.enum(['POST','PUT','PATCH','DELETE']), url:z.string().url().max(1024)})).max(20).default([])
});
export const tokenCreateSchema = baseScope.extend({
  name: z.string().trim().min(1).max(80),
  expiresInDays: z.number().int().min(1).max(90)
});
export const savedScopeSchema = baseScope.extend({
  binding: z.string().regex(/^[a-f0-9]{64}$/),
  scopeRevision: z.number().int().nonnegative()
});
type Scope = z.infer<typeof savedScopeSchema>;
type ScopeInput = z.infer<typeof baseScope>;
export class ExecutionError extends Error {
  constructor(public statusCode: number, public code: string){super(code);}
}
const deny = () => new ExecutionError(403, 'EXECUTION_SCOPE_DENIED');
const stale = () => new ExecutionError(409, 'EXECUTION_REVISION_CHANGED');
const metadataText = z.string().min(1).max(200).regex(/^[A-Za-z0-9_./:@+ -]+$/).refine(v=>!/(?:wt[msc]_|sk-|Bearer |password[:=]|token[:=]|secret[:=])/i.test(v));
const metadataSchema = z.strictObject({
  source: z.enum(['CLI','CI']).default('CLI'),
  provider: z.enum(['github','gitlab','other']).optional(),
  commit: z.string().regex(/^[a-fA-F0-9]{7,64}$/).optional(),
  ref: metadataText.optional(), pipelineId: metadataText.optional(), jobId: metadataText.optional(),
  jobUrl: z.string().max(512).url().refine(raw=>{try {const u=new URL(raw);return u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&!/(?:wt[msc]_|sk-)/i.test(u.pathname);}catch{return false;}}).optional(),
  buildVerified: z.boolean().optional()
});
export const triggerSchema = z.strictObject({
  projectId:id, environmentId:id, kind:z.enum(['check','suite']), targetId:id,
  dataCaseIndex:z.number().int().min(0).max(99).optional(),
  idempotencyKey:z.string().min(8).max(200).regex(/^[A-Za-z0-9_.:/@+-]+$/),
  metadata:metadataSchema.default({source:'CLI'})
});
const prefix = 'wtc_';
const hash = (value:string)=>createHash('sha256').update(value).digest('hex');
export type Verified = { tokenId:string; actorId:string; scope:Scope };
const verified = new WeakMap<FastifyRequest, Verified>();
export const executionIdentity = (req:FastifyRequest)=>verified.get(req);
const allowed = new Set([
  'GET '+executionBase+'/version', 'POST '+executionBase,
  'GET '+executionBase+'/:id', 'GET '+executionBase+'/:id/report','POST '+executionBase+'/:id/cancel'
]);
export function ciTokenAllows(method:string,route:string){return allowed.has(method+' '+route);}
export async function authenticateExecutionToken(req:FastifyRequest,bearer:string):Promise<200|401|403>{
  if(!bearer.startsWith(prefix))return 401;
  const row=await prisma.apiToken.findUnique({where:{tokenHash:hash(bearer)},include:{user:{select:{id:true,email:true}}}});
  if(!row||row.revokedAt||!row.expiresAt||row.expiresAt<=new Date())return 401;
  const scope=savedScopeSchema.safeParse(row.ciScope);
  if(row.profile!=='CI_EXECUTION'||!scope.success||row.securityProjectId||row.securityEnvironmentId||!ciTokenAllows(req.method,req.routeOptions.url??''))return 403;
  const member=await getProjectAccess(scope.data.projectId,row.userId);
  if(member?.member.role!=='OWNER')return 403;
  const result=await prisma.apiToken.updateMany({where:{id:row.id,profile:'CI_EXECUTION',revokedAt:null,expiresAt:{gt:new Date()}},data:{lastUsedAt:new Date()}});
  if(result.count!==1)return 401;
  req.user={userId:row.userId,email:row.user.email,authMethod:'apiToken'};
  verified.set(req,{tokenId:row.id,actorId:row.userId,scope:scope.data});
  return 200;
}
function operation(scope:ScopeInput):GenericOperation {
  return scope.kind==='suite'
    ? {kind:'RUN_SUITE',suiteId:scope.targetId,passive:false,browserRequests:scope.browserRequests}
    : {kind:'RUN_CHECK',checkId:scope.targetId,dataCaseIndex:scope.dataCaseIndex,passive:false,browserRequests:scope.browserRequests};
}
export async function executionBinding(tx:Prisma.TransactionClient,actor:string,scope:ScopeInput,revision?:number){
  const cfg=await genericScope(tx,{projectId:scope.projectId,environmentId:scope.environmentId},actor,revision,false,true);
  if(!cfg)throw deny();
  if(scope.kind==='suite'&&scope.dataCaseIndex!==undefined)throw deny();
  const privateGrant=await currentPrivateGrant(tx,{projectId:scope.projectId,environmentId:scope.environmentId});
  const bound=await bindGenericPlan(tx,{projectId:scope.projectId,environmentId:scope.environmentId},actor,operation(scope),cfg.revision,false,'',privateGrant,scope.sideEffects==='READ_ONLY');
  if(!bound.checks.length)throw deny();
  if(scope.sideEffects==='READ_ONLY'&&(scope.browserRequests.length||bound.checks.some(c=>c.expanded.steps.some(s=>s.http&&!['GET','HEAD','OPTIONS'].includes(s.http.method)))))throw deny();
  if(scope.sideEffects==='SYNTHETIC_ISOLATED'&&(bound.checks.some(c=>c.browserOrigins.length>0&&!c.browserIsolation||c.expanded.steps.some(s=>s.http&&!['GET','HEAD','OPTIONS'].includes(s.http.method)&&s.http.followRedirects!==false))||bound.suite?.row?.executionMode==='INDEPENDENT'))throw deny();
  return {cfg,bound,privateGrant};
}
export async function createExecutionAuthority(tx:Prisma.TransactionClient,actor:string, input:z.infer<typeof tokenCreateSchema>){
  const {name,expiresInDays,...scope}=input;
    await requireProjectRole(scope.projectId,actor,['OWNER'],tx);
    const {cfg,bound}=await executionBinding(tx,actor,scope);
    const count=await tx.apiToken.count({where:{userId:actor,profile:'CI_EXECUTION',revokedAt:null,expiresAt:{gt:new Date()}}});
    if(count>=25)throw new ExecutionError(409,'TOKEN_LIMIT');
    const secret=prefix+randomBytes(32).toString('base64url');
    const row=await tx.apiToken.create({data:{userId:actor,name,profile:'CI_EXECUTION',ciScope:{...scope,binding:bound.binding,scopeRevision:cfg.revision} as Prisma.InputJsonValue,tokenHash:hash(secret),tokenPrefix:secret.slice(0,12),expiresAt:new Date(Date.now()+expiresInDays*86400000)},select:{id:true,name:true,tokenPrefix:true,expiresAt:true,createdAt:true}});
    await tx.executionAudit.create({data:{projectId:scope.projectId,actorId:actor,action:'CI_TOKEN_CREATED',targetId:row.id}});
    return {...row,token:secret};
}
export async function createExecutionToken(actor:string,input:z.infer<typeof tokenCreateSchema>){
  return prisma.$transaction(tx=>createExecutionAuthority(tx,actor,input),{isolationLevel:'Serializable',timeout:30000,maxWait:10000});
}
export async function listExecutionTokens(actor:string,projectId:string){
  await requireProjectRole(projectId,actor,['OWNER']);
  const rows=await prisma.apiToken.findMany({where:{profile:'CI_EXECUTION',ciScope:{path:['projectId'],equals:projectId}},select:{id:true,name:true,tokenPrefix:true,expiresAt:true,revokedAt:true,lastUsedAt:true,createdAt:true,ciScope:true},orderBy:{createdAt:'desc'},take:200});
  return rows.map(({ciScope,...row})=>{const parsed=savedScopeSchema.parse(ciScope);const {binding,...scope}=parsed;return {...row,scope};});
}
export async function revokeExecutionToken(actor:string,projectId:string,tokenId:string){
  await requireProjectRole(projectId,actor,['OWNER']);
  return prisma.$transaction(async tx=>{
    await requireProjectRole(projectId,actor,['OWNER'],tx);
    const result=await tx.apiToken.updateMany({where:{id:tokenId,profile:'CI_EXECUTION',ciScope:{path:['projectId'],equals:projectId},revokedAt:null},data:{revokedAt:new Date()}});
    if(!result.count)throw new ExecutionError(404,'TOKEN_NOT_FOUND');
    await tx.executionAudit.create({data:{projectId,actorId:actor,action:'CI_TOKEN_REVOKED',targetId:tokenId}});
  });
}
function sameScope(scope:ScopeInput,input:z.infer<typeof triggerSchema>){
  return scope.projectId===input.projectId&&scope.environmentId===input.environmentId&&scope.kind===input.kind&&scope.targetId===input.targetId&&scope.dataCaseIndex===input.dataCaseIndex;
}
function currentToken(row:ApiToken|null, identity:Verified){
  if(!row||row.profile!=='CI_EXECUTION'||row.userId!==identity.actorId||row.revokedAt||!row.expiresAt||row.expiresAt<=new Date()||!genericEqual(row.ciScope,identity.scope))throw deny();
}
/** Common transactional invocation creation used by API/CI, scheduler and
 * the explicitly approved Workspace native Suite. No queue/network before commit. */
export async function createScopedExecutionRows(tx:Prisma.TransactionClient,identity:Verified,input:z.infer<typeof triggerSchema>,scheduleId?:string,workspaceTaskRef?:string){
 if(!sameScope(identity.scope,input)||workspaceTaskRef&&input.kind!=='suite')throw deny();
 const key=hash(input.idempotencyKey),payloadHash=genericDigest({...input,idempotencyKey:undefined,scheduleId});
      // Serialize all runs for the same approved Environment and target, not
      // simply a bearer token. A failed write outcome must not be replayed.
      await tx.$queryRaw`SELECT id FROM "Environment" WHERE id=${input.environmentId} FOR UPDATE`;
      currentToken(await tx.apiToken.findUnique({where:{id:identity.tokenId}}),identity);
      const monitor=scheduleId?await tx.qualityMonitor.findUnique({where:{scheduleId}}):null;
      if(scheduleId){await tx.$queryRaw`SELECT id FROM "Schedule" WHERE id=${scheduleId} FOR UPDATE`;const schedule=await tx.schedule.findUnique({where:{id:scheduleId}});const activation=schedule?.workspaceActivation as {kind?:string;tokenId?:string;cron?:string;timezone?:string;version?:string}|null;const nativeTarget=monitor?monitor.projectId===input.projectId&&monitor.environmentId===input.environmentId&&monitor.targetKind===input.kind&&monitor.targetId===input.targetId&&monitor.approvalVersion===activation?.version&&identity.scope.sideEffects==='READ_ONLY'&&(input.kind==='suite'?schedule?.suiteId===input.targetId&&schedule.testId===null:schedule?.testId===input.targetId&&schedule.suiteId===null):input.kind==='suite'&&schedule?.suiteId===input.targetId;if(!schedule?.enabled||schedule.projectId!==input.projectId||schedule.environmentId!==input.environmentId||!nativeTarget||activation?.kind!=='RECURRING_EXECUTION'||activation.tokenId!==identity.tokenId||schedule.cron!==activation.cron||schedule.timezone!==activation.timezone)throw deny();}
      await requireProjectRole(input.projectId,identity.actorId,['OWNER'],tx);
      const {cfg,bound}=await executionBinding(tx,identity.actorId,identity.scope,identity.scope.scopeRevision);
      if(bound.binding!==identity.scope.binding)throw stale();
      if(monitor&&bound.checks.some(c=>!monitorReadOnlySteps(c.expanded.steps as Step[])))throw deny();
      if(identity.scope.sideEffects==='SYNTHETIC_ISOLATED'){
        const [active]=await tx.$queryRaw<Array<{blocked:boolean}>>`SELECT EXISTS(
          SELECT 1 FROM "ExecutionInvocation" i LEFT JOIN "TestRun" r ON r."executionInvocationId"=i.id
          LEFT JOIN "SuiteRun" s ON s."executionInvocationId"=i.id LEFT JOIN "TestRun" child ON child."suiteRunId"=s.id
          WHERE i."projectId"=${input.projectId} AND i."environmentId"=${input.environmentId} AND i."targetId"=${input.targetId}
          AND (r.status IN ('PENDING','RUNNING') OR r."failureKind"='UNCERTAIN' OR s.status IN ('PENDING','RUNNING') OR child."failureKind"='UNCERTAIN')) AS blocked`;
        const nativeActive=input.kind==='suite'?await tx.suiteRun.count({where:{suiteId:input.targetId,projectId:input.projectId,environmentId:input.environmentId,status:{in:['PENDING','RUNNING']}}}):await tx.testRun.count({where:{testId:input.targetId,environmentId:input.environmentId,status:{in:['PENDING','RUNNING']}}});
        if(active?.blocked||nativeActive)throw new ExecutionError(409,'ACTIVE_OR_UNCERTAIN_EXECUTION');
      }
      const inv=await tx.executionInvocation.create({data:{tokenId:identity.tokenId,actorId:identity.actorId,projectId:input.projectId,environmentId:input.environmentId,kind:input.kind,targetId:input.targetId,idempotencyKey:key,payloadHash,binding:bound.binding,scopeRevision:cfg.revision,metadata:(scheduleId?{source:"SCHEDULE",scheduleId}:workspaceTaskRef?{source:'WORKSPACE',workspaceTaskRef}:input.metadata) as Prisma.InputJsonValue}});
      await tx.executionAudit.create({data:{projectId:input.projectId,actorId:identity.actorId,action:scheduleId?'SCHEDULE_TRIGGER':workspaceTaskRef?'WORKSPACE_TRIGGER':'CI_TRIGGER',targetId:inv.id}});
      if(input.kind==='suite'){
        const suite=bound.suite?.row;if(!suite)throw deny();
        const created=await createSuiteRunRows(tx,suite,{environmentId:input.environmentId,triggeredBy:identity.actorId,executionInvocationId:inv.id,scheduleId,source:scheduleId?'SCHEDULE':workspaceTaskRef?'WORKSPACE':'CI'});
        if(workspaceTaskRef){
          await tx.suiteRun.update({where:{id:created.suiteRun.id},data:{workspaceTaskRef}});
          await tx.testRun.updateMany({where:{suiteRunId:created.suiteRun.id},data:{workspaceTaskRef}});
        }
        return {id:inv.id,suite:created,check:null};
      }
      const check=bound.checks[0].check;if(!check)throw deny();
      const run=await createNativeCheckRunRows(tx,check,{environmentId:input.environmentId,dataCaseIndex:input.dataCaseIndex,executionInvocationId:inv.id,scheduleId,source:scheduleId?'SCHEDULE':workspaceTaskRef?'WORKSPACE':'CI'});
      return {id:inv.id,suite:null,check:run};
}
export async function triggerExecution(identity:Verified,input:z.infer<typeof triggerSchema>,scheduleId?:string){
  if(!sameScope(identity.scope,input))throw deny();
  const key=hash(input.idempotencyKey),payloadHash=genericDigest({...input,idempotencyKey:undefined,scheduleId});
  const getExisting=()=>prisma.executionInvocation.findUnique({where:{tokenId_idempotencyKey:{tokenId:identity.tokenId,idempotencyKey:key}}});
  const replay=async()=>{const row=await getExisting();if(!row)return null;if(row.payloadHash!==payloadHash)throw new ExecutionError(409,'IDEMPOTENCY_CONFLICT');return row.id;};
  const existing=await replay();if(existing)return {id:existing,replayed:true};
  let created;
  try {
    created = await prisma.$transaction(async tx=>{
      return createScopedExecutionRows(tx,identity,input,scheduleId);
    },{isolationLevel:'Serializable',timeout:15000});
  }catch(e){
    // Concurrent retries either use the committed identical invocation or
    // preserve a failure. Never create a second independently queued native run.
    if(e instanceof Prisma.PrismaClientKnownRequestError&&['P2002','P2034'].includes(e.code)){
      const previous=await replay();if(previous)return {id:previous,replayed:true};
      throw new ExecutionError(409,'RETRY_SAME_KEY');
    }
    throw e;
  }
  try{
    if(created.suite)await submitSuiteRun(created.suite,input.environmentId);
    else if(created.check)await enqueueTestRun(created.check);
  }catch {
    if(created.check)await prisma.testRun.updateMany({where:{id:created.check.id,status:'PENDING'},data:{status:'FAILED',failureKind:'INFRASTRUCTURE',error:'Queue submission failed.',finishedAt:new Date(),durationMs:0}});
  }
  return {id:created.id,replayed:false};
}
export async function getInvocation(id:string,identity?:Verified,actor?:string){
  const row=await prisma.executionInvocation.findUnique({where:{id}});
  if(!row)throw new ExecutionError(404,'RUN_NOT_FOUND');
  if(identity&&(row.tokenId!==identity.tokenId||row.projectId!==identity.scope.projectId||row.environmentId!==identity.scope.environmentId||row.targetId!==identity.scope.targetId))throw new ExecutionError(404,'RUN_NOT_FOUND');
  if(!identity){if(!actor)throw deny();await requireProjectRole(row.projectId,actor,['OWNER','EDITOR','VIEWER']);}
  return row;
}
export async function assertExecutionGuard(run:TestRun,steps:unknown):Promise<GenericRunGuard>{
  const parent=run.suiteRunId?await prisma.suiteRun.findUnique({where:{id:run.suiteRunId},select:{executionInvocationId:true,status:true,configSnapshot:true,projectId:true,environmentId:true,suiteId:true,currentOrder:true,executionMode:true}}):null;
  const invocationId=run.executionInvocationId??parent?.executionInvocationId;
  if(!invocationId)throw deny();
  const inv=await prisma.executionInvocation.findUnique({where:{id:invocationId}});
  if(!inv||inv.cancelledAt||run.environmentId!==inv.environmentId||run.runMode!=='NORMAL')throw deny();
  const metadata=inv.metadata as {source?:string;workspaceTaskRef?:string}|null;
  let workspaceDeadline=Infinity;
  if(metadata?.source==='WORKSPACE'){
    const task=metadata.workspaceTaskRef?await prisma.aiWorkspaceTask.findUnique({where:{id:metadata.workspaceTaskRef},select:{status:true,suiteRunId:true,actorId:true,deadlineAt:true}}):null;
    if(!task||task.status!=='WAITING_RUN'||task.suiteRunId!==run.suiteRunId||task.actorId!==inv.actorId||task.deadlineAt<=new Date())throw deny();
    workspaceDeadline=task.deadlineAt.getTime();
  }

  const token=await prisma.apiToken.findUnique({where:{id:inv.tokenId}});
  const parsed=savedScopeSchema.safeParse(token?.ciScope);
  if(!parsed.success)throw deny();
  const scope=parsed.data;
  const monitor=run.scheduleId?await prisma.qualityMonitor.findUnique({where:{scheduleId:run.scheduleId}}):null;
  if(run.scheduleId){const schedule=await prisma.schedule.findUnique({where:{id:run.scheduleId}});const activation=schedule?.workspaceActivation as {kind?:string;tokenId?:string;version?:string}|null;if(!schedule?.enabled||activation?.kind!=='RECURRING_EXECUTION'||activation.tokenId!==inv.tokenId||monitor&&(monitor.approvalVersion!==activation.version||monitor.projectId!==inv.projectId||monitor.environmentId!==inv.environmentId||monitor.targetId!==inv.targetId||monitor.targetKind!==inv.kind||scope.sideEffects!=='READ_ONLY'))throw deny();}
  currentToken(token,{tokenId:inv.tokenId,actorId:inv.actorId,scope});
  if(scope.projectId!==inv.projectId||scope.environmentId!==inv.environmentId||scope.kind!==inv.kind||scope.targetId!==inv.targetId||scope.binding!==inv.binding)throw deny();
  await requireProjectRole(inv.projectId,inv.actorId,['OWNER']);
  const {cfg,bound,privateGrant}=await executionBinding(prisma,inv.actorId,scope,inv.scopeRevision);
  if(bound.binding!==inv.binding)throw stale();
  if(monitor&&bound.checks.some(c=>!monitorReadOnlySteps(c.expanded.steps as Step[])))throw deny();
  if(parent&&(parent.status!=='RUNNING'||parent.projectId!==inv.projectId||parent.environmentId!==inv.environmentId||parent.suiteId!==scope.targetId||!genericEqual(parent.configSnapshot,bound.suite?.config)||(parent.executionMode==='SEQUENTIAL'&&parent.currentOrder!==run.suiteOrder)))throw stale();
  if(!parent&&(scope.kind!=='check'||run.testId!==scope.targetId))throw deny();
  const selected=bound.checks[parent?run.suiteOrder??-1:0];
  if(!selected||selected.check?.id!==run.testId||!genericEqual(steps,selected.expanded.steps))throw stale();
  const isolation=selected.browserIsolation;
  const deadlineAt=new Date(Math.min(workspaceDeadline,token!.expiresAt!.getTime(),cfg.expiresAt?.getTime()??0,inv.createdAt.getTime()+Math.min(cfg.runTimeoutMs*(bound.checks.length+1),900000),run.startedAt.getTime()+Math.min(cfg.runTimeoutMs,isolation?.runTimeoutMs??Infinity),isolation?Date.parse(isolation.expiresAt):Infinity));
  if(deadlineAt<=new Date())throw stale();
  return {kind:'GENERIC',...(monitor?{monitorReadOnly:true}:{}),paceBrowser:scope.sideEffects==='READ_ONLY'&&Boolean(isolation),taskId:run.id,projectId:inv.projectId,environmentId:inv.environmentId,
    origins:[...new Set([...selected.browserOrigins,...selected.httpOrigins,...(isolation?.dependencyOrigins??[])])],
    requestBudget:Math.min(cfg.requestBudget,isolation?.requestBudget??Infinity),
    projectRequestsPerMinute:cfg.projectRequestsPerMinute,originRequestsPerMinute:cfg.originRequestsPerMinute,
    timeoutMs:Math.min(cfg.requestTimeoutMs,isolation?.requestTimeoutMs??Infinity),deadlineAt,browserOrigins:selected.browserOrigins,httpOrigins:selected.httpOrigins,
    ...(isolation?{browserIsolation:isolation}:{}),browserRequests:scope.browserRequests,privateGrant,visualReferences:selected.visualReferences,connections:selected.connections};
}


export async function cancelExecution(identity:Verified,id:string){
 const row=await getInvocation(id,identity);
 return prisma.$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM "ExecutionInvocation" WHERE id=${id} FOR UPDATE`;
  currentToken(await tx.apiToken.findUnique({where:{id:identity.tokenId}}),identity);
  const c=await tx.testRun.findUnique({where:{executionInvocationId:id},select:{id:true,status:true}});
  const suite=await tx.suiteRun.findUnique({where:{executionInvocationId:id},select:{id:true,status:true}});
  if(c&&['PASSED','FAILED'].includes(c.status)||suite&&['PASSED','FAILED','CANCELLED'].includes(suite.status))throw new ExecutionError(409,'ALREADY_TERMINAL');
  await tx.executionInvocation.update({where:{id},data:{cancelledAt:new Date()}});
  if(c)await tx.testRun.updateMany({where:{id:c.id,status:'PENDING'},data:{status:'FAILED',failureKind:'CANCELLED',finishedAt:new Date(),error:'Cancelled before start.'}});
  if(suite){await tx.suiteRun.updateMany({where:{id:suite.id,status:{in:['PENDING','RUNNING']}},data:{status:'CANCELLED',finishedAt:new Date(),outputSnapshot:null}});await tx.testRun.updateMany({where:{suiteRunId:suite.id,status:'PENDING'},data:{status:'FAILED',failureKind:'CANCELLED',finishedAt:new Date(),error:'Cancelled before start.'}});}
  await tx.executionAudit.create({data:{projectId:row.projectId,actorId:identity.actorId,action:'CI_CANCELLED',targetId:id}});
  return {executionId:id,status:'CANCELLED'};
 });
}
