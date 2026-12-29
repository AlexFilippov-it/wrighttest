import type {AiProvider,Prisma} from '@prisma/client';
import {z} from 'zod';
import prisma from '../prisma';
import {generateWorkspaceObject} from './ai-workspace-model';
import {safeWorkspaceText,WorkspaceError} from './ai-workspace-policy';
import {genericDigest,type GenericOperation} from './ai-workspace-generic-policy';
import {explicitLastFailure,explicitCheckReference,hasExactReference,intelligenceIntent,intelligenceOperation,failureAnalysisOperation,failureTrendsOperation,issueDraftOperation,monitorOperation,monitorIntentFields,monitorTarget,validateMonitorAuthoring,workspaceIntelligenceSystem,type IntelligenceKind,type IntelligenceOperation,type MonitorChoice,type MonitorDestinationChoice} from './ai-workspace-intelligence-policy';
import {failureIntelligenceForRun,failureGroupsForWorkspace} from './failure-intelligence';
// Monitor validation and issue text are the same authoritative services used by native UI.
import {validateMonitorDraft,createMonitorDraft} from './quality-monitor';
import {ExecutionError} from './execution';
import {getIssueDraft} from './continuous-issues';

type Scope={projectId:string;environmentId:string};
type Tx=Prisma.TransactionClient;
export type WorkspaceIntelligenceInput={scope:Scope;actorId:string;prompt:string;language:string;currentCheckId?:string;explicitCheckId?:string;previousRunId?:string;provider:AiProvider;signal?:AbortSignal;markModel:()=>Promise<void>};
type IntellectResult={operation:GenericOperation;details:Record<string,unknown>;summary:string;checkId?:string;runId?:string;modelCalls:0|1};
const invalid=()=>new WorkspaceError(400,'INVALID_RESPONSE');
const safeLabel=(value:string)=>safeWorkspaceText(value,200)&&!/[?#@]|https?:\/\//i.test(value)?value:null;
const ru=(language:string)=>language==='ru'||language==='ru-RU';
const question=(language:string,en:string,translated:string):IntellectResult=>{const message=ru(language)?translated:en;return {operation:{kind:'CLARIFY',question:message},details:{question:message},summary:message,modelCalls:0};};
function noRunQuestion(language:string){return question(language,'No exact failed Run is available in this project and environment. Select a saved Check or specify the Run ID.','В выбранном проекте и окружении не найден однозначный неуспешный запуск. Выберите сохранённый Check или укажите ID запуска.');}
const nextActionMessages:Record<string,[string,string]>={REVIEW_APPLICATION:['Review the actual application behavior and retain the original expectation.','Проверьте фактическое поведение приложения, не меняя исходное ожидаемое значение.'],REVIEW_LOCATOR:['Review the recorded locator evidence; use existing verified repair approval only.','Проверьте зафиксированные данные локатора; исправление только через существующее проверенное согласование.'],VERIFY_TEST_DATA:['Verify the authorized test inputs and expected contract without disclosing values.','Проверьте разрешённые тестовые данные и ожидаемый контракт без раскрытия значений.'],VERIFY_ENVIRONMENT:['Verify environment, runtime and permission status without expanding access.','Проверьте окружение, runtime и разрешения, не расширяя доступ.'],REVIEW_HISTORY:['Compare the same Check’s comparable history and repeated failure occurrences.','Сопоставьте сравнимые запуски той же проверки и повторные падения.'],COLLECT_SAFE_EVIDENCE:['Collect permitted evidence using existing Run details; do not infer missing facts.','Соберите разрешённые сведения в существующих деталях запуска; не додумывайте отсутствующие факты.']};
const hypothesisMessages:Record<string,[string,string]>={APPLICATION_DEFECT:['Possible application regression, not established.','Возможная регрессия приложения, не установлено.'],LOCATOR_CHANGE:['Possible changed element or locator, not established.','Возможное изменение элемента или локатора, не установлено.'],TEST_DATA:['Possible test input or fixture issue, not established.','Возможная проблема тестовых данных, не установлено.'],ENVIRONMENT:['Possible environment or runtime problem, not established.','Возможная проблема окружения или runtime, не установлено.'],CONNECTION:['Possible connection problem, not established.','Возможная проблема соединения, не установлено.'],INSUFFICIENT_DATA:['Cause is unknown: there is insufficient comparable evidence.','Причина неизвестна: недостаточно сопоставимых данных.']};
function localized(messages:Record<string,[string,string]>,key:string,language:string){return (messages[key]??messages.COLLECT_SAFE_EVIDENCE??messages.INSUFFICIENT_DATA)[ru(language)?1:0];}
async function choices(db:Tx,scope:Scope){const [checks,suites,destinations]=await Promise.all([
 db.test.findMany({where:{projectId:scope.projectId,OR:[{environmentId:null},{environmentId:scope.environmentId}]},select:{id:true,name:true},take:100,orderBy:{updatedAt:'desc'}}),
 db.suite.findMany({where:{projectId:scope.projectId},select:{id:true,name:true},take:100,orderBy:{updatedAt:'desc'}}),
 db.notificationChannel.findMany({where:{projectId:scope.projectId,enabled:true,revokedAt:null,egressApprovedAt:{not:null}},select:{id:true,name:true},take:50,orderBy:{createdAt:'desc'}})
 ]);return {targets:[...checks.flatMap(r=>safeLabel(r.name)?[{id:r.id,name:r.name,kind:'check' as const}]:[]),...suites.flatMap(r=>safeLabel(r.name)?[{id:r.id,name:r.name,kind:'suite' as const}]:[])],destinations:destinations.flatMap(r=>safeLabel(r.name)?[{id:r.id,name:r.name}]:[])};}
async function selectCheck(db:Tx,scope:Scope,prompt:string,currentCheckId?:string){
 const where={projectId:scope.projectId,OR:[{environmentId:null},{environmentId:scope.environmentId}]};
 const reference=explicitCheckReference(prompt);if(reference.ambiguous)return {ambiguous:true as const};
 if(reference.id||reference.name){const exact=await db.test.findMany({where:{...where,...(reference.id?{id:reference.id}:{name:{equals:reference.name!,mode:'insensitive' as const}})},select:{id:true},take:2});if(exact.length!==1||currentCheckId&&exact[0].id!==currentCheckId)return {ambiguous:true as const};return {checkId:exact[0].id};}
 const checks=await db.test.findMany({where,select:{id:true,name:true},take:100,orderBy:{updatedAt:'desc'}});
 const matching=checks.filter(c=>hasExactReference(prompt,c.id)||!!safeLabel(c.name)&&!/^(?:check|test|проверка|тест)$/iu.test(c.name.trim())&&hasExactReference(prompt,c.name));if(matching.length>1)return {ambiguous:true as const};
 if(matching.length===1){if(currentCheckId&&matching[0].id!==currentCheckId)return {ambiguous:true as const};return {checkId:matching[0].id};}
 if(reference.requested)return {ambiguous:true as const};
 if(currentCheckId){const scoped=await db.test.findFirst({where:{...where,id:currentCheckId},select:{id:true}});if(!scoped)return {ambiguous:true as const};return {checkId:scoped.id};}
 return {checkId:undefined};
}
function explicitRunReference(prompt:string){
 const ids=[...prompt.matchAll(/(?:\brun\s+(?:id\s*[:=]?\s*)?|ID\s+запуска\s*[:=]?\s*|запуск\s+)([A-Za-z0-9_-]{16,128})(?=$|[^A-Za-z0-9_-])/giu)].map(m=>m[1]);return ids.length===1?ids[0]:ids.length>1?null:undefined;
}
async function selectFailure(db:Tx,input:WorkspaceIntelligenceInput,kind:IntelligenceKind,checkId?:string){
 const explicit=explicitRunReference(input.prompt);if(explicit===null)return null;
 const sourceId=explicit??(!explicitLastFailure(input.prompt)?input.previousRunId:undefined);
 if(!sourceId&&!explicitLastFailure(input.prompt)&&kind==='DRAFT_ISSUE')return null;
 if(!sourceId&&!explicitLastFailure(input.prompt)&&!checkId)return null;
 return db.testRun.findFirst({where:{...(sourceId?{id:sourceId}:{}),...(checkId?{testId:checkId}:{}),environmentId:input.scope.environmentId,runMode:'NORMAL',status:'FAILED',finishedAt:{not:null},test:{projectId:input.scope.projectId}},select:{id:true,testId:true,startedAt:true,finishedAt:true,status:true,failureKind:true},orderBy:[{finishedAt:'desc'},{id:'desc'}]});
}
function safeGroup(group:Awaited<ReturnType<typeof failureIntelligenceForRun>>['group']){if(!group)return null;return {id:group.id,checkId:group.checkId,state:group.state,category:group.category,confidence:group.confidence,code:group.code,comparison:group.comparison,count:group.count,episode:group.episode,revision:group.revision,firstSeen:group.firstSeen,lastSeen:group.lastSeen,lastRunId:group.lastRunId,lastSource:group.lastSource};}
async function failureFacts(db:Tx,input:WorkspaceIntelligenceInput,run:NonNullable<Awaited<ReturnType<typeof selectFailure>>>) {
 const intel=await failureIntelligenceForRun(input.scope.projectId,input.scope.environmentId,run.id,input.actorId,db);
 // The selected occurrence is not the latest group occurrence. Keep them distinct.
 const occurrence=intel.occurrence;
 return {runId:run.id,checkId:run.testId,startedAt:run.startedAt,finishedAt:run.finishedAt,nativeStatus:run.status,failureKind:run.failureKind==='ASSERTION'||run.failureKind==='INFRASTRUCTURE'?run.failureKind:null,occurrence,group:safeGroup(intel.group),comparison:intel.comparison,lastComparablePass:intel.lastComparablePass,flake:intel.flake};
}
function compatibleHypothesis(category:string|undefined,code:string|undefined,choice:string){
 if(choice==='INSUFFICIENT_DATA')return true;
 if(category==='APPLICATION')return choice==='APPLICATION_DEFECT'||choice==='TEST_DATA';
 if(category==='INFRASTRUCTURE')return choice==='ENVIRONMENT'||choice==='CONNECTION';
 if(category==='PERMISSION')return choice==='ENVIRONMENT';
 if(category==='TEST')return choice==='TEST_DATA'||choice==='LOCATOR_CHANGE'&&!!code&&/LOCATOR|SELECTOR/.test(code);
 return false;
}
async function modelOperation(input:WorkspaceIntelligenceInput,expected:Record<string,unknown>,context:unknown){
 if(input.signal?.aborted)throw new WorkspaceError(409,'PLAN_STALE');await input.markModel();
 const schema=expected.kind==='ANALYZE_FAILURE'?failureAnalysisOperation:expected.kind==='DRAFT_ISSUE'?issueDraftOperation:expected.kind==='CREATE_MONITOR'?monitorOperation:expected.checkId?failureTrendsOperation.required({checkId:true}):failureTrendsOperation.omit({checkId:true});
 const response=await generateWorkspaceObject(input.provider,[{role:'system',content:workspaceIntelligenceSystem+' Return the canonical typed object directly, with kind discriminator and no extra fields. Copy exact fixed IDs, cadence, timezone, thresholds and destination IDs. For ANALYZE_FAILURE and FAILURE_TRENDS only, choose supported hypothesis/nextAction enum values from evidence; the example values are conservative defaults, not mandatory if evidence supports another. Reply '+(ru(input.language)?'Russian':'English')+'.'},{role:'user',content:JSON.stringify({request:input.prompt,expectedOperation:expected,observedContext:context})}],schema as z.ZodType<IntelligenceOperation>,input.signal,Math.min(input.provider.maxTokens,2048));
 const operation=intelligenceOperation.parse(response);if(operation.kind!==expected.kind)throw invalid();return operation;
}
export function monitorInput(scope:Scope,operation:Extract<IntelligenceOperation,{kind:'CREATE_MONITOR'}>){const {kind:_,...rest}=operation;return {...rest,environmentId:scope.environmentId};}
/** Authoritative read-only binding before approval and under the existing transaction at confirmation. */
function monitorError(error:unknown):never{if(error instanceof ExecutionError){throw new WorkspaceError(error.statusCode===403?403:error.statusCode===404?404:error.statusCode===409?409:400,error.statusCode===403?'SCOPE_DENIED':error.statusCode===404?'NOT_FOUND':error.statusCode===409?'CONTEXT_CHANGED':'INVALID_RESPONSE');}throw error;}
export async function bindWorkspaceMonitor(tx:Tx,scope:Scope,actorId:string,operation:Extract<IntelligenceOperation,{kind:'CREATE_MONITOR'}>){
 const validated=await validateMonitorDraft(tx,scope.projectId,actorId,monitorInput(scope,operation)).catch(monitorError);
 const safe={...monitorInput(scope,operation),enabled:false,activationRequired:true,validationVersion:validated.version,cron:validated.cron,nextRunAt:validated.nextRunAt,expiresAt:validated.expiresAt,destinations:validated.destinations.map(d=>({id:d.id,name:safeLabel(d.name)??'[redacted]',type:d.type})),checks:validated.checks.map(c=>({id:c.id,name:safeLabel(c.name)??'[redacted]'})),sideEffects:'READ_ONLY'};return {binding:validated.version,details:{monitor:safe,after:safe}};
}
export async function saveWorkspaceMonitor(tx:Tx,scope:Scope,actorId:string,operation:Extract<IntelligenceOperation,{kind:'CREATE_MONITOR'}>){return createMonitorDraft(scope.projectId,actorId,monitorInput(scope,operation),tx).catch(monitorError);}
export async function planWorkspaceIntelligence(db:Tx,input:WorkspaceIntelligenceInput):Promise<IntellectResult|null>{
 const kind=intelligenceIntent(input.prompt,!!input.previousRunId);if(!kind)return null;
 if(kind==='CREATE_MONITOR'){
  const inventory=await choices(db,input.scope),target=monitorTarget(input.prompt,inventory.targets,input.currentCheckId),fields=monitorIntentFields(input.prompt,inventory.destinations);
  if(!target||Object.values(fields).some(v=>v===null))return question(input.language,'Specify one existing Check or Suite, an explicit interval, timezone, failure/recovery thresholds, and notification destinations (or in-app only). No monitor was created.','Укажите один существующий Check или Suite, интервал, часовой пояс, пороги падения и восстановления, получателей (или только внутри приложения). Монитор не создан.');
  const name=`Monitor: ${target.name}`.slice(0,100);
  const expected={kind:'CREATE_MONITOR' as const,name,targetKind:target.kind,targetId:target.id,intervalMinutes:fields.intervalMinutes!,timezone:fields.timezone!,failureThreshold:fields.failureThreshold!,recoveryThreshold:fields.recoveryThreshold!,destinationIds:fields.destinationIds!};
  await bindWorkspaceMonitor(db,input.scope,input.actorId,expected);
  const operation=await modelOperation(input,expected,{target:{kind:target.kind,id:target.id,name:target.name},destinations:inventory.destinations.filter(d=>expected.destinationIds.includes(d.id)),capability:'DISABLED_DRAFT_ONLY'});
  if(operation.kind!=='CREATE_MONITOR')throw invalid();try{validateMonitorAuthoring(operation,target,fields,input.prompt);}catch{throw invalid();}
  const actual=await bindWorkspaceMonitor(db,input.scope,input.actorId,operation);
  // The target/policy validation may change while the provider responds; the final plan is bound again at confirmation.
  const summary=ru(input.language)?'Подготовлен черновик монитора. Подтвердите создание; включение расписания потребует отдельного подтверждения.':'Monitor draft prepared. Confirm creation; enabling the schedule requires separate confirmation.';
  return {operation,details:actual.details,summary,modelCalls:1,...(target.kind==='check'?{checkId:target.id}:{})};
 }
 const wholeProject=/(?:\b(?:all checks|whole project|project-wide|entire project)\b|(?:все проверки|по всему проекту|весь проект))/iu.test(input.prompt);
 const selected=await selectCheck(db,input.scope,input.prompt,kind==='FAILURE_TRENDS'?(wholeProject?undefined:input.explicitCheckId):input.currentCheckId);if(selected.ambiguous)return noRunQuestion(input.language);
 if(kind==='FAILURE_TRENDS'){
  const since=new Date(Date.now()-7*86400000),window=await failureGroupsForWorkspace(input.scope.projectId,input.scope.environmentId,input.actorId,{since,checkId:selected.checkId,take:30},db);
  const repeated=window.groups.filter(g=>g.windowCount>=2).map(g=>({...safeGroup(g)!,windowCount:g.windowCount})).sort((a,b)=>b.windowCount-a.windowCount||a.id.localeCompare(b.id));
  const details={days:7,windowStart:since.toISOString(),groups:repeated,truncated:window.truncated,observedOnly:true,limits:['Repeated means at least two recorded occurrences in this window. A bounded list does not prove absence of further failures.']};
  const operation=await modelOperation(input,{kind,days:7,...(selected.checkId?{checkId:selected.checkId}:{}),nextAction:'REVIEW_HISTORY'},details);
  if(operation.kind!=='FAILURE_TRENDS'||operation.checkId!==selected.checkId)throw invalid();
  return {operation,details:{observed:details,unknown:ru(input.language)?'Причины групп не установлены; ограниченное окно не доказывает отсутствие других падений.':'Group causes are not established; the bounded window does not prove absence of other failures.',nextSafeAction:localized(nextActionMessages,operation.nextAction,input.language)},modelCalls:1,summary:ru(input.language)?'Повторные падения за последние 7 дней по записанным сопоставимым группам.':'Repeated recorded failure groups in the last seven days.',checkId:selected.checkId};
 }
 const run=await selectFailure(db,input,kind,selected.checkId);if(!run)return noRunQuestion(input.language);
 const observed=await failureFacts(db,input,run);
 if(kind==='DRAFT_ISSUE'){
  if(!observed.group)return question(input.language,'The selected run has no recorded failure group. A supported issue draft cannot be generated from guessed facts.','У выбранного запуска нет зафиксированной группы падений. Черновик issue нельзя составить на предположениях.');
  const operation=await modelOperation(input,{kind,runId:run.id},observed);if(operation.kind!=='DRAFT_ISSUE'||operation.runId!==run.id)throw invalid();
  const draft=await getIssueDraft({projectId:input.scope.projectId,userId:input.actorId,subjectType:'FAILURE_GROUP',subjectId:observed.group.id},db);
  const summary=ru(input.language)?'Черновик issue подготовлен только для просмотра. Внешней отправки или изменения статуса нет.':'Issue draft prepared for preview only. Nothing was sent or changed externally.';
  return {operation,details:{observed,issueDraft:draft,previewOnly:true,submitted:false},modelCalls:1,summary,checkId:run.testId,runId:run.id};
 }
 const operation=await modelOperation(input,{kind:'ANALYZE_FAILURE',runId:run.id,hypothesis:'INSUFFICIENT_DATA',nextAction:'COLLECT_SAFE_EVIDENCE'},observed);
 if(operation.kind!=='ANALYZE_FAILURE'||operation.runId!==run.id)throw invalid();
 // Model cannot establish a cause from unrelated or unclassified observations.
 const effective=compatibleHypothesis(observed.group?.category,observed.occurrence?.code,operation.hypothesis)?operation:{...operation,hypothesis:'INSUFFICIENT_DATA' as const,nextAction:'COLLECT_SAFE_EVIDENCE' as const};
 if(effective.hypothesis==='INSUFFICIENT_DATA')effective.nextAction='COLLECT_SAFE_EVIDENCE';
 const summary=ru(input.language)?'Зафиксированные факты падения и последний сравнимый PASS. Возможная причина остаётся гипотезой.':'Observed failure facts and last comparable PASS. A possible cause remains a hypothesis.';
 return {operation:effective,details:{observed,hypothesis:{category:effective.hypothesis,label:localized(hypothesisMessages,effective.hypothesis,input.language),certainty:'HYPOTHESIS'},unknown:ru(input.language)?'Фактическая первопричина не установлена. Неподтверждённые значения и артефакты исключены.':'The actual root cause is not established. Unconfirmed values and raw artifacts are omitted.',nextSafeAction:localized(nextActionMessages,effective.nextAction,input.language),noMutation:true},modelCalls:1,summary,checkId:run.testId,runId:run.id};
}
