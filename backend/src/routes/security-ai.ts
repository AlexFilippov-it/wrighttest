import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { Prisma, type SecurityResult, type AiProvider, type SecurityAiAnalysis } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import prisma from '../prisma';
import { getAuthUser,getProjectAccessStatusCode,isApiTokenRequest,requireProjectRole } from '../utils/project-access';
import { isVerifiedHumanSession } from '../utils/human-session';
import { SECURITY_AI_BASE,verifiedSecurityReadScope } from '../services/security-token-auth';
import { isCurrentScope,lockedSecurityScope } from '../services/security-observations';
import { normalizeObservedEndpoint } from '../services/security-endpoints';
import { securityRuleCatalog } from '../services/security-rules';
import { findingStatuses, eligibleRecheck } from '../services/security-findings';
import { persistOfflineAnalysis } from '../services/security-analysis';
import { ProviderError, providerDestination, completeWithProvider, safeProviderErrorDetails } from '../services/ai-provider';
import { validateSecurityAiAdvice, storedSecurityAiOutputSchema, SecurityAiOutputError, securityAiAdviceResponseSchema, securityAiAdvicePrompt } from '../services/security-ai-output';
import { resultView } from './security-core';
import { aiPairKey, buildAiCandidates, type AiEvidenceStatus } from '../services/security-ai-candidates';

type Params={projectId:string;environmentId:string};
const ruleIds=securityRuleCatalog.map(rule=>rule.id);
const identifier=z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const ruleId=identifier.refine(value=>ruleIds.includes(value));
const unique=<T>(values:T[])=>new Set(values).size===values.length;
export const aiApplySchema=z.strictObject({analysisId:identifier.optional(),selections:z.array(z.strictObject({
  endpointId:identifier,ruleIds:z.array(ruleId).min(1).max(ruleIds.length).refine(unique),
})).min(1).max(20).refine(values=>unique(values.map(v=>v.endpointId)))});
const listQuery=z.strictObject({offset:z.coerce.number().int().min(0).max(2000).default(0),limit:z.coerce.number().int().min(1).max(50).default(25)});
const detailsQuery=z.strictObject({endpointIds:z.string().max(2600).transform(value=>value.split(',')).pipe(z.array(identifier).min(1).max(20).refine(unique)),
  ruleIds:z.string().max(2000).transform(value=>value.split(',')).pipe(z.array(ruleId).min(1).max(ruleIds.length).refine(unique)).optional()});
const tokenInput=z.strictObject({name:z.string().trim().min(1).max(80),expiresInDays:z.number().int().min(1).max(30)});
const tokenSelect={id:true,name:true,tokenPrefix:true,createdAt:true,lastUsedAt:true,expiresAt:true,revokedAt:true} as const;
const limitations=['PASSIVE_STORED_EVIDENCE_ONLY','NO_ACTIVE_REQUESTS','NO_VULNERABILITY_OR_COVERAGE_GUARANTEE',
  'PATH_SEGMENTS_GENERALIZED','UNKNOWN_EVIDENCE_NOT_TESTED','OWNER_REVIEW_FOR_PLAN_CHANGES','HISTORY_SAMPLE_MAX_10_PER_ENDPOINT'] as const;
class AiError extends Error{constructor(public statusCode:number,public readonly safeCode?:'NO_RECOMMENDATIONS'|'PLAN_STALE'){super('Security AI request denied');}}
function failure(reply:FastifyReply,error:unknown) {
  const code=getProjectAccessStatusCode(error);
  if([400,403,404,409].includes(code))return reply.status(code).send({error:code===400?'Invalid security AI request.':code===403?'Security AI access or scope denied.':code===404?'Not found.':'Configuration changed; reload and retry.',...(error instanceof AiError&&error.safeCode?{code:error.safeCode}:{})});
  if(error instanceof Prisma.PrismaClientKnownRequestError&&['P2034','P2002'].includes(error.code))return reply.status(409).send({error:'Configuration changed; reload and retry.'});
  return reply.status(500).send({error:'Security AI context unavailable.'});
}
function namespace(req:FastifyRequest<{Params:Params}>):Params {return {projectId:req.params.projectId,environmentId:req.params.environmentId};}
function access(req:FastifyRequest<{Params:Params}>,reply:FastifyReply,readOnly:boolean) {
  reply.header('Cache-Control','private, no-store');
  const ns=namespace(req);
  if(isVerifiedHumanSession(req)&&!isApiTokenRequest(req))return {userId:getAuthUser(req).userId};
  const verified=verifiedSecurityReadScope(req);
  if(readOnly&&verified&&isApiTokenRequest(req)&&verified.projectId===ns.projectId&&verified.environmentId===ns.environmentId)return {userId:verified.userId,tokenId:verified.tokenId};
  reply.status(403).send({error:'Security read profile or verified human session required.'});
}
async function scoped<T>(req:FastifyRequest<{Params:Params}>,actor:{userId:string;tokenId?:string},mode:'read'|'apply'|'owner',
  action:(tx:Prisma.TransactionClient,ns:Params)=>Promise<T>) {
  const ns=namespace(req);
  return prisma.$transaction(async tx=>{
    const member=await requireProjectRole(ns.projectId,actor.userId,mode==='owner'?['OWNER']:mode==='apply'?['OWNER','EDITOR']:['OWNER','EDITOR','VIEWER'],tx);
    if(actor.tokenId) {
      if(mode!=='read'||!await tx.apiToken.findFirst({where:{id:actor.tokenId,userId:actor.userId,profile:'SECURITY_READ',
        securityProjectId:ns.projectId,securityEnvironmentId:ns.environmentId,revokedAt:null,expiresAt:{gt:new Date()}},select:{id:true}}))throw new AiError(403);
    }
    if(mode!=='read')await tx.$queryRaw`SELECT "id" FROM "ProjectMember" WHERE "id" = ${member.member.id} FOR UPDATE`;
    if(!await tx.environment.findUnique({where:{projectId_id:{projectId:ns.projectId,id:ns.environmentId}},select:{id:true}}))throw new AiError(404);
    return action(tx,ns);
  },{isolationLevel:mode==='read'?Prisma.TransactionIsolationLevel.RepeatableRead:Prisma.TransactionIsolationLevel.Serializable});
}
async function currentScope(tx:Prisma.TransactionClient,ns:Params) {
  const config=await tx.securityConfiguration.findUnique({where:{projectId_environmentId:ns},select:{enabled:true,collectTraffic:true,origins:true,expiresAt:true}});
  return {enabled:config?.enabled??false,collectTraffic:config?.collectTraffic??false,active:isCurrentScope(config),
    expiresAt:config?.expiresAt?.toISOString()??null,origins:config?.origins??[]};
}
function aiResult(row:SecurityResult) {
  const result=resultView(row);
  if(!result)return undefined;
  return {ruleId:result.ruleId,category:result.category,status:result.status,evidence:result.evidence,observedAt:result.observedAt};
}
type AiEndpoint={id:string;origin:string;method:string;path:string};
function safeEndpoint(row:AiEndpoint) {
  // Even explicitly authored static paths may contain confidential segments.
  // Never reuse the authored templates in context sent to an AI client.
  try {return {id:row.id,...normalizeObservedEndpoint({origin:row.origin,method:row.method,path:row.path},[])};}
  catch{return undefined;}
}
async function latestAiResults(tx:Prisma.TransactionClient,ids:string[],selectedRuleIds:string[]) {
  return tx.$queryRaw<SecurityResult[]>`SELECT DISTINCT ON ("endpointId","ruleId") *
    FROM "SecurityResult" WHERE "endpointId" IN (${Prisma.join(ids)}) AND "ruleId" IN (${Prisma.join(selectedRuleIds)})
    ORDER BY "endpointId","ruleId","observedAt" DESC NULLS LAST,"createdAt" DESC,id DESC`;
}
async function loadItems(tx:Prisma.TransactionClient,rows:AiEndpoint[],selectedRuleIds:string[],history:boolean) {
  if(!rows.length)return [];
  const ids=rows.map(row=>row.id);
  const recent=await latestAiResults(tx,ids,selectedRuleIds);
  const findings=await tx.securityFinding.findMany({where:{endpointId:{in:ids},ruleId:{in:selectedRuleIds}},orderBy:[{ruleId:'asc'},{id:'asc'}],include:{
    lastFailResult:true,lastResult:true,latestPassResult:true,_count:{select:{events:true}},
  }});
  const historyRows=history?await tx.$queryRaw<SecurityResult[]>`
    SELECT source.* FROM (
      SELECT r.*, row_number() OVER(PARTITION BY "endpointId" ORDER BY "createdAt" DESC,id DESC) AS position
      FROM "SecurityResult" r WHERE "endpointId" IN (${Prisma.join(ids)}) AND "ruleId" IN (${Prisma.join(selectedRuleIds)})
    ) source WHERE position<=10 ORDER BY "endpointId",position`:[];
  return rows.flatMap(row=>{
    const endpoint=safeEndpoint(row);if(!endpoint)return [];
    return [{
    ...endpoint,
    latestResults:recent.filter(result=>result.endpointId===row.id).flatMap(result=>{const safe=aiResult(result);return safe?[safe]:[];}),
    findings:findings.filter(finding=>finding.endpointId===row.id&&findingStatuses.some(status=>status===finding.status)&&['LOW','MEDIUM'].includes(finding.severity)).map(finding=>({
      id:finding.id,ruleId:finding.ruleId,status:finding.status,severity:finding.severity,firstDetectedAt:finding.firstDetectedAt.toISOString(),
      lastDetectedAt:finding.lastDetectedAt.toISOString(),occurrences:finding.occurrences,historyCount:finding._count.events,
      latestSuccessfulRecheckAt:eligibleRecheck(finding)?.observedAt?.toISOString()??null,
      latestEvidence:finding.lastFailResult&&finding.lastFailResult.endpointId===row.id&&finding.lastFailResult.ruleId===finding.ruleId
        ? aiResult(finding.lastFailResult)?.evidence??null:null,
    })),
    ...(history?{history:historyRows.filter(result=>result.endpointId===row.id).flatMap(result=>{const safe=aiResult(result);return safe?[safe]:[];})}:{}),
  }];});
}

export async function buildSecurityContext(tx:Prisma.TransactionClient,ns:Params,offset:number,limit:number,explicitIds?:readonly string[]) {
  const scope=await currentScope(tx,ns);
      const all=await tx.securityEndpoint.count({where:ns});
      const filter={...ns,origin:{in:scope.active?scope.origins:[]}};
      const total=await tx.securityEndpoint.count({where:filter});
      const rows=await tx.securityEndpoint.findMany({
        where:explicitIds?{...filter,id:{in:[...explicitIds]}}:filter,orderBy:{id:'asc'},
        ...(explicitIds?{}:{skip:offset,take:limit}),select:{id:true,origin:true,method:true,path:true},
      });
      const picked=explicitIds?explicitIds.flatMap(id=>rows.filter(row=>row.id===id)):rows;
      let evaluated=0,applicableTested=0;
      const results={PASS:0,FAIL:0,NOT_TESTED:0,'N/A':0};
      if(total&&scope.origins.length){
        const [counts]=await tx.$queryRaw<Array<{evaluated:bigint;tested:bigint;pass:bigint;fail:bigint;unknown:bigint;na:bigint}>>`
          WITH latest AS (SELECT DISTINCT ON (r."endpointId",r."ruleId") r.status FROM "SecurityResult" r
          JOIN "SecurityEndpoint" e ON e.id=r."endpointId"
          WHERE e."projectId"=${ns.projectId} AND e."environmentId"=${ns.environmentId}
            AND e.origin IN (${Prisma.join(scope.origins)}) AND r."ruleId" IN (${Prisma.join(ruleIds)})
          ORDER BY r."endpointId",r."ruleId",r."observedAt" DESC NULLS LAST,r."createdAt" DESC,r.id DESC)
          SELECT COUNT(*) AS evaluated,COUNT(*) FILTER(WHERE status IN ('PASS','FAIL')) AS tested,
            COUNT(*) FILTER(WHERE status='PASS') AS pass,COUNT(*) FILTER(WHERE status='FAIL') AS fail,
            COUNT(*) FILTER(WHERE status='NOT_TESTED') AS unknown,COUNT(*) FILTER(WHERE status='N/A') AS na FROM latest`;
        evaluated=Number(counts.evaluated);applicableTested=Number(counts.tested);
        results.PASS=Number(counts.pass);results.FAIL=Number(counts.fail);results.NOT_TESTED=Number(counts.unknown);results['N/A']=Number(counts.na);
      }
      const findingStatuses={DETECTED:0,CONFIRMED:0,RESOLVED:0,FALSE_POSITIVE:0,RISK_ACCEPTED:0};
      const groups=await tx.securityFinding.groupBy({by:['status'],where:{endpoint:filter,ruleId:{in:ruleIds}},_count:{_all:true}});
      for(const row of groups)if(Object.prototype.hasOwnProperty.call(findingStatuses,row.status))findingStatuses[row.status as keyof typeof findingStatuses]=row._count._all;
      return {...ns,scope,offset,limit,total,outOfScopeCount:all-total,items:await loadItems(tx,picked,ruleIds,false),
        rules:securityRuleCatalog,coverage:{evaluated,total:total*ruleIds.length,applicableTested},
        results,findingStatuses,openFindings:findingStatuses.DETECTED+findingStatuses.CONFIRMED,limitations};
}


async function loadAiCandidateState(tx:Prisma.TransactionClient,ns:Params,ids:string[]) {
  if(!ids.length)return {candidates:[],basis:[],snapshot:[]};
  const rows=await tx.securityEndpoint.findMany({where:{...ns,id:{in:ids}},select:{
    id:true,
    observations:{orderBy:[{observedAt:'desc'},{id:'desc'}],take:1,select:{id:true,metadata:true,observedAt:true}},
    findings:{where:{ruleId:{in:ruleIds}},select:{ruleId:true,status:true,lastDetectedAt:true}},
  }});
  const byId=new Map(rows.map(row=>[row.id,row]));
  const recent=await latestAiResults(tx,ids,ruleIds);
  const inputs=ids.flatMap(id=>{
    const row=byId.get(id);
    return row?[{
      endpointId:id,observation:row.observations[0],findings:row.findings.map(f=>({...f,lastDetectedAt:f.lastDetectedAt.toISOString()})),
      latestResults:recent.filter(result=>result.endpointId===id).flatMap(result=>{
        const safe=resultView(result);
        return safe?[{ruleId:safe.ruleId,status:safe.status as AiEvidenceStatus,
          observationId:result.observationId,observedAt:safe.observedAt,evidenceCode:safe.evidence.code}]:[];
      }),
    }]:[];
  });
  const result=buildAiCandidates(inputs,ruleIds);
  // Private version material does not go to the preview or provider. Within a
  // Check run the collector can update an observation in place; bind both ID
  // and receipt timestamp, even if its derived status happened not to change.
  return {...result,snapshot:inputs.map(input=>[input.endpointId,input.observation?.id??null,input.observation?.observedAt.toISOString()??null])};
}
type AiSelectionInput={offset:number;limit:number;endpointIds?:string[];language:'ru'|'en'};
async function buildBuiltInContext(tx:Prisma.TransactionClient,ns:Params,input:AiSelectionInput) {
  const scope=await currentScope(tx,ns);
  if(!scope.active)throw new AiError(403);
  if(input.endpointIds){
    const requested=await tx.securityEndpoint.findMany({where:{...ns,id:{in:input.endpointIds}},select:{origin:true}});
    if(requested.length!==input.endpointIds.length)throw new AiError(404);
    if(requested.some(row=>!scope.origins.includes(row.origin)))throw new AiError(403);
  }
  const selected=await buildSecurityContext(tx,ns,input.offset,input.limit,input.endpointIds);
  if(!selected.items.length)throw new AiError(403);
  if(input.endpointIds&&selected.items.length!==input.endpointIds.length)throw new AiError(404);
  const selectedIds=selected.items.map(item=>item.id);
  const {candidates,basis,snapshot}=await loadAiCandidateState(tx,ns,selectedIds);
  const scopeRevision=(await tx.securityConfiguration.findUnique({where:{projectId_environmentId:ns},select:{revision:true}}))?.revision;
  const results={PASS:0,FAIL:0,NOT_TESTED:0,'N/A':0};
  const findingStatuses={DETECTED:0,CONFIRMED:0,RESOLVED:0,FALSE_POSITIVE:0,RISK_ACCEPTED:0};
  for(const item of selected.items){
    for(const result of item.latestResults)results[result.status as keyof typeof results]++;
    for(const f of item.findings)findingStatuses[f.status as keyof typeof findingStatuses]++;
  }
  // Existing external MCP context stays unchanged; only the built-in request
  // contains language and a minimized, explicitly approved set of endpoints.
  const context={...selected,language:input.language,scope:{...selected.scope,origins:[...new Set(selected.items.map(item=>item.origin))]},
    candidates,results,findingStatuses,openFindings:findingStatuses.DETECTED+findingStatuses.CONFIRMED,
    coverage:{evaluated:results.PASS+results.FAIL+results.NOT_TESTED+results['N/A'],total:selected.items.length*ruleIds.length,applicableTested:results.PASS+results.FAIL},
  };
  return {context,basis,snapshot,scopeRevision};
}

const runningAnalyses=new Map<string,AbortController>();

const endpointSelection=z.array(identifier).min(1).max(20).refine(unique);
const language=z.enum(['ru','en']).default('en');
const previewQuery=z.strictObject({
  offset:z.coerce.number().int().min(0).max(2000).default(0),limit:z.coerce.number().int().min(1).max(20).default(20),
  endpointIds:z.string().max(2600).transform(value=>value.split(',')).pipe(endpointSelection).optional(),language,
});
export const startAnalysisSchema=z.strictObject({
  requestKey:identifier.optional(),
  providerId:identifier,revision:z.number().int().positive(),contextVersion:z.string().regex(/^[a-f0-9]{64}$/),
  offset:z.number().int().min(0).max(2000).default(0),limit:z.number().int().min(1).max(20).default(20),
  endpointIds:endpointSelection.optional(),language,confirmed:z.literal(true),
});
/** Legacy requests without a preview key are replay-safe by approved context;
 * current clients obtain a separate key per explicit new preview. */
export function securityAiRequestIdentity(input:z.infer<typeof startAnalysisSchema>){
  const requestKey=input.requestKey?'preview:'+input.requestKey:'context:'+input.contextVersion;
  const requestFingerprint=createHash('sha256').update(JSON.stringify({
    providerId:input.providerId,revision:input.revision,contextVersion:input.contextVersion,
    offset:input.offset,limit:input.limit,endpointIds:input.endpointIds??null,language:input.language,
  })).digest('hex');
  return {requestKey,requestFingerprint};
}
const modelOverrideSchema=z.strictObject({providerId:identifier.nullable()});
const contextVersion=(prepared:Awaited<ReturnType<typeof buildBuiltInContext>>,provider:Pick<AiProvider,'id'|'revision'>)=>
  createHash('sha256').update(JSON.stringify({provider:{id:provider.id,revision:provider.revision},
    context:prepared.context,snapshot:prepared.snapshot,scopeRevision:prepared.scopeRevision})).digest('hex');
async function resolveProvider(tx:Prisma.TransactionClient,projectId:string){
  const project=await tx.project.findUniqueOrThrow({where:{id:projectId},select:{securityAiProviderId:true,securityAiProvider:true}});
  if(project.securityAiProviderId)return {overrideId:project.securityAiProviderId,source:'PROJECT' as const,provider:project.securityAiProvider};
  const settings=await tx.instanceSettings.findUnique({where:{id:1},select:{defaultAiProvider:true}});
  return {overrideId:null,source:settings?.defaultAiProvider?'DEFAULT' as const:'NONE' as const,provider:settings?.defaultAiProvider??null};
}
function analysisView(row:SecurityAiAnalysis,actorId:string,isOwner:boolean){
  const expired=row.status==='RUNNING'&&row.deadlineAt.getTime()<=Date.now();
  const stored=storedSecurityAiOutputSchema.safeParse(row.result);
  const result=stored.success?(({observationBasis:_,...visible})=>visible)(stored.data):null;
  const providerError=!expired&&row.errorCode==='HTTP_ERROR'?safeProviderErrorDetails(new ProviderError('HTTP_ERROR',row.providerStatus??undefined,row.providerCode??undefined,row.providerParam??undefined)):{};
  return {...providerError,id:row.id,status:expired?'FAILED':row.status,providerName:row.providerName,model:row.model,destination:row.destination,contextOffset:row.contextOffset,endpointCount:row.endpointCount,createdAt:row.createdAt.toISOString(),finishedAt:row.finishedAt?.toISOString()??null,errorCode:expired?'TIMEOUT':row.errorCode,result:row.status==='SUCCEEDED'?result:null,canCancel:!expired&&row.status==='RUNNING'&&(isOwner||actorId===row.initiatedById)};
}
async function runAnalysis(row:SecurityAiAnalysis,provider:AiProvider,selection:AiSelectionInput,controller:AbortController){
  let result:Prisma.InputJsonValue|undefined;let code:string|undefined;let timedOut=false;let providerError:ReturnType<typeof safeProviderErrorDetails>={};
  const deadline=setTimeout(()=>{timedOut=true;controller.abort();},Math.max(1,row.deadlineAt.getTime()-Date.now()));
  try{
    // Recheck identity, role, chosen provider and approved metadata just before the only outgoing request.
    const prepared=await prisma.$transaction(async tx=>{
      const ns={projectId:row.projectId,environmentId:row.environmentId};
      await requireProjectRole(ns.projectId,row.initiatedById,['OWNER','EDITOR'],tx);
      if(!await tx.securityAiAnalysis.findFirst({where:{id:row.id,status:'RUNNING',deadlineAt:{gt:new Date()}},select:{id:true}}))throw new AiError(409);
      const current=await resolveProvider(tx,ns.projectId);
      if(!current.provider||current.provider.id!==provider.id||current.provider.revision!==provider.revision)throw new AiError(409);
      const fresh=await buildBuiltInContext(tx,ns,selection);
      if(!fresh.context.candidates.length||contextVersion(fresh,current.provider)!==row.contextVersion)throw new AiError(409);
      return fresh;
    },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
    const {context,basis}=prepared;
    const content=await completeWithProvider(provider,[
      {role:'system',content:securityAiAdvicePrompt(context.language)},{role:'user',content:JSON.stringify(context)},
    ],controller.signal,provider.maxTokens,securityAiAdviceResponseSchema(context.candidates));
    const validated=validateSecurityAiAdvice(content,context.candidates,context.items);
    const planned=new Set(validated.plan.items.flatMap(item=>item.ruleIds.map(id=>aiPairKey(item.endpointId,id))));
    // Store only validated advisory data and the private evidence basis; never
    // raw model output, request bodies, or unapproved endpoint/rule references.
    result={...validated,observationBasis:basis.filter(item=>planned.has(aiPairKey(item.endpointId,item.ruleId)))} as Prisma.InputJsonValue;
  }catch(error){code=timedOut?'TIMEOUT':controller.signal.aborted?'CANCELLED':error instanceof ProviderError||error instanceof SecurityAiOutputError?error.code:error instanceof AiError||[403,404].includes(getProjectAccessStatusCode(error))?'CONTEXT_CHANGED':'ANALYSIS_INTERNAL';if(code==='HTTP_ERROR')providerError=safeProviderErrorDetails(error);}
  try{await prisma.securityAiAnalysis.updateMany({where:{id:row.id,status:'RUNNING'},data:{status:code==='CANCELLED'?'CANCELLED':code?'FAILED':'SUCCEEDED',errorCode:code??null,...providerError,finishedAt:new Date(),...(result?{result}:{})}});}catch{/* uncommitted output is not disclosed; expired run is displayed as failed */}
  finally{clearTimeout(deadline);runningAnalyses.delete(row.id);}
}

export async function securityAiRoutes(app:FastifyInstance) {
  app.get<{Params:Params}>(SECURITY_AI_BASE+'/provider',async(req,reply)=>{
    const actor=access(req,reply,false);if(!actor)return;
    try{return await scoped(req,actor,'read',async(tx,ns)=>{const choice=await resolveProvider(tx,ns.projectId);const member=await requireProjectRole(ns.projectId,actor.userId,['OWNER','EDITOR','VIEWER'],tx);const providers=member.member.role==='OWNER'?await tx.aiProvider.findMany({orderBy:{name:'asc'},take:100}):[];return {overrideId:choice.overrideId,source:choice.source,effective:choice.provider?providerDestination(choice.provider):null,providers:providers.map(providerDestination)};});}catch(error){return failure(reply,error);}
  });
  app.put<{Params:Params}>(SECURITY_AI_BASE+'/provider',{bodyLimit:1024},async(req,reply)=>{
    const actor=access(req,reply,false);if(!actor)return;
    try{return await scoped(req,actor,'owner',async(tx,ns)=>{const parsed=modelOverrideSchema.safeParse(req.body);if(!parsed.success)throw new AiError(400);if(parsed.data.providerId&&!await tx.aiProvider.findUnique({where:{id:parsed.data.providerId},select:{id:true}}))throw new AiError(404);
      await tx.project.update({where:{id:ns.projectId},data:{securityAiProviderId:parsed.data.providerId}});const choice=await resolveProvider(tx,ns.projectId);return {overrideId:choice.overrideId,source:choice.source,effective:choice.provider?providerDestination(choice.provider):null};});}catch(error){return failure(reply,error);}
  });
  app.get<{Params:Params}>(SECURITY_AI_BASE+'/analysis-preview',async(req,reply)=>{
    const actor=access(req,reply,false);if(!actor)return;
    try{return await scoped(req,actor,'apply',async(tx,ns)=>{const q=previewQuery.safeParse(req.query);if(!q.success)throw new AiError(400);const choice=await resolveProvider(tx,ns.projectId);if(!choice.provider)throw new AiError(409);const prepared=await buildBuiltInContext(tx,ns,q.data);
      return {provider:providerDestination(choice.provider),context:prepared.context,contextVersion:contextVersion(prepared,choice.provider),
        language:q.data.language,endpointIds:prepared.context.items.map(item=>item.id),requestKey:randomBytes(16).toString('hex')};});}catch(error){return failure(reply,error);}
  });
  app.post<{Params:Params}>(SECURITY_AI_BASE+'/analyses',{bodyLimit:4096,config:{rateLimit:{max:5,timeWindow:'1 minute'}}},async(req,reply)=>{
    const actor=access(req,reply,false);if(!actor)return;
    try{
      const parsed=startAnalysisSchema.safeParse(req.body);if(!parsed.success)throw new AiError(400);
      const identity=securityAiRequestIdentity(parsed.data);
      const prepared=await scoped(req,actor,'apply',async(tx,ns)=>{
        await tx.$queryRaw`SELECT "id" FROM "Environment" WHERE "id"=${ns.environmentId} AND "projectId"=${ns.projectId} FOR UPDATE`;
        const replay=await tx.securityAiAnalysis.findFirst({where:{...ns,initiatedById:actor.userId,requestKey:identity.requestKey}});
        // A replay never contacts the current or old provider; a changed
        // payload reusing the same key is rejected even after completion.
        if(replay){
          if(replay.requestFingerprint!==identity.requestFingerprint)throw new AiError(409);
          return {row:replay,provider:null};
        }
        if(runningAnalyses.size>=4||await tx.securityAiAnalysis.count({where:{...ns,status:'RUNNING',deadlineAt:{gt:new Date()}}}))throw new AiError(409);
        const choice=await resolveProvider(tx,ns.projectId),provider=choice.provider;
        if(!provider||provider.id!==parsed.data.providerId||provider.revision!==parsed.data.revision)throw new AiError(409);
        const context=await buildBuiltInContext(tx,ns,parsed.data);
        if(contextVersion(context,provider)!==parsed.data.contextVersion)throw new AiError(409);
        if(!context.context.candidates.length)throw new AiError(409,'NO_RECOMMENDATIONS');
        const row=await tx.securityAiAnalysis.create({data:{...ns,...identity,initiatedById:actor.userId,providerId:provider.id,providerName:provider.name,model:provider.model,destination:provider.baseUrl,contextOffset:context.context.offset,endpointCount:context.context.items.length,contextVersion:parsed.data.contextVersion,deadlineAt:new Date(Date.now()+provider.timeoutMs+10000)}});
        return {row,provider};
      });
      if(!prepared.provider)return reply.status(202).send(analysisView(prepared.row,actor.userId,false));
      if(runningAnalyses.size>=4){await prisma.securityAiAnalysis.updateMany({where:{id:prepared.row.id,status:'RUNNING'},data:{status:'FAILED',errorCode:'BUSY',finishedAt:new Date()}});throw new AiError(409);}
      const controller=new AbortController();runningAnalyses.set(prepared.row.id,controller);
      void runAnalysis(prepared.row,prepared.provider,parsed.data,controller);
      return reply.status(202).send(analysisView(prepared.row,actor.userId,false));
    }catch(error){return failure(reply,error);}
  });
  app.get<{Params:Params}>(SECURITY_AI_BASE+'/analyses',async(req,reply)=>{
    const actor=access(req,reply,false);if(!actor)return;
    try{return await scoped(req,actor,'read',async(tx,ns)=>{const member=await requireProjectRole(ns.projectId,actor.userId,['OWNER','EDITOR','VIEWER'],tx);const rows=await tx.securityAiAnalysis.findMany({where:ns,orderBy:{createdAt:'desc'},take:50});return rows.map(row=>analysisView(row,actor.userId,member.member.role==='OWNER'));});}catch(error){return failure(reply,error);}
  });
  app.post<{Params:Params&{analysisId:string}}>(SECURITY_AI_BASE+'/analyses/:analysisId/cancel',{bodyLimit:1024},async(req,reply)=>{
    const actor=access(req,reply,false);if(!actor)return;
    try{const id=await scoped(req,actor,'apply',async(tx,ns)=>{if(!identifier.safeParse(req.params.analysisId).success)throw new AiError(400);const member=await requireProjectRole(ns.projectId,actor.userId,['OWNER','EDITOR'],tx);const row=await tx.securityAiAnalysis.findFirst({where:{...ns,id:req.params.analysisId}});if(!row)throw new AiError(404);if(row.initiatedById!==actor.userId&&member.member.role!=='OWNER')throw new AiError(403);const changed=await tx.securityAiAnalysis.updateMany({where:{...ns,id:row.id,status:'RUNNING'},data:{status:'CANCELLED',errorCode:'CANCELLED',finishedAt:new Date()}});if(!changed.count)throw new AiError(409);return row.id;});runningAnalyses.get(id)?.abort();return {status:'CANCELLED'};}catch(error){return failure(reply,error);}
  });
  app.get<{Params:Params}>(SECURITY_AI_BASE+'/context',async(req,reply)=>{
    const actor=access(req,reply,true);if(!actor)return;
    try{return await scoped(req,actor,'read',async(tx,ns)=>{
      const parsed=listQuery.safeParse(req.query);if(!parsed.success)throw new AiError(400);
      return buildSecurityContext(tx,ns,parsed.data.offset,parsed.data.limit);
    });}catch(error){return failure(reply,error);}
  });
  app.get<{Params:Params}>(SECURITY_AI_BASE+'/details',async(req,reply)=>{
    const actor=access(req,reply,true);if(!actor)return;
    try{return await scoped(req,actor,'read',async(tx,ns)=>{
      const parsed=detailsQuery.safeParse(req.query);if(!parsed.success)throw new AiError(400);
      const {endpointIds,ruleIds:selected=ruleIds}=parsed.data,scope=await currentScope(tx,ns);
      if(!scope.active)throw new AiError(403);
      const rows=await tx.securityEndpoint.findMany({where:{...ns,id:{in:endpointIds}},select:{id:true,origin:true,method:true,path:true}});
      if(rows.length!==endpointIds.length)throw new AiError(404);
      if(rows.some(row=>!scope.origins.includes(row.origin)))throw new AiError(403);
      return {...ns,scope,items:await loadItems(tx,rows,selected,true),rules:securityRuleCatalog.filter(rule=>selected.includes(rule.id)),limitations};
    });}catch(error){return failure(reply,error);}
  });
  app.post<{Params:Params}>(SECURITY_AI_BASE+'/apply',{bodyLimit:32768},async(req,reply)=>{
    const actor=access(req,reply,false);if(!actor)return;
    try{return await scoped(req,actor,'apply',async(tx,ns)=>{
      const parsed=aiApplySchema.safeParse(req.body);if(!parsed.success)throw new AiError(400);
      const ids=parsed.data.selections.map(selection=>selection.endpointId);
      const scope=await lockedSecurityScope(tx,ns);
      if(!scope||!isCurrentScope(scope))throw new AiError(403);
      const rows=await tx.securityEndpoint.findMany({where:{...ns,id:{in:ids}},include:{observations:{orderBy:[{observedAt:'desc'},{id:'desc'}],take:1}}});
      if(rows.length!==ids.length)throw new AiError(404);
      if(rows.some(row=>!scope.origins.includes(row.origin)))throw new AiError(403);

      if(parsed.data.analysisId){
        const analysis=await tx.securityAiAnalysis.findFirst({where:{...ns,id:parsed.data.analysisId,status:'SUCCEEDED'},select:{result:true}});
        if(!analysis)throw new AiError(404);
        const stored=storedSecurityAiOutputSchema.safeParse(analysis.result);
        if(!stored.success||!stored.data.advice||!stored.data.observationBasis)throw new AiError(409,'PLAN_STALE');
        const planned=new Set(stored.data.plan.items.flatMap(item=>item.ruleIds.map(id=>aiPairKey(item.endpointId,id))));
        const original=new Map(stored.data.observationBasis.map(item=>[aiPairKey(item.endpointId,item.ruleId),item]));
        const current=await loadAiCandidateState(tx,ns,ids);
        const eligible=new Map(current.basis.map(item=>[aiPairKey(item.endpointId,item.ruleId),item]));
        for(const item of parsed.data.selections)for(const rule of item.ruleIds){
          const key=aiPairKey(item.endpointId,rule),approved=original.get(key),fresh=eligible.get(key);
          if(!planned.has(key)||!approved||!fresh||fresh.observationId!==approved.observationId||fresh.observedAt!==approved.observedAt)
            throw new AiError(409,'PLAN_STALE');
        }
      }
      const results=await persistOfflineAnalysis(tx,rows.map(row=>({endpointId:row.id,observation:row.observations[0],
        ruleIds:parsed.data.selections.find(selection=>selection.endpointId===row.id)!.ruleIds})),actor.userId);
      return results.map(resultView).filter(Boolean);
    });}catch(error){return failure(reply,error);}
  });
  app.get<{Params:Params}>(SECURITY_AI_BASE+'/tokens',async(req,reply)=>{
    const actor=access(req,reply,false);if(!actor)return;
    try{return await scoped(req,actor,'owner',async(tx,ns)=>{
      const where={profile:'SECURITY_READ',securityProjectId:ns.projectId,securityEnvironmentId:ns.environmentId};
      const now=new Date();
      const [active,inactive]=await Promise.all([
        tx.apiToken.findMany({where:{...where,revokedAt:null,expiresAt:{gt:now}},select:tokenSelect,orderBy:{createdAt:'desc'},take:10}),
        tx.apiToken.findMany({where:{...where,OR:[{revokedAt:{not:null}},{expiresAt:{lte:now}}]},select:tokenSelect,orderBy:{createdAt:'desc'},take:90}),
      ]);
      return [...active,...inactive];
    });}catch(error){return failure(reply,error);}
  });
  app.post<{Params:Params}>(SECURITY_AI_BASE+'/tokens',{bodyLimit:4096,config:{rateLimit:{max:5,timeWindow:'1 minute'}}},async(req,reply)=>{
    const actor=access(req,reply,false);if(!actor)return;
    try{
      const data=await scoped(req,actor,'owner',async(tx,ns)=>{
        const parsed=tokenInput.safeParse(req.body);if(!parsed.success)throw new AiError(400);
        await tx.$queryRaw`SELECT "id" FROM "Environment" WHERE "projectId"=${ns.projectId} AND "id"=${ns.environmentId} FOR UPDATE`;
        const now=new Date(),where={profile:'SECURITY_READ',securityProjectId:ns.projectId,securityEnvironmentId:ns.environmentId};
        if(await tx.apiToken.count({where:{...where,revokedAt:null,expiresAt:{gt:now}}})>=10)throw new AiError(409);
        const token='wts_'+randomBytes(32).toString('base64url');
        const row=await tx.apiToken.create({data:{...where,userId:actor.userId,name:parsed.data.name,
          tokenHash:createHash('sha256').update(token).digest('hex'),tokenPrefix:token.slice(0,12),createdAt:now,
          expiresAt:new Date(now.getTime()+parsed.data.expiresInDays*86400000)},select:tokenSelect});
        return {...row,token};
      });
      return reply.status(201).send(data);
    }catch(error){return failure(reply,error);}
  });
  app.delete<{Params:Params&{tokenId:string}}>(SECURITY_AI_BASE+'/tokens/:tokenId',async(req,reply)=>{
    const actor=access(req,reply,false);if(!actor)return;
    try{
      await scoped(req,actor,'owner',async(tx,ns)=>{
        if(!identifier.safeParse(req.params.tokenId).success)throw new AiError(400);
        const updated=await tx.apiToken.updateMany({where:{id:req.params.tokenId,profile:'SECURITY_READ',
          securityProjectId:ns.projectId,securityEnvironmentId:ns.environmentId,revokedAt:null},data:{revokedAt:new Date()}});
        if(updated.count!==1)throw new AiError(404);
      });return reply.status(204).send();
    }catch(error){return failure(reply,error);}
  });
}
