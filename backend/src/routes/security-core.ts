import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { Prisma, type SecurityResult } from '@prisma/client';
import { z } from 'zod';
import prisma from '../prisma';
import { isVerifiedHumanSession } from '../utils/human-session';
import { getAuthUser, isApiTokenRequest, requireProjectRole, getProjectAccessStatusCode } from '../utils/project-access';
import { normalizeEndpoint, parseOpenApi, type SecurityEndpointKey, MAX_ENDPOINTS } from '../services/security-endpoints';
import { isCurrentScope, lockedSecurityScope, mergeSecurityEndpoint } from '../services/security-observations';
import { analysisSchema, securityRuleCatalog, categories } from '../services/security-rules';
import { decideFinding, decisionSchema, eligibleRecheck, findingEvents, findingStatuses, eventReasons } from '../services/security-findings';
import { tlsProtocols } from '../services/security-observation-schema';
import { persistOfflineAnalysis } from '../services/security-analysis';
import { sanitizeRunDiagnostic } from '../utils/run-output-privacy';

type Params = {projectId:string; environmentId:string};
const URL = '/projects/:projectId/security/environments/:environmentId';
const importSchema = z.strictObject({origin:z.string().max(512),spec:z.record(z.string(),z.unknown())});
class CoreError extends Error {constructor(public statusCode:number){super('Security catalog request rejected');}}
function actor(req:FastifyRequest,reply:FastifyReply) {
  reply.header('Cache-Control','private, no-store');
  if (isApiTokenRequest(req)||!isVerifiedHumanSession(req)) {reply.status(403).send({error:'Security catalog requires an authenticated human session.'});return;}
  return getAuthUser(req);
}
async function scoped<T>(req:FastifyRequest<{Params:Params}>, userId:string, mutate:boolean,
  action:(tx:Prisma.TransactionClient,ns:Params)=>Promise<T>, ownerOnly=false):Promise<T> {
  const ns = {projectId:req.params.projectId,environmentId:req.params.environmentId};
  return prisma.$transaction(async tx=>{
    const access = await requireProjectRole(ns.projectId,userId,ownerOnly?['OWNER']:mutate?['OWNER','EDITOR']:['OWNER','EDITOR','VIEWER'],tx);
    if(mutate) await tx.$queryRaw`SELECT "id" FROM "ProjectMember" WHERE "id" = ${access.member.id} FOR UPDATE`;
    if(!await tx.environment.findUnique({where:{projectId_id:{projectId:ns.projectId,id:ns.environmentId}},select:{id:true}})) throw new CoreError(404);
    return action(tx,ns);
  },{isolationLevel:mutate?Prisma.TransactionIsolationLevel.Serializable:Prisma.TransactionIsolationLevel.RepeatableRead});
}
function respondError(reply:FastifyReply,error:unknown) {
  const code=getProjectAccessStatusCode(error);
  if([400,403,404,409].includes(code))return reply.status(code).send({error:code===400?'Invalid security catalog request.':code===403?'Security scope or permission denied.':code===404?'Not found.':'Configuration changed; reload and retry.'});
  if(error instanceof Prisma.PrismaClientKnownRequestError && ['P2034','P2002'].includes(error.code))return reply.status(409).send({error:'Configuration changed; reload and retry.'});
  return reply.status(500).send({error:'Security catalog unavailable.'});
}
async function requireScope(tx:Prisma.TransactionClient,ns:Params,origins:string[]) {
  const scope=await lockedSecurityScope(tx,ns);
  if(!scope||!isCurrentScope(scope)||origins.some(origin=>!scope.origins.includes(origin)))throw new CoreError(403);
}
const evidenceSchema=z.strictObject({
  code:z.enum(['NO_OBSERVATION','NO_METADATA','HEADER_PRESENT','HEADER_ABSENT','NOT_HTML','NO_COOKIES','COOKIE_FLAG_PRESENT','COOKIE_FLAG_ABSENT',
    'HTTPS_OBSERVED','HTTP_OBSERVED','NOT_HTTPS','CSP_FRAME_POLICY_UNKNOWN','NO_CORS_HEADER','CORS_WILDCARD_CREDENTIALS','CORS_PUBLIC_WILDCARD',
    'CORS_ALLOWED_ORIGIN_CONTEXT_UNKNOWN','TLS_METADATA_UNAVAILABLE','COOKIE_SESSION_CONTEXT_UNAVAILABLE','EXPECTED_DENIAL_STATUS_PASSED','EXPECTED_DENIAL_STATUS_FAILED','SAMESITE_UNSPECIFIED','SAMESITE_EXPLICIT','AUTHORIZATION_CONTEXT_UNAVAILABLE','STATUS_ASSERTION_PASSED','STATUS_ASSERTION_FAILED','JSON_ASSERTIONS_PASSED','JSON_ASSERTIONS_FAILED',
    'TLS_CERT_VALID_AT_OBSERVATION','TLS_CERT_EXPIRED_AT_OBSERVATION','TLS_CERT_NOT_YET_VALID_AT_OBSERVATION',
    'TLS_TRUST_VERIFIED','TLS_TRUST_NOT_VERIFIED','TLS_PROTOCOL_MODERN','TLS_PROTOCOL_LEGACY',
    'SESSION_COOKIE_CONTEXT_OBSERVED','SESSION_COOKIE_FLAG_PRESENT','SESSION_COOKIE_FLAG_ABSENT',
    'SESSION_SAMESITE_UNSPECIFIED','SESSION_SAMESITE_EXPLICIT','SESSION_SAMESITE_NONE_WITHOUT_SECURE']),
  count:z.number().int().min(0).max(1000).optional(),total:z.number().int().min(0).max(1000).optional(),
  status:z.number().int().min(100).max(599).optional(),expectedStatus:z.number().int().min(100).max(599).optional(),
  validFrom:z.iso.datetime().max(40).optional(),validTo:z.iso.datetime().max(40).optional(),protocol:z.enum(tlsProtocols).optional(),
});
export function resultView(row:SecurityResult) {
  const evidence=evidenceSchema.safeParse(row.evidence);
  const knownRule=securityRuleCatalog.find(rule=>rule.id===row.ruleId&&rule.category===row.category);
  const status=['PASS','FAIL','NOT_TESTED','N/A'].includes(row.status)?row.status:'NOT_TESTED';
  if(!knownRule)return undefined;
  return {id:row.id,endpointId:row.endpointId,runId:row.runId,category:knownRule.category,ruleId:knownRule.id,
    status:evidence.success?status:'NOT_TESTED',evidence:evidence.success?evidence.data:{code:'NO_METADATA'},createdAt:row.createdAt.toISOString(),observedAt:row.observedAt?.toISOString()??null};
}
const findingInclude = Prisma.validator<Prisma.SecurityFindingInclude>()({
  endpoint:{select:{id:true,origin:true,method:true,path:true,checkIds:true}},
  lastResult:true,lastFailResult:true,latestPassResult:true,_count:{select:{events:true}},events:{orderBy:[{createdAt:'desc'},{id:'desc'}],take:50},
});
type FindingRow=Prisma.SecurityFindingGetPayload<{include:typeof findingInclude}>;
function endpointView(endpoint:{id:string;origin:string;method:string;path:string}) {
  return {id:endpoint.id,origin:endpoint.origin,method:endpoint.method,path:endpoint.path};
}
async function renderFindings(tx:Prisma.TransactionClient,ns:Params,rows:FindingRow[]) {
  const ids=[...new Set(rows.flatMap(row=>row.endpoint.checkIds))];
  const checks=ids.length?await tx.test.findMany({where:{projectId:ns.projectId,id:{in:ids}},select:{id:true,name:true}}):[];
  const names=new Map(checks.map(check=>[check.id,sanitizeRunDiagnostic(check.name) as string]));
  return rows.flatMap(row=>{
    const rule=securityRuleCatalog.find(rule=>rule.id===row.ruleId);
    if(!rule||!findingStatuses.some(status=>status===row.status)||!['LOW','MEDIUM'].includes(row.severity))return [];
    const matchingResult=(result:SecurityResult|null)=>result&&result.endpointId===row.endpointId&&result.ruleId===row.ruleId?resultView(result)??null:null;
    return [{
      id:row.id,endpoint:endpointView(row.endpoint),ruleId:row.ruleId,category:rule.category,severity:row.severity,status:row.status,
      firstDetectedAt:row.firstDetectedAt.toISOString(),lastDetectedAt:row.lastDetectedAt.toISOString(),occurrences:row.occurrences,
      lastResult:matchingResult(row.lastResult),lastFailResult:matchingResult(row.lastFailResult),
      latestSuccessfulRecheck:matchingResult(eligibleRecheck(row)),canResolve:row.status!=='RESOLVED'&&Boolean(eligibleRecheck(row)),
      checks:row.endpoint.checkIds.flatMap(id=>names.has(id)?[{id,name:names.get(id)}]:[]),
      historyTotal:row._count.events,history:row.events.filter(event=>findingEvents.some(type=>type===event.type)&&eventReasons.some(reason=>reason===event.reason)&&findingStatuses.some(status=>status===event.toStatus)).map(event=>({
        id:event.id,type:event.type,fromStatus:event.fromStatus,toStatus:event.toStatus,reason:event.reason,resultId:event.resultId,actorId:event.actorId,
        occurredAt:event.occurredAt.toISOString(),createdAt:event.createdAt.toISOString(),
      })),
    }];
  });
}

async function buildOverview(tx:Prisma.TransactionClient,ns:Params) {
  const ruleIds=securityRuleCatalog.map(rule=>rule.id);
  // PostgreSQL DISTINCT ON limits counting to the latest actual observation
  // per endpoint/rule, never the number of repeated historical analyses.
  // Unlinked historical rows remain visible but have lower precedence.
  const [counts]=await tx.$queryRaw<Array<{evaluated:bigint;checked:bigint;pass:bigint;fail:bigint;untested:bigint;na:bigint}>>`
    WITH latest AS (
      SELECT DISTINCT ON (r."endpointId",r."ruleId") r."endpointId",r.status
      FROM "SecurityResult" r JOIN "SecurityEndpoint" e ON e.id=r."endpointId"
      WHERE e."projectId"=${ns.projectId} AND e."environmentId"=${ns.environmentId}
        AND r."ruleId" IN (${Prisma.join(ruleIds)})
      ORDER BY r."endpointId",r."ruleId",r."observedAt" DESC NULLS LAST,r."createdAt" DESC,r.id DESC
    )
    SELECT COUNT(*) AS evaluated,COUNT(DISTINCT "endpointId") FILTER(WHERE status IN ('PASS','FAIL')) AS checked,
      COUNT(*) FILTER(WHERE status='PASS') AS pass,COUNT(*) FILTER(WHERE status='FAIL') AS fail,
      COUNT(*) FILTER(WHERE status='NOT_TESTED') AS untested,COUNT(*) FILTER(WHERE status='N/A') AS na
    FROM latest`;
  const endpointCount=await tx.securityEndpoint.count({where:ns});
  const findingGroups=await tx.securityFinding.groupBy({by:['status','severity'],where:{endpoint:ns,ruleId:{in:ruleIds}},_count:{_all:true}});
  const findingStatusCounts={DETECTED:0,CONFIRMED:0,RESOLVED:0,FALSE_POSITIVE:0,RISK_ACCEPTED:0};
  const openBySeverity={LOW:0,MEDIUM:0};
  for(const group of findingGroups) {
    if(!findingStatuses.some(status=>status===group.status))continue;
    findingStatusCounts[group.status as keyof typeof findingStatusCounts]+=group._count._all;
    if((group.status==='DETECTED'||group.status==='CONFIRMED')&&(group.severity==='LOW'||group.severity==='MEDIUM'))openBySeverity[group.severity]+=group._count._all;
  }
  const now=new Date(),start=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()-29));
  const history=await tx.$queryRaw<Array<{date:string;detected:bigint;resolved:bigint;reopened:bigint}>>`
    SELECT to_char(event."occurredAt",'YYYY-MM-DD') AS date,
      COUNT(*) FILTER(WHERE event.type='DETECTED') AS detected,
      COUNT(*) FILTER(WHERE event.type='STATUS_CHANGED' AND event."toStatus"='RESOLVED') AS resolved,
      COUNT(*) FILTER(WHERE event.type='REOPENED') AS reopened
    FROM "SecurityFindingEvent" event JOIN "SecurityFinding" f ON f.id=event."findingId"
      JOIN "SecurityEndpoint" e ON e.id=f."endpointId"
    WHERE e."projectId"=${ns.projectId} AND e."environmentId"=${ns.environmentId}
      AND event."occurredAt">=${start} AND event."occurredAt"<=${now}
    GROUP BY to_char(event."occurredAt",'YYYY-MM-DD')`;
  const dates=new Map(history.map(row=>[row.date,row]));
  const trend=Array.from({length:30},(_,i)=>{
    const date=new Date(start.getTime()+i*86400000).toISOString().slice(0,10),row=dates.get(date);
    return {date,detected:Number(row?.detected??0),resolved:Number(row?.resolved??0),reopened:Number(row?.reopened??0)};
  });
  const recentRows=await tx.securityResult.findMany({where:{endpoint:ns},include:{endpoint:{select:{id:true,origin:true,method:true,path:true}}},
    orderBy:[{createdAt:'desc'},{id:'desc'}],take:30});
  const recentResults=recentRows.flatMap(row=>{const result=resultView(row);return result?[{...result,endpoint:endpointView(row.endpoint)}]:[];});
  const results={PASS:Number(counts.pass),FAIL:Number(counts.fail),NOT_TESTED:Number(counts.untested),'N/A':Number(counts.na)};
  const total=endpointCount*ruleIds.length,evaluated=Number(counts.evaluated),checkedEndpoints=Number(counts.checked);
  return {endpointCount,checkedEndpoints,uncheckedEndpoints:endpointCount-checkedEndpoints,results,
    notEvaluatedPairs:total-evaluated,ruleCoverage:{evaluated,total,applicableTested:results.PASS+results.FAIL,notApplicable:results['N/A']},
    openBySeverity,findingStatuses:findingStatusCounts,recentResults,trend};
}
export async function securityCoreRoutes(app:FastifyInstance) {
  app.get<{Params:Params}>(URL+'/endpoints',async(req,reply)=>{
    const user=actor(req,reply); if(!user)return;
    try{return await scoped(req,user.userId,false,async(tx,ns)=>{
      const rows=await tx.securityEndpoint.findMany({where:ns,orderBy:{createdAt:'desc'},take:MAX_ENDPOINTS,include:{_count:{select:{results:true}}}});
      const ids=[...new Set(rows.flatMap(row=>row.checkIds))];
      const checks:Array<{id:string;name:string}>=[];
      for(let offset=0;offset<ids.length;offset+=1000)checks.push(...await tx.test.findMany({where:{id:{in:ids.slice(offset,offset+1000)},projectId:ns.projectId},select:{id:true,name:true}}));
      const names=new Map(checks.map(check=>[check.id,sanitizeRunDiagnostic(check.name) as string]));
      return rows.map(row=>({id:row.id,origin:row.origin,method:row.method,path:row.path,
        sources:row.sources.filter(source=>['manual','openapi','traffic'].includes(source)),
        lastObservedAt:row.lastObservedAt?.toISOString()??null,
        checks:row.checkIds.flatMap(id=>names.has(id)?[{id,name:names.get(id)}]:[]),hasResults:row._count.results>0}));
    });}catch(error){return respondError(reply,error);}
  });
  app.post<{Params:Params}>(URL+'/endpoints',{bodyLimit:8192},async(req,reply)=>{
    const user=actor(req,reply); if(!user)return;
    try{return await scoped(req,user.userId,true,async(tx,ns)=>{
      let key:SecurityEndpointKey;try{key=normalizeEndpoint(req.body);}catch{throw new CoreError(400);}
      await requireScope(tx,ns,[key.origin]);
      if(await tx.securityEndpoint.count({where:ns})>=MAX_ENDPOINTS &&
        !await tx.securityEndpoint.findUnique({where:{projectId_environmentId_origin_method_path:{...ns,...key}}}))throw new CoreError(409);
      const row=await mergeSecurityEndpoint(tx,ns,key,'manual');
      const checks=await tx.test.findMany({where:{id:{in:row.checkIds},projectId:ns.projectId},select:{id:true,name:true}});
      const hasResults=Boolean(await tx.securityResult.findFirst({where:{endpointId:row.id},select:{id:true}}));
      return {id:row.id,origin:row.origin,method:row.method,path:row.path,sources:row.sources,lastObservedAt:row.lastObservedAt?.toISOString()??null,
        checks:checks.map(check=>({id:check.id,name:sanitizeRunDiagnostic(check.name) as string})),hasResults};
    });}catch(error){return respondError(reply,error);}
  });
  app.post<{Params:Params}>(URL+'/import',{bodyLimit:524288},async(req,reply)=>{
    const user=actor(req,reply); if(!user)return;
    try{return await scoped(req,user.userId,true,async(tx,ns)=>{
      let keys:SecurityEndpointKey[];try{const data=importSchema.parse(req.body);keys=parseOpenApi(data.origin,data.spec);}catch{throw new CoreError(400);}
      await requireScope(tx,ns,keys.map(key=>key.origin));
      const current=await tx.securityEndpoint.findMany({where:ns,select:{origin:true,method:true,path:true}});
      const existing=new Set(current.map(row=>JSON.stringify([row.origin,row.method,row.path])));
      if(existing.size+keys.filter(key=>!existing.has(JSON.stringify([key.origin,key.method,key.path]))).length>MAX_ENDPOINTS)throw new CoreError(409);
      for(const key of keys)await mergeSecurityEndpoint(tx,ns,key,'openapi');
      return {imported:keys.length,total:keys.length};
    });}catch(error){return respondError(reply,error);}
  });
  app.get<{Params:Params}>(URL+'/rules',async(req,reply)=>{
    const user=actor(req,reply); if(!user)return;
    try{return await scoped(req,user.userId,false,async()=>securityRuleCatalog);}catch(error){return respondError(reply,error);}
  });
  app.post<{Params:Params}>(URL+'/analyze',{bodyLimit:8192},async(req,reply)=>{
    const user=actor(req,reply);if(!user)return;
    try{return await scoped(req,user.userId,true,async(tx,ns)=>{
      const input=analysisSchema.safeParse(req.body);if(!input.success)throw new CoreError(400);
      const endpoints=await tx.securityEndpoint.findMany({where:{...ns,id:{in:input.data.endpointIds}},include:{observations:{orderBy:{observedAt:'desc'},take:1}}});
      if(endpoints.length!==input.data.endpointIds.length)throw new CoreError(404);
      await requireScope(tx,ns,endpoints.map(endpoint=>endpoint.origin));
      const ruleIds=securityRuleCatalog.filter(rule=>input.data.categories.includes(rule.category)).map(rule=>rule.id);
      const results=await persistOfflineAnalysis(tx,endpoints.map(endpoint=>({
        endpointId:endpoint.id,observation:endpoint.observations[0],ruleIds,
      })),user.userId);
      return results.map(resultView).filter(Boolean);
    });}catch(error){return respondError(reply,error);}
  });
  app.get<{Params:Params;Querystring:{endpointId?:string}}>(URL+'/results',async(req,reply)=>{
    const user=actor(req,reply);if(!user)return;
    try{return await scoped(req,user.userId,false,async(tx,ns)=>{
      const input=z.strictObject({endpointId:z.string().min(1).max(128).optional()}).safeParse(req.query);
      if(!input.success)throw new CoreError(400);
      if(input.data.endpointId&&!await tx.securityEndpoint.findFirst({where:{...ns,id:input.data.endpointId},select:{id:true}}))throw new CoreError(404);
      const rows=await tx.securityResult.findMany({where:{endpoint:{...ns,...(input.data.endpointId?{id:input.data.endpointId}:{})}},orderBy:{createdAt:'desc'},take:200});
      return rows.map(resultView).filter(Boolean);
    });}catch(error){return respondError(reply,error);}
  });
  app.get<{Params:Params}>(URL+'/overview',async(req,reply)=>{
    const user=actor(req,reply);if(!user)return;
    try{return await scoped(req,user.userId,false,buildOverview);}catch(error){return respondError(reply,error);}
  });
  app.get<{Params:Params}>(URL+'/findings',async(req,reply)=>{
    const user=actor(req,reply);if(!user)return;
    try{return await scoped(req,user.userId,false,async(tx,ns)=>{
      const parsed=z.strictObject({status:z.enum(findingStatuses).optional(),severity:z.enum(['LOW','MEDIUM']).optional(),
        category:z.enum(categories).optional(),q:z.string().trim().max(160).optional(),ruleId:z.string().max(80).optional(),offset:z.coerce.number().int().min(0).max(30000).default(0),
        limit:z.coerce.number().int().min(1).max(100).default(100)}).safeParse(req.query);
      if(!parsed.success)throw new CoreError(400);
      const filter=parsed.data;
      const where:Prisma.SecurityFindingWhereInput={endpoint:ns,
        ruleId:{in:securityRuleCatalog.filter(rule=>(!filter.category||rule.category===filter.category)&&(!filter.ruleId||rule.id===filter.ruleId)).map(rule=>rule.id)},
        ...(filter.q?{AND:filter.q.split(/\s+/).slice(0,8).map(term=>({OR:[{endpoint:{path:{contains:term,mode:'insensitive'}}},{endpoint:{origin:{contains:term,mode:'insensitive'}}},{endpoint:{method:term.toUpperCase()}},{ruleId:{contains:term,mode:'insensitive'}}]}))}:{}),
        ...(filter.status?{status:filter.status}:{}),...(filter.severity?{severity:filter.severity}:{})};
      const [rows,total]=await Promise.all([
        tx.securityFinding.findMany({where,orderBy:[{lastDetectedAt:'desc'},{id:'desc'}],skip:filter.offset,take:filter.limit,include:findingInclude}),
        tx.securityFinding.count({where}),
      ]);
      return {items:await renderFindings(tx,ns,rows),total};
    });}catch(error){return respondError(reply,error);}
  });
  app.patch<{Params:Params&{findingId:string}}>(URL+'/findings/:findingId',{bodyLimit:4096},async(req,reply)=>{
    const user=actor(req,reply);if(!user)return;
    try{return await scoped(req,user.userId,true,async(tx,ns)=>{
      const input=decisionSchema.safeParse(req.body);
      if(!input.success||!z.string().min(1).max(128).safeParse(req.params.findingId).success)throw new CoreError(400);
      const id=await decideFinding(tx,ns,req.params.findingId,input.data,user.userId);
      if(!id)throw new CoreError(404);
      const row=await tx.securityFinding.findFirstOrThrow({where:{id,endpoint:ns},include:findingInclude});
      return (await renderFindings(tx,ns,[row]))[0];
    },true);}catch(error){return respondError(reply,error);}
  });
}
