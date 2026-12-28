
import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import {Prisma} from '@prisma/client';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import prisma from '../prisma';
import {getAuthUser,getProjectAccessStatusCode,isApiTokenRequest,requireProjectRole} from '../utils/project-access';
import {isVerifiedHumanSession} from '../utils/human-session';
import {isCurrentScope} from '../services/security-observations';
import {securityRuleCatalog} from '../services/security-rules';
import {providerDestination} from '../services/ai-provider';
import {WorkspaceError,workspaceId,workspaceJobSchema,normalizeWorkspaceTask,workspacePlanSchema,workspacePlanVersion,exactWorkspaceCheck,workspaceActive,safeWorkspaceText,isShopPlan} from '../services/ai-workspace-policy';
import {abortWorkspaceModel,advanceWorkspaceTasks,authorizeWorkspace,effectiveWorkspaceProvider,activeWorkspaceStatus,workspaceSessionView,workspaceTaskView} from '../services/ai-workspace';

import {getShopFixture,normalizeShopTask,normalizeShopFollowup,authorizeShop,sourceShopFollowup} from '../services/ai-workspace-shop';
import {schedulerService} from '../services/scheduler';
import {isGenericPlan,isGenericWorkflow,normalizeGenericPrompt,genericDialogueTitle,isNetworkOperation} from '../services/ai-workspace-generic-policy';
import {hasWorkspaceConsent,workspaceConsent} from '../services/ai-workspace-consent';
import {genericScope,verifyGenericPlan} from '../services/ai-workspace-generic';
const base='/projects/:projectId/environments/:environmentId/ai-workspace';
type Params={projectId:string;environmentId:string;sessionId?:string;taskId?:string};
const sessionInput=z.strictObject({title:z.string().trim().min(1).max(100).optional(),providerId:workspaceId.nullable().optional()});
const patchInput=z.union([z.strictObject({providerId:workspaceId.nullable()}),z.strictObject({revokeContext:z.literal(true)})]);
const confirmInput=z.strictObject({planVersion:z.string().regex(/^[a-f0-9]{64}$/),confirmed:z.literal(true)});
function ns(req:FastifyRequest<{Params:Params}>){return {projectId:req.params.projectId,environmentId:req.params.environmentId};}
function actor(req:FastifyRequest<{Params:Params}>,reply:FastifyReply){
 reply.header('Cache-Control','private, no-store');
 if(!isVerifiedHumanSession(req)||isApiTokenRequest(req)){reply.status(403).send({code:'FORBIDDEN'});return;}
 return getAuthUser(req).userId;
}
function fail(reply:FastifyReply,error:unknown){
 if(error instanceof WorkspaceError)return reply.status(error.statusCode).send({code:error.code});
 if(error instanceof Prisma.PrismaClientKnownRequestError&&['P2002','P2034'].includes(error.code))return reply.status(409).send({code:'CONTEXT_CHANGED'});
 const status=getProjectAccessStatusCode(error);
 if(status===403||status===404)return reply.status(status).send({code:status===403?'FORBIDDEN':'NOT_FOUND'});
 return reply.status(500).send({code:'WORKSPACE_UNAVAILABLE'});
}
async function scoped<T>(req:FastifyRequest<{Params:Params}>,userId:string,write:boolean,fn:(tx:Prisma.TransactionClient,role:string)=>Promise<T>){
 const scope=ns(req);
 return prisma.$transaction(async tx=>{
  const {member}=await requireProjectRole(scope.projectId,userId,write?['OWNER','EDITOR']:['OWNER','EDITOR','VIEWER'],tx);
  if(!await tx.environment.findUnique({where:{projectId_id:{projectId:scope.projectId,id:scope.environmentId}},select:{id:true}}))throw new WorkspaceError(404,'NOT_FOUND');
  if(write)await tx.$queryRaw`SELECT id FROM "ProjectMember" WHERE id=${member.id} FOR UPDATE`;
  return fn(tx,member.role);
 },{isolationLevel:write?Prisma.TransactionIsolationLevel.Serializable:Prisma.TransactionIsolationLevel.RepeatableRead});
}
async function sessionFor(tx:Prisma.TransactionClient,req:FastifyRequest<{Params:Params}>,userId:string,lock=false){
 const id=req.params.sessionId;if(!workspaceId.safeParse(id).success)throw new WorkspaceError(400,'INVALID_INPUT');
 if(lock)await tx.$queryRaw`SELECT id FROM "AiWorkspaceSession" WHERE id=${id} AND "projectId"=${req.params.projectId} AND "environmentId"=${req.params.environmentId} AND "ownerId"=${userId} FOR UPDATE`;
 const row=await tx.aiWorkspaceSession.findFirst({where:{...ns(req),id,ownerId:userId}});
 if(!row)throw new WorkspaceError(404,'NOT_FOUND');return row;
}
async function taskFor(tx:Prisma.TransactionClient,req:FastifyRequest<{Params:Params}>,userId:string,lock=false){
 const id=req.params.taskId;if(!workspaceId.safeParse(id).success)throw new WorkspaceError(400,'INVALID_INPUT');
 if(lock)await tx.$queryRaw`SELECT t.id FROM "AiWorkspaceTask" t JOIN "AiWorkspaceSession" s ON s.id=t."sessionId" WHERE t.id=${id} AND s."projectId"=${req.params.projectId} AND s."environmentId"=${req.params.environmentId} AND s."ownerId"=${userId} FOR UPDATE OF t`;
 const row=await tx.aiWorkspaceTask.findFirst({where:{id,session:{...ns(req),ownerId:userId}},include:{session:true}});
 if(!row)throw new WorkspaceError(404,'NOT_FOUND');return row;
}
async function providerOptions(tx:Prisma.TransactionClient){
 const rows=await tx.aiProvider.findMany({orderBy:{name:'asc'},take:100});
 return rows.map(providerDestination);
}
function wake(){void advanceWorkspaceTasks().catch(()=>{});}
export async function aiWorkspaceRoutes(app:FastifyInstance){
 app.get<{Params:Params}>(base+'/context',async(req,reply)=>{
  const user=actor(req,reply);if(!user)return;
  try{return await scoped(req,user,false,async(tx,role)=>{
   const scope=ns(req),config=await tx.securityConfiguration.findUnique({where:{projectId_environmentId:scope}});
   const provider=await effectiveWorkspaceProvider(tx,null);const canManage=role!=='VIEWER';
   const active=!!config?.collectTraffic&&isCurrentScope(config);
   const [checksCount,endpointsCount]=await Promise.all([tx.test.count({where:{projectId:scope.projectId}}),
    tx.securityEndpoint.count({where:{...scope,origin:{in:active?config!.origins:[]}}})]);
   return {...scope,provider:provider?providerDestination(provider):null,providers:canManage?await providerOptions(tx):[],scope:{active,origins:active?config!.origins:[],revision:config?.revision??0},canManage,
     shopFixture:canManage&&active?await getShopFixture(tx,scope,config!.origins):null,contextPreview:{...scope,checksCount,endpointsCount,rulesCount:securityRuleCatalog.length}};
  });}catch(e){return fail(reply,e);}
 });
 app.get<{Params:Params}>(base+'/sessions',async(req,reply)=>{
  const user=actor(req,reply);if(!user)return;
  try{return await scoped(req,user,false,async tx=>(await tx.aiWorkspaceSession.findMany({where:{...ns(req),ownerId:user},orderBy:{updatedAt:'desc'},take:50})).map(workspaceSessionView));}catch(e){return fail(reply,e);}
 });
 app.post<{Params:Params}>(base+'/sessions',{bodyLimit:1024},async(req,reply)=>{
  const user=actor(req,reply);if(!user)return;
  try{
   const input=sessionInput.parse(req.body??{});if(input.title&&!safeWorkspaceText(input.title,100))throw new WorkspaceError(400,'INVALID_INPUT');
   const row=await scoped(req,user,true,async tx=>{
    if(input.providerId&&!await tx.aiProvider.findUnique({where:{id:input.providerId}}))throw new WorkspaceError(404,'NOT_FOUND');
    return tx.aiWorkspaceSession.create({data:{...ns(req),ownerId:user,title:input.title??'AI Workspace',providerId:input.providerId}});
   });
   return reply.status(201).send(workspaceSessionView(row));
  }catch(e){return fail(reply,e instanceof z.ZodError?new WorkspaceError(400,'INVALID_INPUT'):e);}
 });
 app.get<{Params:Params}>(base+'/sessions/:sessionId',async(req,reply)=>{
  const user=actor(req,reply);if(!user)return;
  try{return await scoped(req,user,false,async tx=>{
   const session=await sessionFor(tx,req,user);
   const rows=await tx.aiWorkspaceTask.findMany({where:{sessionId:session.id},orderBy:{createdAt:'asc'},take:100});
   const provider=await effectiveWorkspaceProvider(tx,session.providerId);
   const recent=await tx.aiWorkspaceTask.findFirst({where:{sessionId:session.id,checkId:{not:null},status:{in:['SUCCEEDED','PARTIAL']}},orderBy:{createdAt:'desc'},select:{checkId:true}});
   const check=recent?.checkId?await tx.test.findFirst({where:{id:recent.checkId,projectId:session.projectId,OR:[{environmentId:session.environmentId},{environmentId:null}]},select:{id:true,name:true,steps:true}}):null;
   return {session:workspaceSessionView(session),tasks:rows.map(workspaceTaskView),provider:provider?providerDestination(provider):null,currentCheck:check?{id:check.id,name:safeWorkspaceText(check.name,200)??'[redacted]',stepCount:Array.isArray(check.steps)?check.steps.length:0}:null};
  });}catch(e){return fail(reply,e);}
 });
 app.patch<{Params:Params}>(base+'/sessions/:sessionId',{bodyLimit:1024},async(req,reply)=>{
  const user=actor(req,reply);if(!user)return;
  try{
   const input=patchInput.parse(req.body);
   return await scoped(req,user,true,async tx=>{
    const row=await sessionFor(tx,req,user,true);
    if(await tx.aiWorkspaceTask.count({where:{sessionId:row.id,status:{in:[...workspaceActive]}}}))throw new WorkspaceError(409,'BUSY');
    if('revokeContext' in input)return workspaceSessionView(await tx.aiWorkspaceSession.update({where:{id:row.id},data:{contextConsent:Prisma.DbNull}}));
    if(input.providerId&&!await tx.aiProvider.findUnique({where:{id:input.providerId}}))throw new WorkspaceError(404,'NOT_FOUND');
    return workspaceSessionView(await tx.aiWorkspaceSession.update({where:{id:row.id},data:{providerId:input.providerId,contextConsent:Prisma.DbNull}}));
   });
  }catch(e){return fail(reply,e instanceof z.ZodError?new WorkspaceError(400,'INVALID_INPUT'):e);}
 });
 app.post<{Params:Params}>(base+'/sessions/:sessionId/tasks',{bodyLimit:8192,config:{rateLimit:{max:5,timeWindow:'1 minute'}}},async(req,reply)=>{
  const user=actor(req,reply);if(!user)return;
  try{
   const input=workspaceJobSchema.parse(req.body);
   const row=await scoped(req,user,true,async tx=>{
    const session=await sessionFor(tx,req,user,true);
    if(input.clientRequestId){
      const already=await tx.aiWorkspaceTask.findUnique({where:{sessionId_requestKey:{sessionId:session.id,requestKey:input.clientRequestId}}});
      if(already){
        const normalized=input.workflow?.kind==='GENERIC'?{prompt:normalizeGenericPrompt(input.prompt),targetUrl:already.targetUrl,expectedStatus:200}:input.workflow&&input.workflow.kind!=='SHOP_CHECKOUT'?normalizeShopFollowup(input,already.targetUrl):input.workflow?normalizeShopTask(input):normalizeWorkspaceTask(input);
        if(already.prompt!==normalized.prompt||already.targetUrl!==normalized.targetUrl||already.expectedStatus!==normalized.expectedStatus||
        JSON.stringify(Object.entries((already.workflow??{}) as object).sort())!==JSON.stringify(Object.entries(input.workflow??{}).sort())||already.providerId!==input.providerId||already.providerRevision!==input.providerRevision||already.language!==input.language)throw new WorkspaceError(409,'CONTEXT_CHANGED');return already;}
    }
    if(input.workflow?.kind==='SHOP_CHECKOUT')throw new WorkspaceError(400,'UNSUPPORTED_TASK');
    if(input.workflow?.kind==='GENERIC'){
      const prompt=normalizeGenericPrompt(input.prompt);
      if(await tx.aiWorkspaceTask.findFirst({where:{sessionId:session.id,status:{in:[...workspaceActive]}}}))throw new WorkspaceError(409,'BUSY');
      const config=await genericScope(tx,ns(req),user,undefined,true,false);
      const provider=await effectiveWorkspaceProvider(tx,session.providerId);
      if(!provider||provider.id!==input.providerId||provider.revision!==input.providerRevision)throw new WorkspaceError(409,'PROVIDER_CHANGED');
      const binding=workspaceConsent(provider,config?.revision??0);
      if(!input.confirmedContext&&!hasWorkspaceConsent(session,provider,config?.revision??0))throw new WorkspaceError(409,'CONSENT_REQUIRED');
      if(input.confirmedContext&&input.rememberContext)await tx.aiWorkspaceSession.update({where:{id:session.id},data:{contextConsent:binding}});
      const taskCount=await tx.aiWorkspaceTask.count({where:{sessionId:session.id}});
      if(taskCount>=100)throw new WorkspaceError(409,'LIMIT');
      const task=await tx.aiWorkspaceTask.create({data:{prompt,targetUrl:config?.origins[0]?new URL('/',config.origins[0]).href:'https://invalid.invalid/',expectedStatus:200,workflow:input.workflow,sessionId:session.id,requestKey:input.clientRequestId??randomUUID(),actorId:user,
        contextConsentRequired:!input.confirmedContext,scopeRevision:config?.revision??0,providerId:provider.id,providerRevision:provider.revision,providerName:provider.name,model:provider.model,destination:provider.baseUrl,language:input.language,deadlineAt:new Date(Date.now()+10*60_000)}});
      await tx.aiWorkspaceSession.update({where:{id:session.id},data:{updatedAt:new Date(),...(taskCount===0&&session.title==='AI Workspace'?{title:genericDialogueTitle(prompt)}:{})}});
      return task;
    }
    if(!input.confirmedContext)throw new WorkspaceError(409,'CONSENT_REQUIRED');
    const followup=input.workflow?await sourceShopFollowup(tx,session,user,input.workflow):null;
    const normalized=followup?normalizeShopFollowup(input,followup.sourcePlan.targetUrl):normalizeWorkspaceTask(input);
    const active=await tx.aiWorkspaceTask.findFirst({where:{sessionId:session.id,status:{in:[...workspaceActive]}}});
    if(active)throw new WorkspaceError(409,'BUSY');
    const config=followup?followup.securityConfig:await authorizeWorkspace(tx,ns(req),user,normalized.targetUrl,undefined,true);
    const provider=await effectiveWorkspaceProvider(tx,session.providerId);
    if(!provider||provider.id!==input.providerId||provider.revision!==input.providerRevision)throw new WorkspaceError(409,'PROVIDER_CHANGED');
    if(config.requestTimeoutMs<100)throw new WorkspaceError(409,'SCOPE_DENIED');
    if(await tx.aiWorkspaceTask.count({where:{sessionId:session.id}})>=100)throw new WorkspaceError(409,'LIMIT');
    const task=await tx.aiWorkspaceTask.create({data:{prompt:normalized.prompt,targetUrl:normalized.targetUrl,expectedStatus:normalized.expectedStatus,...(input.workflow?{workflow:input.workflow}:{}),sessionId:session.id,requestKey:input.clientRequestId??randomUUID(),actorId:user,
      scopeRevision:config.revision,providerId:provider.id,providerRevision:provider.revision,providerName:provider.name,model:provider.model,
      destination:provider.baseUrl,language:input.language,deadlineAt:new Date(Date.now()+10*60_000)}});
    await tx.aiWorkspaceSession.update({where:{id:session.id},data:{updatedAt:new Date()}});
    return task;
   });wake();return reply.status(202).send(workspaceTaskView(row));
  }catch(e){return fail(reply,e instanceof z.ZodError?new WorkspaceError(400,'INVALID_INPUT'):e);}
 });
 app.get<{Params:Params}>(base+'/tasks/:taskId',async(req,reply)=>{
  const user=actor(req,reply);if(!user)return;
  try{return await scoped(req,user,false,async tx=>workspaceTaskView(await taskFor(tx,req,user)));}catch(e){return fail(reply,e);}
 });
 app.post<{Params:Params}>(base+'/tasks/:taskId/confirm',{bodyLimit:1024},async(req,reply)=>{
  const user=actor(req,reply);if(!user)return;
  try{
   const input=confirmInput.parse(req.body);
   const row=await scoped(req,user,true,async tx=>{
    const task=await taskFor(tx,req,user,true);
    if(task.planVersion!==input.planVersion)throw new WorkspaceError(409,'PLAN_STALE');
    if(['RUNNING','WAITING_RUN','SUCCEEDED','PARTIAL'].includes(task.status))return task;
    const plan=workspacePlanSchema.safeParse(task.plan);
    if(task.status!=='AWAITING_CONFIRMATION'||task.deadlineAt<=new Date()||!plan.success||
      workspacePlanVersion(task.id,task.scopeRevision,task.providerId,task.providerRevision,plan.data)!==input.planVersion)throw new WorkspaceError(409,'PLAN_STALE');
    if(isGenericPlan(plan.data)){
      if(!isGenericWorkflow(task.workflow))throw new WorkspaceError(409,'PLAN_STALE');
      const chosen=await effectiveWorkspaceProvider(tx,task.session.providerId);
      if(!chosen||chosen.id!==task.providerId||chosen.revision!==task.providerRevision||chosen.baseUrl!==task.destination)throw new WorkspaceError(409,'PROVIDER_CHANGED');
      await verifyGenericPlan(tx,task,plan.data,true);
      const config=await genericScope(tx,ns(req),user,task.scopeRevision,true);
      await tx.$queryRaw`SELECT id FROM "Project" WHERE id=${req.params.projectId} FOR UPDATE`;
      if(await tx.aiWorkspaceTask.count({where:{id:{not:task.id},session:{projectId:req.params.projectId},status:{in:['RUNNING','WAITING_RUN']}}})||
        await tx.suiteRun.count({where:{projectId:req.params.projectId,workspaceTaskRef:{not:null},status:'RUNNING'}}))throw new WorkspaceError(409,'BUSY');
      return tx.aiWorkspaceTask.update({where:{id:task.id},data:{status:'RUNNING',deadlineAt:new Date(Date.now()+Math.min(300000,isNetworkOperation(plan.data.operation)?config?.runTimeoutMs??60000:60000))}});
    }
    const config=isShopPlan(plan.data)?(await authorizeShop(tx,ns(req),user,plan.data.targetUrl,plan.data.workflow,task.scopeRevision,true)).config:await authorizeWorkspace(tx,ns(req),user,plan.data.targetUrl,task.scopeRevision,true);
    const chosen=await effectiveWorkspaceProvider(tx,task.session.providerId);
    if(!chosen||chosen.id!==task.providerId||chosen.revision!==task.providerRevision)throw new WorkspaceError(409,'PROVIDER_CHANGED');
    if(isShopPlan(plan.data)&&plan.data.workflow.kind!=='SHOP_CHECKOUT'){
      const input=task.workflow as Parameters<typeof sourceShopFollowup>[3];
      await sourceShopFollowup(tx,task.session,user,input,plan.data);
    }
    if(plan.data.checkId){
      const check=await tx.test.findUnique({where:{id:plan.data.checkId}});
      if(!check||!exactWorkspaceCheck(check,req.params.projectId,req.params.environmentId,plan.data.targetUrl,plan.data.expectedStatus,plan.data.timeoutMs))throw new WorkspaceError(409,'CHECK_CHANGED');
    }
    // A conservative first-stage policy serializes Workspace runs within an
    // project. Existing ordinary runs remain unchanged.
    await tx.$queryRaw`SELECT id FROM "Project" WHERE id=${req.params.projectId} FOR UPDATE`;
    const inFlight=await tx.aiWorkspaceTask.count({where:{id:{not:task.id},session:{projectId:req.params.projectId},status:{in:['RUNNING','WAITING_RUN']}}});
    if(inFlight||await tx.suiteRun.count({where:{projectId:req.params.projectId,workspaceTaskRef:{not:null},status:'RUNNING'}}))throw new WorkspaceError(409,'BUSY');
    const recent=await tx.aiWorkspaceTask.findMany({where:{id:{not:task.id},session:{projectId:req.params.projectId},runId:{not:null},updatedAt:{gte:new Date(Date.now()-60000)}},select:{targetUrl:true,workflow:true}});
    const recentScheduled=await tx.suiteRun.count({where:{projectId:req.params.projectId,workspaceTaskRef:{not:null},scheduleId:{not:null},createdAt:{gte:new Date(Date.now()-60000)}}});
    const cost=(rows:typeof recent)=>rows.reduce((n,x)=>n+(x.workflow?5:1),0)+recentScheduled*5+(isShopPlan(plan.data)?plan.data.workflow.kind==='SHOP_RESCHEDULE'?0:5:1);
    if(!(isShopPlan(plan.data)&&plan.data.workflow.kind==='SHOP_RESCHEDULE')&&(cost(recent)>config.projectRequestsPerMinute||cost(recent.filter(x=>new URL(x.targetUrl).origin===new URL(plan.data.targetUrl).origin))>config.originRequestsPerMinute))
      throw new WorkspaceError(409,'LIMIT');
    return tx.aiWorkspaceTask.update({where:{id:task.id},data:{status:'RUNNING',deadlineAt:new Date(Date.now()+Math.min(300000,config.runTimeoutMs+2*120000))}});
   });wake();return workspaceTaskView(row);
  }catch(e){return fail(reply,e instanceof z.ZodError?new WorkspaceError(400,'INVALID_INPUT'):e);}
 });
 app.post<{Params:Params}>(base+'/tasks/:taskId/cancel',{bodyLimit:1024},async(req,reply)=>{
  const user=actor(req,reply);if(!user)return;
  try{
   const row=await scoped(req,user,true,async tx=>{
    const task=await taskFor(tx,req,user,true);if(!activeWorkspaceStatus(task.status))return task;
    // Pending, owned ordinary runs must not become orphaned on cancellation.
    // Already-started ordinary requests may finish; no subsequent Workspace
    // action is authorized and their result remains available via the Run link.
    if(task.suiteRunId){
      const native=await tx.suiteRun.findFirst({where:{id:task.suiteRunId,workspaceTaskRef:task.id},select:{executionInvocationId:true}});
      if(native?.executionInvocationId){
        const inv=await tx.executionInvocation.findUnique({where:{id:native.executionInvocationId},select:{tokenId:true}});
        await tx.executionInvocation.updateMany({where:{id:native.executionInvocationId,cancelledAt:null},data:{cancelledAt:new Date()}});
        if(inv)await tx.apiToken.updateMany({where:{id:inv.tokenId,profile:'CI_EXECUTION',revokedAt:null},data:{revokedAt:new Date()}});
      }
      await tx.suiteRun.updateMany({where:{id:task.suiteRunId,workspaceTaskRef:task.id,status:'RUNNING'},data:{status:'CANCELLED',finishedAt:new Date(),outputSnapshot:null,error:'AI Workspace cancelled.'}});
      await tx.testRun.updateMany({where:{suiteRunId:task.suiteRunId,workspaceTaskRef:task.id,status:'PENDING'},data:{status:'FAILED',finishedAt:new Date(),durationMs:0,error:'AI Workspace cancelled before start.'}});
    }
    if(task.scheduleId)await tx.schedule.updateMany({where:{id:task.scheduleId,workspaceTaskRef:task.id},data:{enabled:false}});
    const stopped=task.runId&&task.checkId?await tx.testRun.updateMany({where:{id:task.runId,workspaceTaskRef:task.id,testId:task.checkId,environmentId:task.session.environmentId,status:'PENDING'},
      data:{status:'FAILED',finishedAt:new Date(),durationMs:0,error:'AI Workspace cancelled before start.'}}):null;
    const states=Array.isArray(task.steps)?task.steps as Array<Record<string,unknown>>:[];
    return tx.aiWorkspaceTask.update({where:{id:task.id},data:{status:'CANCELLED',leaseToken:null,leaseUntil:null,
      steps:states.map(s=>s.status==='PENDING'?{...s,status:'SKIPPED'}:s.status==='RUNNING'?{...s,status:'SKIPPED',result:{cancelledFurtherActions:true,runMayFinish:!!task.runId&&!stopped?.count}}:s) as Prisma.InputJsonValue}});
   });
   abortWorkspaceModel(row.id);if(row.scheduleId&&row.status==='CANCELLED')schedulerService.unregister(row.scheduleId);return workspaceTaskView(row);
  }catch(e){return fail(reply,e);}
 });
}
