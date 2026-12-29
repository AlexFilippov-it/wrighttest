import {Prisma,type FailureGroup,type FailureRunFact} from '@prisma/client';
import prisma from '../prisma';
import {nativeDefinitionBinding} from './native-execution';
import {requireProjectRole} from '../utils/project-access';
import {actualRunVerdict,classifyFailure,failureDigest,fingerprintFailure,potentialFlake,type FailureState,type FailureSource,type FlakeAttempt} from './failure-intelligence-policy';
import {safeWorkspaceText} from './ai-workspace-policy';
import {sanitizeRunDiagnostic} from '../utils/run-output-privacy';
const json=(v:unknown)=>JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const object=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const list=(v:unknown):unknown[]=>Array.isArray(v)?v:[];
const unavailable=()=>Object.assign(new Error('Failure intelligence unavailable'),{statusCode:404});
const changed=()=>Object.assign(new Error('FAILURE_GROUP_CHANGED'),{statusCode:409});
const safeId=(v:unknown)=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v);
const safeName=(v:string|undefined)=>v&&safeWorkspaceText(v,100)&&sanitizeRunDiagnostic(v)===v&&!/@|(?:wt[msc]_|sk-)|\d{9,}/i.test(v)?v:undefined;
export type FailureRuntime={runtime:'ORDINARY'|'ISOLATED'|'LEGACY_LOOPBACK';browserVersion:string;viewport:{width:number;height:number}|null;dpr:number;savedAuthentication:boolean};
function source(r:{workspaceTaskRef?:string|null;executionInvocationId?:string|null;scheduleId?:string|null;executionSource?:string|null;suiteRun?:{executionInvocationId?:string|null;scheduleId?:string|null;suiteId?:string|null;workspaceTaskRef?:string|null;executionSource?:string|null}|null}):FailureSource{
 if(r.scheduleId||r.suiteRun?.scheduleId||r.executionSource==='SCHEDULE')return 'SCHEDULE';
 if(r.workspaceTaskRef||r.suiteRun?.workspaceTaskRef)return 'AI';
 if(r.executionInvocationId||r.suiteRun?.executionInvocationId||['CLI','CI'].includes(r.executionSource??''))return 'CI';
 return ['UI','API','UI_OR_API'].includes(r.executionSource??r.suiteRun?.executionSource??'')?'MANUAL':'UNKNOWN';
}
const include={test:{select:{id:true,projectId:true,updatedAt:true,device:true,testData:true}},suiteRun:{select:{id:true,suiteId:true,status:true,executionSource:true,executionInvocationId:true,scheduleId:true,workspaceTaskRef:true}},environment:{select:{id:true,projectId:true,updatedAt:true}}} as const;
function safeRuntime(r:FailureRuntime){return ['ORDINARY','ISOLATED','LEGACY_LOOPBACK'].includes(r.runtime)&&typeof r.browserVersion==='string'&&/^\d+(?:\.\d+){1,5}$/.test(r.browserVersion)&&Number.isFinite(r.dpr)&&r.dpr>0&&r.dpr<=8&&(!r.viewport||Number.isInteger(r.viewport.width)&&Number.isInteger(r.viewport.height)&&r.viewport.width>0&&r.viewport.height>0&&r.viewport.width<=10000&&r.viewport.height<=10000);}
// Do not hash dynamic or secret *values*. Existing immutable definitionBinding is
// checked only as proof against current materialized revisions, never exported or used as new key material.
export async function captureFailureIntelligence(runId:string,runtime:FailureRuntime){
 await prisma.$transaction(async tx=>{
  const run=await tx.testRun.findUnique({where:{id:runId},include});if(!run||run.runMode!=='NORMAL'||run.status!=='RUNNING')return;
  if(await tx.failureRunFact.findUnique({where:{runId}}))return;
  const projectId=run.test.projectId,environmentId=run.environmentId,checkId=run.testId;
  const base={runId,projectId,environmentId,checkId,suiteId:run.suiteRun?.suiteId??null,source:source(run),checkRevision:run.test.updatedAt.toISOString()};
  const steps=list(object(run.stepsSnapshot).steps).map(object);
  let key:string|null=null;let metadata:unknown=null;
  // Saved auth and suite handoff can rotate values without an independently
  // captured revision. Runtime-generated inputs likewise are not comparable.
  const dynamic=runtime.savedAuthentication||Boolean(run.runInputsSnapshot)||steps.some(s=>s.action==='generateData'||s.action==='captureValue'||s.saveResultAs||list(object(s.http).capture).length>0)||JSON.stringify(run.test.testData).includes('"kind":"generated"');
  if(environmentId&&run.environment?.projectId===projectId&&run.definitionBinding&&steps.length&&safeRuntime(runtime)&&!dynamic&&await nativeDefinitionBinding(tx,checkId,projectId,environmentId)===run.definitionBinding){
   const ns={projectId,environmentId};
   const [blocks,vars,connections,auth,bindings,scope,isolation,privateScope,baselines]=await Promise.all([
    tx.sharedBlock.findMany({where:{projectId},select:{id:true,version:true,updatedAt:true},orderBy:{id:'asc'}}),
    tx.projectVariable.findMany({where:{projectId},select:{id:true,updatedAt:true},orderBy:{id:'asc'}}),
    tx.databaseConnection.findMany({where:{projectId},select:{id:true,updatedAt:true},orderBy:{id:'asc'}}),
    tx.projectAuthState.findUnique({where:{projectId_environmentId:ns},select:{id:true,updatedAt:true}}),
    tx.environmentDatabaseBinding.findMany({where:ns,select:{connectionId:true,updatedAt:true},orderBy:{logicalName:'asc'}}),
    tx.securityConfiguration.findUnique({where:{projectId_environmentId:ns},select:{revision:true,enabled:true,expiresAt:true}}),
    tx.browserIsolationConfiguration.findUnique({where:{projectId_environmentId:ns},select:{revision:true,enabled:true,expiresAt:true}}),
    tx.privateExecutionConfiguration.findUnique({where:{projectId_environmentId:ns},select:{revision:true,enabled:true,expiresAt:true}}),
    tx.visualBaseline.findMany({where:{...ns,checkId},select:{id:true,stepInstanceId:true,activeVersionId:true,revision:true},orderBy:{id:'asc'}})
   ]);
   // Every referenced visual step must have an exact approved baseline.
   const visualSteps=steps.filter(s=>s.action==='compareScreenshot');
   const baselineComplete=visualSteps.every(s=>safeId(s.stepInstanceId)&&baselines.some(b=>b.stepInstanceId===s.stepInstanceId&&b.activeVersionId!==null));
   if(baselineComplete){
    metadata={version:1,projectId,environmentId,checkId,checkRevision:base.checkRevision,environmentRevision:run.environment.updatedAt,dataCaseIndex:run.dataCaseIndex??null,blocks,vars,connections,auth,bindings,scope,isolation,privateScope,baselines,runtime:{...runtime,device:run.test.device??null,backendPlatform:process.platform,backendArch:process.arch}};
    key=failureDigest(json(metadata));
   }
  }
  await tx.failureRunFact.create({data:{...base,comparisonKey:key,...(metadata?{comparisonMetadata:json(metadata)}:{})}});
 },{isolationLevel:'RepeatableRead'});
}
export async function recordFailureIntelligence(runId:string){
 await prisma.$transaction(async tx=>{
  // Lock exact Run to serialize replayed terminal events. Analysis cannot mutate the native record.
  await tx.$queryRaw`SELECT id FROM "TestRun" WHERE id=${runId} FOR UPDATE`;
  const run=await tx.testRun.findUnique({where:{id:runId},include});if(!run||run.runMode!=='NORMAL'||!run.finishedAt)return;
  const verdict=actualRunVerdict(run);if(!verdict)return;
  let fact=await tx.failureRunFact.findUnique({where:{runId}});if(fact&&fact.verdict!=='PENDING')return;
  const projectId=run.test.projectId,environmentId=run.environmentId,checkId=run.testId;
  if(fact&&(fact.projectId!==projectId||fact.environmentId!==environmentId||fact.checkId!==checkId))return;
  if(!fact)fact=await tx.failureRunFact.create({data:{runId,projectId,environmentId,checkId,suiteId:run.suiteRun?.suiteId??null,source:source(run),verdict:'PENDING'}});
  // A baseline switch during execution means the actual result is not comparable.
  const expectedBaselines=list(object(fact.comparisonMetadata).baselines).map(object);
  const results=list(run.stepResults).map(object);const changedVisual=results.some(s=>s.action==='compareScreenshot'&&object(s.visual).status!=='BASELINE_REQUIRED'&&!expectedBaselines.some(b=>b.activeVersionId===object(s.visual).baselineVersionId));
  // If a captured definition was changed while executing, keep the old facts but do not claim equivalence.
  let comparable=Boolean(fact.comparisonKey&&!changedVisual&&fact.checkRevision===run.test.updatedAt.toISOString()&&run.environment?.updatedAt.toISOString()===object(fact.comparisonMetadata).environmentRevision);
  if(comparable&&run.definitionBinding){try{comparable=await nativeDefinitionBinding(tx,checkId,projectId,environmentId)===run.definitionBinding;}catch{comparable=false;}}
  if(comparable&&environmentId){const ns={projectId,environmentId};const m=object(fact.comparisonMetadata);const [scope,isolation,privateScope]=await Promise.all([tx.securityConfiguration.findUnique({where:{projectId_environmentId:ns},select:{revision:true,enabled:true,expiresAt:true}}),tx.browserIsolationConfiguration.findUnique({where:{projectId_environmentId:ns},select:{revision:true,enabled:true,expiresAt:true}}),tx.privateExecutionConfiguration.findUnique({where:{projectId_environmentId:ns},select:{revision:true,enabled:true,expiresAt:true}})]);comparable=failureDigest(json([scope,isolation,privateScope]))===failureDigest([m.scope,m.isolation,m.privateScope]);}
  fact=await tx.failureRunFact.update({where:{runId},data:{verdict,finishedAt:run.finishedAt,...(!comparable?{comparisonKey:null}:{})}});
  if(verdict==='PASS'||verdict==='CANCELLED')return;
  const classification=classifyFailure(run.stepResults,verdict);
  const fingerprint=fingerprintFailure({projectId,environmentId,checkId,comparisonKey:fact.comparisonKey,runId,classification});
  // Serialize competing Runs that map to the same fingerprint. Advisory lock is transaction-scoped.
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${fingerprint}))::text`;
  await tx.$queryRaw`SELECT id FROM "FailureGroup" WHERE fingerprint=${fingerprint} FOR UPDATE`;
  let group=await tx.failureGroup.findUnique({where:{fingerprint}});
  if(!group){group=await tx.failureGroup.create({data:{projectId,environmentId,checkId,fingerprint,comparisonKey:fact.comparisonKey,checkRevision:fact.checkRevision,stepIndex:classification.stepIndex,code:classification.code,category:classification.category,confidence:classification.confidence,facts:json(classification.facts),firstSeen:run.finishedAt,lastSeen:run.finishedAt,lastRunId:runId,lastSource:fact.source,stateUpdatedAt:run.finishedAt}});await tx.failureGroupAudit.create({data:{groupId:group.id,projectId,state:'OPEN',reason:'First recorded failure',episode:1,at:run.finishedAt}});}
  else {
   const newer=run.finishedAt>group.lastSeen||run.finishedAt.getTime()===group.lastSeen.getTime()&&runId>group.lastRunId;
   const reopen=group.state==='RESOLVED'&&newer&&run.finishedAt>group.stateUpdatedAt;
   group=await tx.failureGroup.update({where:{id:group.id},data:{count:{increment:1},revision:{increment:1},...(run.finishedAt<group.firstSeen?{firstSeen:run.finishedAt}:{}),...(newer?{lastSeen:run.finishedAt,lastRunId:runId,lastSource:fact.source,facts:json(classification.facts)}:{}),...(reopen?{state:'OPEN',episode:{increment:1},stateUpdatedAt:run.finishedAt}:{})}});
   if(reopen)await tx.failureGroupAudit.create({data:{groupId:group.id,projectId,state:'OPEN',reason:'New comparable failure after resolution',episode:group.episode,at:run.finishedAt}});
  }
  await tx.failureOccurrence.create({data:{runId,groupId:group.id,projectId,environmentId,stepIndex:classification.stepIndex,occurredAt:run.finishedAt,source:fact.source,suiteId:fact.suiteId,code:classification.code,facts:json(classification.facts)}});
 });
}
function comparableWhere(f:Pick<FailureRunFact,'projectId'|'environmentId'|'checkId'|'comparisonKey'>){return {projectId:f.projectId,environmentId:f.environmentId,checkId:f.checkId,comparisonKey:f.comparisonKey};}
export async function lastComparablePass(f:Pick<FailureRunFact,'projectId'|'environmentId'|'checkId'|'comparisonKey'>,before:Date,db:Prisma.TransactionClient=prisma){if(!f.comparisonKey)return null;return db.failureRunFact.findFirst({where:{...comparableWhere(f),verdict:'PASS',finishedAt:{lt:before}},orderBy:[{finishedAt:'desc'},{runId:'desc'}],select:{runId:true,finishedAt:true}});}
async function flake(f:Pick<FailureRunFact,'projectId'|'environmentId'|'checkId'|'comparisonKey'>,db:Prisma.TransactionClient=prisma){if(!f.comparisonKey)return potentialFlake([]);const where={...comparableWhere(f),finishedAt:{gte:new Date(Date.now()-30*86400000)}};const [rows,excluded]=await Promise.all([db.failureRunFact.findMany({where:{...where,verdict:{in:['PASS','FAIL']}},orderBy:[{finishedAt:'desc'},{runId:'desc'}],take:20,select:{runId:true,finishedAt:true,verdict:true}}),db.failureRunFact.count({where:{...where,verdict:{in:['ERROR','CANCELLED']}}})]);return potentialFlake(rows.flatMap(r=>r.finishedAt?[{runId:r.runId,finishedAt:r.finishedAt,outcome:r.verdict as FlakeAttempt['outcome']}]:[]),excluded);}
export async function groupSummary(g:FailureGroup,db:Prisma.TransactionClient=prisma){const [check,environment,lastPass]=await Promise.all([db.test.findFirst({where:{id:g.checkId,projectId:g.projectId},select:{name:true}}),g.environmentId?db.environment.findFirst({where:{id:g.environmentId,projectId:g.projectId},select:{name:true}}):null,lastComparablePass(g,g.lastSeen,db)]);return {id:g.id,projectId:g.projectId,environmentId:g.environmentId,checkId:g.checkId,checkName:safeName(check?.name)??'Check',environmentName:safeName(environment?.name)??null,state:g.state,category:g.category,confidence:g.confidence,code:g.code,facts:g.facts,comparison:g.comparisonKey?'COMPARABLE':'UNKNOWN',checkRevision:g.checkRevision,stepIndex:g.stepIndex,firstSeen:g.firstSeen,lastSeen:g.lastSeen,count:g.count,lastRunId:g.lastRunId,lastSource:g.lastSource,episode:g.episode,revision:g.revision,lastComparablePass:lastPass};}
export async function failureIntelligenceForRun(projectId:string,environmentId:string|null,runId:string,actorId:string,db:Prisma.TransactionClient=prisma){await requireProjectRole(projectId,actorId,['OWNER','EDITOR','VIEWER'],db);const run=await db.testRun.findFirst({where:{id:runId,environmentId,test:{projectId}},select:{id:true,finishedAt:true}});if(!run)throw unavailable();const fact=await db.failureRunFact.findFirst({where:{runId,projectId,environmentId}});if(!fact)return {comparison:'UNKNOWN',group:null,occurrence:null,flake:potentialFlake([]),lastComparablePass:null};const occurrence=await db.failureOccurrence.findFirst({where:{runId,projectId,environmentId}});const group=occurrence?await db.failureGroup.findFirst({where:{id:occurrence.groupId,projectId,environmentId}}):null;return {comparison:fact.comparisonKey?'COMPARABLE':'UNKNOWN',group:group?await groupSummary(group,db):null,occurrence:occurrence?{runId:occurrence.runId,stepIndex:occurrence.stepIndex,code:occurrence.code,facts:occurrence.facts,source:occurrence.source,occurredAt:occurrence.occurredAt}:null,flake:await flake(fact,db),lastComparablePass:run.finishedAt?await lastComparablePass(fact,run.finishedAt,db):null};}
export async function failureGroupsForWorkspace(projectId:string,environmentId:string,actorId:string,opts:{since:Date;checkId?:string;take?:number},db:Prisma.TransactionClient=prisma){await requireProjectRole(projectId,actorId,['OWNER','EDITOR','VIEWER'],db);const take=Math.min(50,Math.max(1,opts.take??20));const groups=await db.failureGroup.findMany({where:{projectId,environmentId,...(opts.checkId?{checkId:opts.checkId}:{}),lastSeen:{gte:opts.since}},orderBy:[{lastSeen:'desc'},{id:'desc'}],take:take+1});return {groups:await Promise.all(groups.slice(0,take).map(async g=>({...await groupSummary(g,db),windowCount:await db.failureOccurrence.count({where:{groupId:g.id,projectId,environmentId,occurredAt:{gte:opts.since}}})}))),truncated:groups.length>take};}
export async function failureGroupDetail(projectId:string,groupId:string,actorId:string){await requireProjectRole(projectId,actorId,['OWNER','EDITOR','VIEWER']);const g=await prisma.failureGroup.findFirst({where:{projectId,id:groupId}});if(!g)throw unavailable();const [group,occurrences,history,flaky]=await Promise.all([groupSummary(g),prisma.failureOccurrence.findMany({where:{projectId,groupId},orderBy:[{occurredAt:'desc'},{runId:'desc'}],take:50,select:{runId:true,stepIndex:true,occurredAt:true,source:true,suiteId:true,code:true,facts:true}}),prisma.failureGroupAudit.findMany({where:{projectId,groupId},orderBy:[{at:'desc'},{id:'desc'}],take:50,select:{state:true,reason:true,at:true,actorId:true,episode:true}}),flake(g)]);return {group,occurrences,history,flake:flaky,lastComparablePass:group.lastComparablePass};}
export async function transitionFailureGroup(projectId:string,groupId:string,actorId:string,input:{state:FailureState;reason:string;expectedRevision:number}){if(!safeWorkspaceText(input.reason,500)||sanitizeRunDiagnostic(input.reason)!==input.reason)throw Object.assign(new Error('INVALID_RESOLUTION_REASON'),{statusCode:400});return prisma.$transaction(async tx=>{await requireProjectRole(projectId,actorId,['OWNER','EDITOR'],tx);await tx.$queryRaw`SELECT id FROM "FailureGroup" WHERE id=${groupId} AND "projectId"=${projectId} FOR UPDATE`;const group=await tx.failureGroup.findFirst({where:{id:groupId,projectId}});if(!group)throw unavailable();if(group.revision!==input.expectedRevision||group.state===input.state||!(group.state==='OPEN'&&input.state==='ACKNOWLEDGED'||group.state==='ACKNOWLEDGED'&&input.state==='RESOLVED'||group.state==='RESOLVED'&&input.state==='OPEN'))throw changed();const current=await tx.failureGroup.update({where:{id:groupId},data:{state:input.state,revision:{increment:1},stateUpdatedAt:new Date(),...(input.state==='OPEN'?{episode:{increment:1}}:{})}});await tx.failureGroupAudit.create({data:{groupId,projectId,state:input.state,reason:input.reason,actorId,episode:current.episode}});return groupSummary(current,tx);});}

/** Dashboard only: latest known functional comparison per Check/environment.
 * Partition before limiting; never infer flake from mixed historical statuses. */
export async function projectPotentialFlakes(projectIds:string[]){
 if(!projectIds.length)return [];
 const since=new Date(Date.now()-30*86400000);
 const rows=await prisma.$queryRaw<Array<{projectId:string;checkId:string;environmentId:string;comparisonKey:string;passed:bigint;failed:bigint;total:bigint;switches:bigint;latestRunId:string;latestFailedRunId:string;lastFailure:Date}>>`
 WITH candidates AS (
  SELECT f.*, ROW_NUMBER() OVER(PARTITION BY f."projectId",f."checkId",f."environmentId" ORDER BY f."finishedAt" DESC,f."runId" DESC) AS latest_rank
  FROM "FailureRunFact" f JOIN "Test" t ON t.id=f."checkId" AND t."projectId"=f."projectId"
  WHERE f."projectId" IN (${Prisma.join(projectIds)}) AND f."environmentId" IS NOT NULL AND f."finishedAt">=${since} AND f.verdict IN ('PASS','FAIL')
 ), ranked AS (
  SELECT f.*, ROW_NUMBER() OVER(PARTITION BY f."projectId",f."checkId",f."environmentId",f."comparisonKey" ORDER BY f."finishedAt" DESC,f."runId" DESC) AS sample_rank
  FROM candidates f JOIN candidates l ON l.latest_rank=1 AND l."projectId"=f."projectId" AND l."checkId"=f."checkId" AND l."environmentId"=f."environmentId" AND l."comparisonKey"=f."comparisonKey"
 ), sample AS (
  SELECT r.*, LAG(verdict) OVER(PARTITION BY "projectId","checkId","environmentId","comparisonKey" ORDER BY sample_rank) AS previous
  FROM ranked r WHERE sample_rank<=20
 ) SELECT "projectId","checkId","environmentId","comparisonKey",COUNT(*) FILTER(WHERE verdict='PASS') AS passed,COUNT(*) FILTER(WHERE verdict='FAIL') AS failed,COUNT(*) AS total,COUNT(*) FILTER(WHERE previous IS NOT NULL AND previous<>verdict) AS switches,
 (ARRAY_AGG("runId" ORDER BY sample_rank))[1] AS "latestRunId",(ARRAY_AGG("runId" ORDER BY sample_rank) FILTER(WHERE verdict='FAIL'))[1] AS "latestFailedRunId",MAX("finishedAt") FILTER(WHERE verdict='FAIL') AS "lastFailure"
 FROM sample GROUP BY "projectId","checkId","environmentId","comparisonKey"
 HAVING COUNT(*)>=4 AND COUNT(*) FILTER(WHERE verdict='PASS')>0 AND COUNT(*) FILTER(WHERE verdict='FAIL')>0 AND COUNT(*) FILTER(WHERE previous IS NOT NULL AND previous<>verdict)>=2
 ORDER BY MAX("finishedAt") DESC,"checkId","environmentId" LIMIT 1000`;
 return rows.map(({passed,failed,total,switches,...r})=>({...r,passed:Number(passed),failed:Number(failed),total:Number(total),switches:Number(switches)}));
}

/** Recover only previously captured v0.9 facts after a terminal worker crash.
 * No old-run backfill, no queueing and no target requests. */
export async function reconcileFailureIntelligence(){
 const pending=await prisma.$queryRaw<Array<{runId:string}>>`SELECT f."runId" FROM "FailureRunFact" f JOIN "TestRun" r ON r.id=f."runId" JOIN "Test" t ON t.id=r."testId" AND t."projectId"=f."projectId" WHERE f.verdict='PENDING' AND r.status IN ('PASSED','FAILED') AND r."finishedAt" IS NOT NULL ORDER BY r."finishedAt",f."runId" LIMIT 50`;
 for(const row of pending)await recordFailureIntelligence(row.runId).catch(()=>{});
 return pending.length;
}
