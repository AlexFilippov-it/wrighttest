import {failureIntelligenceForRun} from '../services/failure-intelligence';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import prisma from '../prisma';
import { getAuthUser,getProjectAccessStatusCode,isApiTokenRequest,requireProjectRole } from '../utils/project-access';
import { isVerifiedHumanSession } from '../utils/human-session';
import { WorkspaceError, workspaceId } from '../services/ai-workspace-policy';
import { effectiveWorkspaceProvider } from '../services/ai-workspace';
import { providerDestination, ProviderError } from '../services/ai-provider';
import { isCurrentScope, lockedSecurityScope } from '../services/security-observations';
import { exactOrigin } from '../services/security-scope';
import {readBrowserIsolation} from '../services/browser-isolation-settings';
import {SMART_HEALING_MAX_AGE_MS} from '../services/smart-healing';
import { analyzeFailure, applyLocatorPatch, buildModelDiagnosticContext, checkRevision, diagnosticsDigest, failedStepFacts, repairEligible, repairVersion, repairView, sameCheckSnapshot, sameSafeInputs } from '../services/ai-workspace-diagnostics';

const base='/projects/:projectId/environments/:environmentId/ai-workspace/diagnostics';
const version=z.string().regex(/^[a-f0-9]{64}$/);
const consentSchema=z.strictObject({contextVersion:version,providerId:workspaceId,providerRevision:z.number().int().positive(),confirmed:z.literal(true),language:z.enum(['ru','ru-RU','en']),sessionId:workspaceId.optional()});
const confirmSchema=z.strictObject({version,confirmed:z.literal(true)});
type Params={projectId:string;environmentId:string;runId?:string;id?:string};
type Query={sessionId?:string;limit?:number|string};
type Req=FastifyRequest<{Params:Params;Querystring:Query}>;
type Tx=Prisma.TransactionClient;
const namespace=(req:Req)=>({projectId:req.params.projectId,environmentId:req.params.environmentId});
const runSelect={id:true,testId:true,status:true,runMode:true,startedAt:true,environmentId:true,stepsSnapshot:true,stepResults:true,error:true,dataCaseIndex:true,dataCaseName:true,variablesSnapshot:true} as const;
function actor(req:Req,reply:FastifyReply){
 reply.header('Cache-Control','private, no-store');
 if(!isVerifiedHumanSession(req)||isApiTokenRequest(req)){reply.code(403).send({code:'FORBIDDEN'});return;}
 return getAuthUser(req).userId;
}
function fail(reply:FastifyReply,e:unknown){
 if(e instanceof WorkspaceError)return reply.code(e.statusCode).send({code:e.code});
 if(e instanceof z.ZodError)return reply.code(400).send({code:'INVALID_INPUT'});
 if(e instanceof ProviderError)return reply.code(422).send({code:e.code});
 if(e instanceof Prisma.PrismaClientKnownRequestError&&['P2002','P2034'].includes(e.code))return reply.code(409).send({code:'CONTEXT_CHANGED'});
 const status=getProjectAccessStatusCode(e);
 if(status===403||status===404)return reply.code(status).send({code:status===403?'FORBIDDEN':'NOT_FOUND'});
 return reply.code(500).send({code:'WORKSPACE_UNAVAILABLE'});
}
async function scoped<T>(req:Req,userId:string,write:boolean,fn:(tx:Tx,role:string)=>Promise<T>){
 const ns=namespace(req);
 return prisma.$transaction(async tx=>{
  const {member}=await requireProjectRole(ns.projectId,userId,write?['OWNER','EDITOR']:['OWNER','EDITOR','VIEWER'],tx);
  if(write){
   await tx.$queryRaw`SELECT id FROM "ProjectMember" WHERE id=${member.id} FOR UPDATE`;
   await requireProjectRole(ns.projectId,userId,['OWNER','EDITOR'],tx);
  }
  if(!await tx.environment.findUnique({where:{projectId_id:{projectId:ns.projectId,id:ns.environmentId}},select:{id:true}}))throw new WorkspaceError(404,'NOT_FOUND');
  return fn(tx,member.role);
 },{isolationLevel:write?Prisma.TransactionIsolationLevel.Serializable:Prisma.TransactionIsolationLevel.RepeatableRead});
}
async function contextFor(tx:Tx,req:Req,userId:string,role:string,sessionId?:string){
 const ns=namespace(req),runId=workspaceId.parse(req.params.runId);
 const source=await tx.testRun.findFirst({where:{id:runId,environmentId:ns.environmentId,status:'FAILED',runMode:'NORMAL',test:{projectId:ns.projectId}},select:runSelect});
 if(!source)throw new WorkspaceError(404,'NOT_FOUND');
 const check=await tx.test.findFirst({where:{id:source.testId,projectId:ns.projectId,OR:[{environmentId:null},{environmentId:ns.environmentId}]}});
 if(!check)throw new WorkspaceError(404,'NOT_FOUND');
 const previous=await tx.testRun.findFirst({where:{testId:check.id,environmentId:ns.environmentId,status:'PASSED',runMode:'NORMAL',startedAt:{lt:source.startedAt}},orderBy:{startedAt:'desc'},select:runSelect});
 const history=await tx.aiWorkspaceLocatorRepair.findMany({where:{...ns,checkId:check.id},orderBy:{createdAt:'desc'},take:20});
 const cfg=await tx.securityConfiguration.findUnique({where:{projectId_environmentId:ns}});
 let scopeRevision:number|null=null; if(cfg?.collectTraffic&&isCurrentScope(cfg))try{if(cfg.origins.includes(exactOrigin(check.url)))scopeRevision=cfg.revision;}catch{/* dynamic or unknown origin: no automatic repair */}
 let override:string|null=null;
 if(sessionId){const s=await tx.aiWorkspaceSession.findFirst({where:{...ns,id:workspaceId.parse(sessionId),ownerId:userId},select:{providerId:true}});if(!s)throw new WorkspaceError(404,'NOT_FOUND');override=s.providerId;}
 const provider=role==='VIEWER'?null:await effectiveWorkspaceProvider(tx,override);
 const latest=await tx.testRun.findFirst({where:{testId:check.id,environmentId:ns.environmentId,runMode:'NORMAL',status:{in:['PASSED','FAILED']}},orderBy:[{startedAt:'desc'},{id:'desc'}],select:{id:true}});
 const auth=check.useProjectAuthentication?await tx.projectAuthState.findUnique({where:{projectId_environmentId:ns},select:{enabled:true}}):null;
 const step=failedStepFacts(source);
 const liveIsolation=step?.healing?await readBrowserIsolation(tx,ns):null;
 const evidenceDigest=step?.healing?diagnosticsDigest(step.healing):null;
 const changedSinceRun=!sameCheckSnapshot(check,source)||check.updatedAt>source.startedAt,
 eligible=role!=='VIEWER'&&latest?.id===source.id&&!auth?.enabled&&repairEligible(check,source,previous,scopeRevision,step,liveIsolation?.revision??null);
 const environmentEvidence={bound:check.environmentId===ns.environmentId,scopeCurrent:scopeRevision!==null,previousDefinitionSame:!!previous&&sameCheckSnapshot(check,previous),previousInputsSame:!!previous&&sameSafeInputs(source,previous)};
 const intelligence=await failureIntelligenceForRun(ns.projectId,ns.environmentId,source.id,userId,tx);
 // The exact occurrence and last comparable PASS are independent of the
 // legacy latest-PASS self-healing gate. No raw application text enters AI.
 const observedIntelligence={comparison:intelligence.comparison,occurrence:intelligence.occurrence,lastComparablePass:intelligence.lastComparablePass,flake:intelligence.flake,group:intelligence.group?{id:intelligence.group.id,code:intelligence.group.code,category:intelligence.group.category,confidence:intelligence.group.confidence,state:intelligence.group.state,count:intelligence.group.count,episode:intelligence.group.episode}:null};
 const modelContext={...buildModelDiagnosticContext(step,!!previous,changedSinceRun,history.length,eligible,environmentEvidence),failureIntelligence:observedIntelligence};
 const facts={runId:source.id,checkId:check.id,checkName:check.name,status:source.status,startedAt:source.startedAt,
  failedStep:step?{...step,healing:undefined,...(step.healing?{evidenceSource:'LIVE_ISOLATED_V2',observedAt:new Date(step.healing.observedAt).toISOString()}:{}),locator:role==='VIEWER'?null:step.locator,candidates:eligible?step.candidates:[]}:null,
  previousSuccess:previous?{runId:previous.id,startedAt:previous.startedAt}:null,previousComparableSuccess:intelligence.lastComparablePass,failureIntelligence:observedIntelligence,changedSinceRun,canRepair:eligible,dataCaseIndex:source.dataCaseIndex,
  history:role==='VIEWER'?[]:history.map(r=>({...repairView(r),canMutate:r.actorId===userId})),checkUpdatedAt:check.updatedAt,environmentEvidence,limits:[...modelContext.limits,'Locator repair requires a previously passing identical Check, a unique current candidate, current scope and explicit confirmation. Rollback restores only the locator and requires an unchanged version.']};
 const contextVersion=diagnosticsDigest({userId,ns,role,sessionId:sessionId??null,runId,checkVersion:checkRevision(check),provider:provider?{id:provider.id,revision:provider.revision}:null,scopeRevision,isolationRevision:liveIsolation?.revision??null,evidenceDigest,modelContext,facts});
 return {contextVersion,facts,provider,modelContext,source,previous,check,scopeRevision,eligible,evidenceDigest,observationAt:step?.healing?.observedAt??null};
}
export async function aiWorkspaceDiagnosticsRoutes(app:FastifyInstance){
 app.get<{Params:Params;Querystring:Query}>(base+'/runs',async(req,reply)=>{
  const user=actor(req,reply);if(!user)return;
  try{return await scoped(req,user,false,async tx=>{
   const limit=z.coerce.number().int().min(1).max(100).default(50).parse(req.query.limit);
   const cutoff=new Date(Date.now()-24*60*60*1000);
   const rows=await tx.testRun.findMany({where:{environmentId:req.params.environmentId,status:'FAILED',runMode:'NORMAL',startedAt:{gte:cutoff},test:{projectId:req.params.projectId,OR:[{environmentId:null},{environmentId:req.params.environmentId}]}},orderBy:{startedAt:'desc'},take:limit,
    select:{id:true,testId:true,status:true,startedAt:true,stepResults:true,test:{select:{name:true}}}});
   return {items:rows.map(r=>({runId:r.id,checkId:r.testId,checkName:r.test.name,status:r.status,startedAt:r.startedAt,failedStep:Array.isArray(r.stepResults)?(r.stepResults as Record<string,unknown>[]).find(s=>s?.status==='failed')?.index??null:null})),cutoff};
  });}catch(e){return fail(reply,e);}
 });
 app.get<{Params:Params;Querystring:Query}>(base+'/runs/:runId',async(req,reply)=>{
  const user=actor(req,reply);if(!user)return;
  try{return await scoped(req,user,false,async(tx,role)=>{
   const ctx=await contextFor(tx,req,user,role,req.query.sessionId);
   return {contextVersion:ctx.contextVersion,facts:ctx.facts,provider:ctx.provider?providerDestination(ctx.provider):null,canRepair:ctx.eligible,canAnalyze:role!=='VIEWER'&&!!ctx.provider};
  });}catch(e){return fail(reply,e);}
 });
 app.post<{Params:Params;Querystring:Query}>(base+'/runs/:runId/analyze',{bodyLimit:1024,config:{rateLimit:{max:5,timeWindow:'1 minute'}}},async(req,reply)=>{
  const user=actor(req,reply);if(!user)return;
  try{
   const input=consentSchema.parse(req.body);
   const ctx=await scoped(req,user,true,(tx,role)=>contextFor(tx,req,user,role,input.sessionId));
   if(ctx.contextVersion!==input.contextVersion||!ctx.provider||ctx.provider.id!==input.providerId||ctx.provider.revision!==input.providerRevision)throw new WorkspaceError(409,'CONTEXT_CHANGED');
   const result=await analyzeFailure(ctx.provider,ctx.modelContext,input.language);
   return await scoped(req,user,true,async(tx,role)=>{
    const fresh=await contextFor(tx,req,user,role,input.sessionId);
    if(fresh.contextVersion!==ctx.contextVersion)throw new WorkspaceError(409,'CONTEXT_CHANGED');
    const candidate=fresh.eligible&&fresh.facts.failedStep?.candidates.find(c=>c.id===result.proposedCandidateId);
    let proposal=null;
    if(candidate&&fresh.facts.failedStep?.locator&&fresh.scopeRevision!==null){
     const info={id:randomUUID(),...namespace(req),actorId:user,checkId:fresh.check.id,sourceRunId:fresh.source.id,stepIndex:fresh.facts.failedStep.index,before:fresh.facts.failedStep.locator,after:candidate.selector,
       beforeVersion:checkRevision(fresh.check),evidenceDigest:fresh.evidenceDigest,appliedVersion:null,status:'PROPOSED',scopeRevision:fresh.scopeRevision,expiresAt:new Date(Math.min(Date.now()+15*60_000,fresh.observationAt===null?Infinity:fresh.observationAt+SMART_HEALING_MAX_AGE_MS))};
     // Exact same proposed patch can be reused; no automatic mutations.
     const existing=await tx.aiWorkspaceLocatorRepair.findFirst({where:{...namespace(req),checkId:info.checkId,sourceRunId:info.sourceRunId,actorId:user,status:'PROPOSED',beforeVersion:info.beforeVersion,before:info.before,after:info.after,scopeRevision:info.scopeRevision,evidenceDigest:info.evidenceDigest,expiresAt:{gt:new Date()}}});
     const saved=existing??await tx.aiWorkspaceLocatorRepair.create({data:{...info,planVersion:repairVersion(info)}});
     proposal=repairView(saved);
    }
    return {facts:fresh.facts,diagnosis:result,proposal};
   });
  }catch(e){return fail(reply,e);}
 });
 async function mutate(req:Req,reply:FastifyReply,rollback:boolean){
  const user=actor(req,reply);if(!user)return;
  try{const input=confirmSchema.parse(req.body),id=workspaceId.parse(req.params.id),ns=namespace(req);
   return await scoped(req,user,true,async tx=>{
    await tx.$queryRaw`SELECT id FROM "AiWorkspaceLocatorRepair" WHERE id=${id} AND "projectId"=${ns.projectId} AND "environmentId"=${ns.environmentId} AND "actorId"=${user} FOR UPDATE`;
    const row=await tx.aiWorkspaceLocatorRepair.findFirst({where:{id,...ns,actorId:user}});
    if(!row)throw new WorkspaceError(404,'NOT_FOUND');
    if(row.status==='APPLIED'&&!rollback&&input.version===repairVersion({...row,status:'PROPOSED',appliedVersion:null}))return repairView(row);
    if(row.status==='ROLLED_BACK'&&rollback&&input.version===repairVersion({...row,status:'APPLIED'}))return repairView(row);
    if(row.planVersion!==input.version||repairVersion(row)!==input.version||row.status!==(rollback?'APPLIED':'PROPOSED')||!rollback&&row.expiresAt<=new Date())throw new WorkspaceError(409,'REPAIR_STALE');
    await tx.$queryRaw`SELECT id FROM "Test" WHERE id=${row.checkId} AND "projectId"=${ns.projectId} FOR UPDATE`;
    const check=await tx.test.findFirst({where:{id:row.checkId,projectId:ns.projectId,OR:[{environmentId:null},{environmentId:ns.environmentId}]}});
    if(!check||checkRevision(check)!==(rollback?row.appliedVersion:row.beforeVersion))throw new WorkspaceError(409,'CHECK_CHANGED');
    if(await tx.testRun.count({where:{testId:check.id,status:{in:['PENDING','RUNNING']}}}))throw new WorkspaceError(409,'BUSY');
    if(!rollback){
     const cfg=await lockedSecurityScope(tx,ns);
     if(!cfg?.collectTraffic||!isCurrentScope(cfg)||cfg.revision!==row.scopeRevision||!cfg.origins.includes(exactOrigin(check.url)))throw new WorkspaceError(403,'SCOPE_DENIED');
     const source=await tx.testRun.findFirst({where:{id:row.sourceRunId,testId:check.id,environmentId:ns.environmentId,runMode:'NORMAL',status:'FAILED'},select:runSelect});
     if(!source)throw new WorkspaceError(409,'REPAIR_STALE');
     const previous=await tx.testRun.findFirst({where:{testId:check.id,environmentId:ns.environmentId,runMode:'NORMAL',status:'PASSED',startedAt:{lt:source.startedAt}},orderBy:{startedAt:'desc'},select:runSelect});
     const latest=await tx.testRun.findFirst({where:{testId:check.id,environmentId:ns.environmentId,runMode:'NORMAL',status:{in:['PASSED','FAILED']}},orderBy:[{startedAt:'desc'},{id:'desc'}],select:{id:true}});
     const auth=check.useProjectAuthentication?await tx.projectAuthState.findUnique({where:{projectId_environmentId:ns},select:{enabled:true}}):null;
     const facts=failedStepFacts(source);
     if(facts?.healing)await tx.$queryRaw`SELECT "projectId" FROM "BrowserIsolationConfiguration" WHERE "projectId"=${ns.projectId} AND "environmentId"=${ns.environmentId} FOR UPDATE`;
     const isolation=facts?.healing?await readBrowserIsolation(tx,ns):null;
     const evidenceDigest=facts?.healing?diagnosticsDigest(facts.healing):null;
     if(latest?.id!==source.id||auth?.enabled||row.evidenceDigest!==evidenceDigest||!repairEligible(check,source,previous,cfg.revision,facts,isolation?.revision??null)||facts?.index!==row.stepIndex||facts.locator!==row.before||!facts.candidates.some(c=>c.selector===row.after))throw new WorkspaceError(409,'REPAIR_STALE');
    }
    const steps=applyLocatorPatch(check.steps,row.stepIndex,rollback?row.after:row.before,rollback?row.before:row.after);
    const saved=await tx.test.update({where:{id:check.id},data:{steps:steps as Prisma.InputJsonValue}});
    const patch=rollback?{status:'ROLLED_BACK',rolledBackAt:new Date()}:{status:'APPLIED',appliedAt:new Date(),appliedVersion:checkRevision(saved)};
    const changed={...row,...patch};
    return repairView(await tx.aiWorkspaceLocatorRepair.update({where:{id},data:{...patch,planVersion:repairVersion(changed)}}));
   });
  }catch(e){return fail(reply,e);}
 }
 app.post<{Params:Params;Querystring:Query}>(base+'/repairs/:id/confirm',{bodyLimit:1024},(req,reply)=>mutate(req,reply,false));
 app.post<{Params:Params;Querystring:Query}>(base+'/repairs/:id/rollback',{bodyLimit:1024},(req,reply)=>mutate(req,reply,true));
}
