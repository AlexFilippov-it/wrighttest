import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import type {Prisma} from '@prisma/client';
import prisma from '../prisma';
import {requireProjectRole,getAuthUser,isApiTokenRequest,getProjectAccessStatusCode} from '../utils/project-access';
import {isVerifiedHumanSession} from '../utils/human-session';
import {failureStates,failureCategories,failureSources} from '../services/failure-intelligence-policy';
import {groupSummary,failureGroupDetail,transitionFailureGroup,failureIntelligenceForRun} from '../services/failure-intelligence';
const id=z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const querySchema=z.strictObject({state:z.enum(failureStates).optional(),environmentId:id.optional(),checkId:id.optional(),suiteId:id.optional(),source:z.enum(failureSources).optional(),category:z.enum(failureCategories).optional(),since:z.iso.datetime().optional(),sort:z.enum(['recent','occurrences']).default('recent'),limit:z.coerce.number().int().min(1).max(100).default(30),cursor:id.optional()});
const stateSchema=z.strictObject({state:z.enum(failureStates),reason:z.string().trim().min(1).max(500),expectedRevision:z.number().int().min(1)});
const base='/projects/:projectId/failure-intelligence';
function human(req:any){if(isApiTokenRequest(req)||!isVerifiedHumanSession(req))throw Object.assign(new Error('HUMAN_SESSION_REQUIRED'),{statusCode:403});return getAuthUser(req).userId;}
function fail(reply:any,e:unknown){const code=getProjectAccessStatusCode(e);return reply.code(code>=400&&code<500?code:500).send({error:code===409?'FAILURE_GROUP_CHANGED':code===400?'INVALID_INPUT':code===403?'FORBIDDEN':code===404?'NOT_FOUND':'FAILURE_INTELLIGENCE_UNAVAILABLE'});}
export async function failureIntelligenceRoutes(app:FastifyInstance){
 app.get<{Params:{projectId:string}}>(base+'/groups',async(req,reply)=>{try{
  const actor=human(req),{projectId}=req.params;await requireProjectRole(projectId,actor,['OWNER','EDITOR','VIEWER']);const parsed=querySchema.safeParse(req.query??{});if(!parsed.success)return reply.code(400).send({error:'INVALID_INPUT'});const q=parsed.data;
  const where:Prisma.FailureGroupWhereInput={projectId,...(q.state?{state:q.state}:{}),...(q.environmentId?{environmentId:q.environmentId}:{}),...(q.checkId?{checkId:q.checkId}:{}),...(q.category?{category:q.category}:{}),...(q.since?{lastSeen:{gte:new Date(q.since)}}:{})};
  // Occurrence filters are scoped exact project; no cross-project group joins.
  let filterTruncated=false;
  if(q.source||q.suiteId){const matches=await prisma.failureOccurrence.groupBy({by:['groupId'],where:{projectId,...(q.source?{source:q.source}:{}),...(q.suiteId?{suiteId:q.suiteId}:{}),...(q.environmentId?{environmentId:q.environmentId}:{}),...(q.since?{occurredAt:{gte:new Date(q.since)}}:{})},_max:{occurredAt:true},orderBy:{_max:{occurredAt:'desc'}},take:1001});filterTruncated=matches.length>1000;where.id={in:matches.slice(0,1000).map(x=>x.groupId)};}
  if(q.cursor&&!await prisma.failureGroup.findFirst({where:{AND:[where,{id:q.cursor}]},select:{id:true}}))return reply.code(400).send({error:'INVALID_CURSOR'});
  const orderBy:Prisma.FailureGroupOrderByWithRelationInput[]=q.sort==='occurrences'?[{count:'desc'},{id:'desc'}]:[{lastSeen:'desc'},{id:'desc'}];
  const [rows,unknown]=await Promise.all([prisma.failureGroup.findMany({where,orderBy,take:q.limit+1,...(q.cursor?{cursor:{id:q.cursor},skip:1}:{})}),prisma.$queryRaw<Array<{count:bigint}>>`SELECT COUNT(*)::bigint AS count FROM "TestRun" r JOIN "Test" t ON r."testId"=t.id LEFT JOIN "FailureRunFact" f ON f."runId"=r.id WHERE t."projectId"=${projectId} AND r.status='FAILED' AND r."runMode"='NORMAL' AND f."runId" IS NULL AND (${q.environmentId??null}::text IS NULL OR r."environmentId"=${q.environmentId??null}) AND (${q.checkId??null}::text IS NULL OR r."testId"=${q.checkId??null})`]);
  reply.header('Cache-Control','private, no-store');return {groups:await Promise.all(rows.slice(0,q.limit).map(g=>groupSummary(g))),nextCursor:rows.length>q.limit?rows[q.limit-1].id:null,unknownHistoricalRuns:Number(unknown[0]?.count??0),filterTruncated};
 }catch(e){return fail(reply,e);}});
 app.get<{Params:{projectId:string;groupId:string}}>(base+'/groups/:groupId',async(req,reply)=>{try{reply.header('Cache-Control','private, no-store');return await failureGroupDetail(req.params.projectId,req.params.groupId,human(req));}catch(e){return fail(reply,e);}});
 app.patch<{Params:{projectId:string;groupId:string}}>(base+'/groups/:groupId/state',async(req,reply)=>{try{const input=stateSchema.safeParse(req.body);if(!input.success)return reply.code(400).send({error:'INVALID_INPUT'});return await transitionFailureGroup(req.params.projectId,req.params.groupId,human(req),input.data);}catch(e){return fail(reply,e);}});
 app.get<{Params:{projectId:string;runId:string}}>(base+'/runs/:runId',async(req,reply)=>{try{const actor=human(req),{projectId,runId}=req.params;await requireProjectRole(projectId,actor,['OWNER','EDITOR','VIEWER']);const run=await prisma.testRun.findFirst({where:{id:runId,test:{projectId}},select:{environmentId:true}});if(!run)return reply.code(404).send({error:'NOT_FOUND'});reply.header('Cache-Control','private,no-store');return await failureIntelligenceForRun(projectId,run.environmentId,runId,actor);}catch(e){return fail(reply,e);}});
}
