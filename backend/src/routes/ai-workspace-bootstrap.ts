import {randomUUID} from 'node:crypto';
import type {FastifyInstance,FastifyReply,FastifyRequest} from 'fastify';
import {Prisma,type AiWorkspaceBootstrapIntent} from '@prisma/client';
import prisma from '../prisma';
import {getAuthUser,getProjectAccessStatusCode,isApiTokenRequest,isProtectedAdminEmail,requireProjectRole} from '../utils/project-access';
import {isVerifiedHumanSession} from '../utils/human-session';
import {buildBrowserApproval,applyBrowserApproval} from '../services/workspace-browser-onboarding';
import {bootstrapConfirmSchema,bootstrapIntentId,bootstrapPlanVersion,bootstrapPreviewSchema,sameBootstrapIntent,validBootstrapApproval} from '../services/ai-workspace-bootstrap-policy';

const base='/ai-workspace/bootstrap';
type Tx=Prisma.TransactionClient;
class BootstrapError extends Error{
  constructor(public readonly statusCode:number,public readonly code:string){super(code);}
}
function fail(reply:FastifyReply,error:unknown){
  if(error instanceof Error&&error.message==='BROWSER_ONBOARDING_CONFLICT')return reply.status(409).send({code:'BROWSER_ONBOARDING_CONFLICT'});
  if(error instanceof BootstrapError)return reply.status(error.statusCode).send({code:error.code});
  if(error instanceof Prisma.PrismaClientKnownRequestError&&['P2002','P2034'].includes(error.code))return reply.status(409).send({code:'CONTEXT_CHANGED'});
  const status=getProjectAccessStatusCode(error);
  if(status===403||status===404)return reply.status(status).send({code:status===403?'FORBIDDEN':'NOT_FOUND'});
  return reply.status(500).send({code:'WORKSPACE_UNAVAILABLE'});
}
function actor(req:FastifyRequest,reply:FastifyReply){
  reply.header('Cache-Control','private, no-store');
  if(!isVerifiedHumanSession(req)||isApiTokenRequest(req)){reply.status(403).send({code:'FORBIDDEN'});return;}
  return getAuthUser(req).userId;
}
function view(row:AiWorkspaceBootstrapIntent){
  return {id:row.id,kind:row.kind,projectId:row.projectId,projectName:row.projectName,environmentName:row.environmentName,baseUrl:row.baseUrl,
    browserApproval:row.browserApproval,status:row.status,planVersion:row.planVersion,expiresAt:row.expiresAt.toISOString(),createdAt:row.createdAt.toISOString(),
    result:row.status==='SUCCEEDED'?{projectId:row.resultProjectId,environmentId:row.resultEnvironmentId,sessionId:row.resultSessionId}:null};
}
async function authorize(tx:Tx,actorId:string,kind:string,projectId:string|null,write=true){
  const user=await tx.user.findUnique({where:{id:actorId},select:{id:true,email:true}});
  if(!user)throw new BootstrapError(403,'FORBIDDEN');
  if(kind==='PROJECT'||kind==='PROJECT_ONLY'||kind==='PROJECT_BROWSER'){
    if(!isProtectedAdminEmail(user.email))throw new BootstrapError(403,'FORBIDDEN');
    return {user,projectName:null};
  }
  if(!['ENVIRONMENT','BROWSER_ACCESS'].includes(kind)||!projectId)throw new BootstrapError(400,'INVALID_INPUT');
  const current=await requireProjectRole(projectId,actorId,kind==='BROWSER_ACCESS'?['OWNER']:write?['OWNER','EDITOR']:['OWNER','EDITOR','VIEWER'],tx);
  // Serialize against a concurrent membership change.
  if(write)await tx.$queryRaw`SELECT id FROM "ProjectMember" WHERE id=${current.member.id} FOR UPDATE`;
  return {user,projectName:current.project.name};
}
async function ownIntent(tx:Tx,id:string,actorId:string,lock=false){
  if(lock)await tx.$queryRaw`SELECT id FROM "AiWorkspaceBootstrapIntent" WHERE id=${id} AND "actorId"=${actorId} FOR UPDATE`;
  const row=await tx.aiWorkspaceBootstrapIntent.findFirst({where:{id,actorId}});
  if(!row)throw new BootstrapError(404,'NOT_FOUND');
  return row;
}
async function validateExistingResult(tx:Tx,row:AiWorkspaceBootstrapIntent,actorId:string){
  if(!row.resultProjectId)throw new BootstrapError(409,'PLAN_STALE');
  await requireProjectRole(row.resultProjectId,actorId,['OWNER','EDITOR','VIEWER'],tx);
  if(row.kind==='PROJECT_ONLY')return;
  if(!row.resultEnvironmentId||!row.resultSessionId)throw new BootstrapError(409,'PLAN_STALE');
  const session=await tx.aiWorkspaceSession.findFirst({where:{id:row.resultSessionId,projectId:row.resultProjectId,
    environmentId:row.resultEnvironmentId,ownerId:actorId},select:{id:true}});
  if(!session)throw new BootstrapError(409,'PLAN_STALE');
}
export async function aiWorkspaceBootstrapRoutes(app:FastifyInstance){
  app.post(base+'/preview',{bodyLimit:2048,config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async(req,reply)=>{
    const actorId=actor(req,reply);if(!actorId)return;
    const parsed=bootstrapPreviewSchema.safeParse(req.body);
    if(!parsed.success)return reply.status(400).send({code:'INVALID_INPUT'});
    const input=parsed.data;
    try{
      const row=await prisma.$transaction(async tx=>{
        // The request id, names and namespace are immutable. Retry same key safely.
        const projectId=input.kind==='ENVIRONMENT'||input.kind==='BROWSER_ACCESS'?input.projectId:null;
        const access=await authorize(tx,actorId,input.kind,projectId);
        await tx.$queryRaw`SELECT id FROM "User" WHERE id=${actorId} FOR UPDATE`;
        const prior=await tx.aiWorkspaceBootstrapIntent.findUnique({where:{actorId_requestKey:{actorId,requestKey:input.clientRequestId}}});
        if(prior){
          if(!sameBootstrapIntent(prior,input))throw new BootstrapError(409,'CONTEXT_CHANGED');
          if(prior.status==='SUCCEEDED')await validateExistingResult(tx,prior,actorId);
          else if(prior.expiresAt<=new Date())throw new BootstrapError(409,'PLAN_STALE');
          return prior;
        }
        const now=new Date();
        if(await tx.aiWorkspaceBootstrapIntent.count({where:{actorId,status:'AWAITING_CONFIRMATION',expiresAt:{gt:now}}})>=20)
          throw new BootstrapError(409,'LIMIT');
        const plan={id:randomUUID(),actorId,requestKey:input.clientRequestId,kind:input.kind,
          projectId,projectName:input.kind==='PROJECT'||input.kind==='PROJECT_ONLY'||input.kind==='PROJECT_BROWSER'?input.projectName:access.projectName!,
          environmentName:'environmentName'in input?input.environmentName:'',baseUrl:'baseUrl'in input?input.baseUrl??null:null,expiresAt:new Date(now.getTime()+10*60_000)};
        const browserApproval=input.kind==='PROJECT_BROWSER'||input.kind==='BROWSER_ACCESS'?await buildBrowserApproval(tx,projectId,input.baseUrl,input.dependencyOrigins,now):null;
        return tx.aiWorkspaceBootstrapIntent.create({data:{...plan,...(browserApproval?{browserApproval:browserApproval as Prisma.InputJsonValue}:{}),planVersion:bootstrapPlanVersion({...plan,browserApproval})}});
      },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
      return reply.send(view(row));
    }catch(error){return fail(reply,error);}
  });
  app.get<{Querystring:{projectId:string}}>(base+'/history',async(req,reply)=>{
    const actorId=actor(req,reply);if(!actorId)return;
    if(!bootstrapIntentId.safeParse(req.query.projectId).success)return reply.status(400).send({code:'INVALID_INPUT'});
    try{await requireProjectRole(req.query.projectId,actorId,['OWNER','EDITOR','VIEWER'],prisma);const rows=await prisma.aiWorkspaceBootstrapIntent.findMany({where:{actorId,resultProjectId:req.query.projectId,status:'SUCCEEDED'},orderBy:{createdAt:'asc'},take:30});return rows.map(view);}catch(error){return fail(reply,error);}
  });
  app.get<{Params:{id:string}}>(base+'/:id',async(req,reply)=>{
    const actorId=actor(req,reply);if(!actorId)return;
    if(!bootstrapIntentId.safeParse(req.params.id).success)return reply.status(400).send({code:'INVALID_INPUT'});
    try{
      const row=await prisma.$transaction(async tx=>{
        const current=await ownIntent(tx,req.params.id,actorId);
        await authorize(tx,actorId,current.kind,current.projectId,false);
        if(current.status==='SUCCEEDED')await validateExistingResult(tx,current,actorId);
        return current;
      },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
      return view(row);
    }catch(error){return fail(reply,error);}
  });
  app.post<{Params:{id:string}}>(base+'/:id/confirm',{bodyLimit:1024,config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async(req,reply)=>{
    const actorId=actor(req,reply);if(!actorId)return;
    const input=bootstrapConfirmSchema.safeParse(req.body);
    if(!input.success||!bootstrapIntentId.safeParse(req.params.id).success)return reply.status(400).send({code:'INVALID_INPUT'});
    try{
      const row=await prisma.$transaction(async tx=>{
        const plan=await ownIntent(tx,req.params.id,actorId,true);
        const access=await authorize(tx,actorId,plan.kind,plan.projectId);
        if(!validBootstrapApproval(plan,input.data.planVersion))throw new BootstrapError(409,'PLAN_STALE');
        if(plan.status==='SUCCEEDED'){
          await validateExistingResult(tx,plan,actorId);
          return plan;
        }
        let projectId=plan.projectId;
        if(plan.kind==='PROJECT'||plan.kind==='PROJECT_ONLY'||plan.kind==='PROJECT_BROWSER'){
          const project=await tx.project.create({data:{name:plan.projectName}});
          projectId=project.id;
          await tx.projectMember.create({data:{projectId,userId:actorId,email:access.user.email,role:'OWNER',status:'ACTIVE'}});
        }else if(!projectId||access.projectName!==plan.projectName){
          throw new BootstrapError(409,'CONTEXT_CHANGED');
        }
        if(!projectId)throw new BootstrapError(409,'PLAN_STALE');
        if(plan.kind==='PROJECT_BROWSER'||plan.kind==='BROWSER_ACCESS'){
          if(!plan.baseUrl||!plan.browserApproval)throw new BootstrapError(409,'PLAN_STALE');
          const result=await applyBrowserApproval(tx,projectId,actorId,plan.environmentName,plan.baseUrl,plan.browserApproval);
          return tx.aiWorkspaceBootstrapIntent.update({where:{id:plan.id},data:{status:'SUCCEEDED',resultProjectId:projectId,resultEnvironmentId:result.environmentId,resultSessionId:result.sessionId}});
        }
        if(plan.kind==='PROJECT_ONLY')return tx.aiWorkspaceBootstrapIntent.update({where:{id:plan.id},data:{status:'SUCCEEDED',resultProjectId:projectId}});
        const environment=await tx.environment.create({data:{name:plan.environmentName,projectId,variables:{},baseUrl:plan.baseUrl}});
        // Security is deliberately unconfigured (existing configuration API defaults off).
        const session=await tx.aiWorkspaceSession.create({data:{projectId,environmentId:environment.id,
          ownerId:actorId,title:'AI Workspace',providerId:null}});
        return tx.aiWorkspaceBootstrapIntent.update({where:{id:plan.id},data:{status:'SUCCEEDED',resultProjectId:projectId,
          resultEnvironmentId:environment.id,resultSessionId:session.id}});
      },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
      return view(row);
    }catch(error){return fail(reply,error);}
  });
}
