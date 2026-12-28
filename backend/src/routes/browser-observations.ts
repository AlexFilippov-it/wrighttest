import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {Prisma} from '@prisma/client';
import {isCurrentScope,lockedSecurityScope} from '../services/security-observations';
import {categories,securityRuleCatalog} from '../services/security-rules';
import {persistOfflineAnalysis} from '../services/security-analysis';
import prisma from '../prisma';
import {getAuthUser,getProjectAccessStatusCode,isApiTokenRequest,requireProjectRole} from '../utils/project-access';
import {isVerifiedHumanSession} from '../utils/human-session';
import {readBrowserObservations,type BrowserApiObservation} from '../services/browser-api-observations';
import {createApiImportPreviewFromOperations} from '../services/api-import';
import {observationOperations} from '../services/browser-api-observation-import';

const selection=z.strictObject({observationIds:z.array(z.string().regex(/^obs-[1-9][0-9]{0,2}$/)).min(1).max(20).refine(ids=>new Set(ids).size===ids.length)});
const analysisSelection=selection.extend({categories:z.array(z.enum(categories)).min(1).max(categories.length).refine(values=>new Set(values).size===values.length)});
type Namespace={projectId:string;environmentId:string};
const endpointKey=(item:{origin:string;method:string;path:string})=>JSON.stringify([item.origin,item.method,item.path]);
async function linkedSecurityRows(db:Pick<Prisma.TransactionClient,'securityObservation'>,ns:Namespace,runId:string,checkId:string,items:BrowserApiObservation[]){
 if(!items.length)return [];
 // Exact safe endpoint identity + same Run and Check only. An authored template
 // that does not match our stricter normalized projection is not guessed.
 return db.securityObservation.findMany({where:{runId,checkId,endpoint:{...ns,OR:items.map(({origin,method,path})=>({origin,method,path}))}},include:{endpoint:{select:{id:true,origin:true,method:true,path:true}}}});
}


async function resolveRun(req:FastifyRequest,runId:string,write:boolean){
 if(isApiTokenRequest(req)||!isVerifiedHumanSession(req))throw Object.assign(new Error('Forbidden'),{statusCode:403});
 const userId=getAuthUser(req).userId;
 const run=await prisma.testRun.findUnique({where:{id:runId},select:{id:true,testId:true,runMode:true,status:true,environmentId:true,test:{select:{projectId:true}}}});
 if(!run||run.runMode!=='NORMAL')throw Object.assign(new Error('Run not found'),{statusCode:404});
 const access=await requireProjectRole(run.test.projectId,userId,write?['OWNER','EDITOR']:['OWNER','EDITOR','VIEWER']);
 return {run,userId,access};
}
function statusCode(error:unknown):number{
 if(error instanceof Prisma.PrismaClientKnownRequestError&&['P2002','P2034'].includes(error.code))return 409;
 const code=(error as {statusCode?:number}|null)?.statusCode??getProjectAccessStatusCode(error);
 return [400,403,404,409,422].includes(code)?code:500;
}
export async function browserObservationRoutes(app:FastifyInstance){
 app.get<{Params:{id:string}}>('/runs/:id/api-observations',async(req,reply)=>{
  reply.header('Cache-Control','private, no-store');
  try{
   const {run,access}=await resolveRun(req,req.params.id,false);
   const result=run.status==='RUNNING'||run.status==='PENDING'?{state:'UNAVAILABLE' as const,observations:[],expiresAt:null}:await readBrowserObservations(run.id);
   const ns=run.environmentId?{projectId:run.test.projectId,environmentId:run.environmentId}:null;
   const scope=ns?await prisma.securityConfiguration.findUnique({where:{projectId_environmentId:ns}}):null;
   const scopedItems=scope&&isCurrentScope(scope)?result.observations.filter(item=>scope.origins.includes(item.origin)):[];
   const linked=ns&&scopedItems.length?await linkedSecurityRows(prisma,ns,run.id,run.testId,scopedItems):[];
   const keys=new Set(linked.map(row=>endpointKey(row.endpoint)));
   const observations=result.observations.map(item=>({...item,securityLinked:keys.has(endpointKey(item))}));
   return {...result,state:run.status==='FAILED'&&result.state==='AVAILABLE'?'PARTIAL':result.state,observations,environmentId:run.environmentId,canCreate:access.member.role!=='VIEWER'&&!!run.environmentId&&observations.length>0,
    canAnalyze:access.member.role!=='VIEWER'&&observations.some(item=>item.securityLinked)};
  }catch(error){return reply.status(statusCode(error)).send({error:'Browser observations unavailable'});}
 });
 app.post<{Params:{id:string}}>('/runs/:id/api-observations/preview',async(req,reply)=>{
  reply.header('Cache-Control','private, no-store');
  const parsed=selection.safeParse(req.body);
  if(!parsed.success)return reply.status(400).send({error:'Select existing observation IDs'});
  try{
   const {run,userId}=await resolveRun(req,req.params.id,true);
   if(!run.environmentId||run.status==='RUNNING'||run.status==='PENDING')return reply.status(409).send({error:'Completed run with environment required'});
   const result=await readBrowserObservations(run.id);
   const selected=parsed.data.observationIds.map(id=>result.observations.find(row=>row.id===id));
   if(selected.some(row=>!row))return reply.status(409).send({error:'Observation unavailable or expired'});
   if(selected.some(row=>row?.originKind==='SECONDARY')){
    const scope=await prisma.securityConfiguration.findUnique({where:{projectId_environmentId:{projectId:run.test.projectId,environmentId:run.environmentId}}});
    if(!scope||!isCurrentScope(scope)||selected.some(row=>row?.originKind==='SECONDARY'&&!scope.origins.includes(row.origin)))return reply.status(403).send({error:'Secondary observation scope denied'});
   }

   return await createApiImportPreviewFromOperations({projectId:run.test.projectId,userId,environmentId:run.environmentId,format:'observation',operations:observationOperations(run.id,selected as BrowserApiObservation[])});
  }catch(error){return reply.status(statusCode(error)).send({error:'Observation preview unavailable'});}
 });
 app.post<{Params:{id:string}}>('/runs/:id/api-observations/analyze',async(req,reply)=>{
  reply.header('Cache-Control','private, no-store');
  const parsed=analysisSelection.safeParse(req.body);
  if(!parsed.success)return reply.status(400).send({error:'Select stored observations and rule categories'});
  try{
   const {run,userId}=await resolveRun(req,req.params.id,true);
   if(!run.environmentId||!['PASSED','FAILED'].includes(run.status))return reply.status(409).send({error:'Completed run with environment required'});
   const ns={projectId:run.test.projectId,environmentId:run.environmentId};
   return await prisma.$transaction(async tx=>{
    const access=await requireProjectRole(ns.projectId,userId,['OWNER','EDITOR'],tx);
    await tx.$queryRaw`SELECT "id" FROM "ProjectMember" WHERE "id" = ${access.member.id} FOR UPDATE`;
    await requireProjectRole(ns.projectId,userId,['OWNER','EDITOR'],tx);
    const current=await tx.testRun.findUnique({where:{id:run.id},select:{testId:true,environmentId:true,runMode:true,status:true,test:{select:{projectId:true}}}});
    if(!current||current.testId!==run.testId||current.environmentId!==ns.environmentId||current.test.projectId!==ns.projectId||current.runMode!=='NORMAL'||!['PASSED','FAILED'].includes(current.status))throw Object.assign(new Error('Observation source unavailable'),{statusCode:409});
    const result=await readBrowserObservations(run.id,tx);
    const chosen=parsed.data.observationIds.map(id=>result.observations.find(row=>row.id===id));
    if(chosen.some(row=>!row))throw Object.assign(new Error('Observation unavailable'),{statusCode:409});
    const items=chosen as BrowserApiObservation[];
    const scope=await lockedSecurityScope(tx,ns);
    if(!scope||!isCurrentScope(scope)||items.some(item=>!scope.origins.includes(item.origin)))throw Object.assign(new Error('Security scope denied'),{statusCode:403});
    const linked=await linkedSecurityRows(tx,ns,run.id,run.testId,items);
    const keys=new Set(linked.map(row=>endpointKey(row.endpoint)));
    if(items.some(item=>!keys.has(endpointKey(item))))throw Object.assign(new Error('No matching saved Security observation'),{statusCode:409});
    const ruleIds=securityRuleCatalog.filter(rule=>parsed.data.categories.includes(rule.category)).map(rule=>rule.id);
    // Security stores a latest observation per endpoint *within this Run*.
    // Repeated requests map to one endpoint analysis, never to another Run.
    const results=await persistOfflineAnalysis(tx,linked.map(({endpoint,...observation})=>({endpointId:endpoint.id,observation,ruleIds})),userId);
    const counts={PASS:0,FAIL:0,NOT_TESTED:0,'N/A':0};
    for(const result of results)if(Object.hasOwn(counts,result.status))counts[result.status as keyof typeof counts]++;
    return {runId:run.id,environmentId:ns.environmentId,endpoints:linked.length,counts};
   },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
  }catch(error){return reply.status(statusCode(error)).send({error:'Passive Security analysis unavailable'});}
 });

}
