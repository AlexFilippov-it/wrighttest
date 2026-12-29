import { createHash } from 'node:crypto';
import type { AiProvider, AiWorkspaceLocatorRepair, Test, TestRun } from '@prisma/client';
import { z } from 'zod';
import { StepSchema } from '../schemas/test.schema';
import { decryptRunVariablesSnapshot } from './project-variable-crypto';
import { hasArtifactSensitiveStep } from '../utils/run-output-privacy';
import { generateWorkspaceObject } from './ai-workspace-model';
import { WorkspaceError, safeWorkspaceText } from './ai-workspace-policy';
import { parseLocatorRepairObservation, repairActions, simpleRepairSelector } from './ai-workspace-locator-observation';
import {parseSmartLocator} from '../utils/smart-locator';
import {parseSmartHealingObservation,parseSmartHealingBaseline,healingAnchors,healingPrefixSafe,SMART_HEALING_MAX_AGE_MS} from './smart-healing';
const repairSelector=(x:unknown):x is string=>simpleRepairSelector(x)||Boolean(parseSmartLocator(x));

const record=(x:unknown):Record<string,unknown>=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:{};
const array=(x:unknown):unknown[]=>Array.isArray(x)?x:[];
function canonical(x:unknown):unknown {
 if(x instanceof Date)return x.toISOString();
 if(Array.isArray(x))return x.map(canonical);
 if(x&&typeof x==='object')return Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b)).map(([key,v])=>[key,canonical(v)]));
 return x;
}
export function diagnosticsDigest(value:unknown){return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');}
export function checkRevision(check:Test){return diagnosticsDigest({id:check.id,projectId:check.projectId,environmentId:check.environmentId,
 name:check.name,url:check.url,device:check.device,steps:check.steps,testData:check.testData,useProjectAuthentication:check.useProjectAuthentication,updatedAt:check.updatedAt});}
const categories=['APPLICATION_DEFECT','LOCATOR_CHANGE','TEST_DATA','ENVIRONMENT','CONNECTION','INSUFFICIENT_DATA'] as const;
export const diagnosisSchema=z.strictObject({category:z.enum(categories),explanation:z.string().min(1).max(500),confidence:z.enum(['LOW','MEDIUM','HIGH']),proposedCandidateId:z.string().regex(/^candidate-[1-4]$/).nullable()});
export type Diagnosis=z.infer<typeof diagnosisSchema>;
const httpStatus=(v:unknown)=>typeof v==='number'&&Number.isInteger(v)&&v>=100&&v<=599?v:null;
const httpAssertionTypes=new Set(['statusEquals','statusIn','responseTimeLessThan','headerExists','headerEquals','headerContains','jsonPathExists','jsonPathEquals','jsonPathContains','jsonPathType','jsonArrayLength','textContains','textEquals']);
const errors={
 SELECTOR_MISSING:'The existing selector did not locate an element.',
 SELECTOR_AMBIGUOUS:'The existing selector matched multiple elements.',
 ASSERTION_MISMATCH:'The recorded assertion failed; private expected/actual text was omitted.',
 VARIABLE_ERROR:'A required runtime variable could not be resolved.',
 CONNECTION_ERROR:'The run reported a connection or network failure.',
 TIMEOUT:'The step timed out; its cause has not been established.',
 UNKNOWN:'A failure was recorded, but safe diagnostic details are insufficient.'
} as const;
type ErrorCode=keyof typeof errors;
export function failedStepFacts(run:Pick<TestRun,'stepResults'|'stepsSnapshot'|'error'>){
 const result=array(run.stepResults).map(record).find(x=>x.status==='failed');
 const index=result&&typeof result.index==='number'&&Number.isSafeInteger(result.index)&&result.index>=0&&result.index<10000?result.index:null;
 if(index===null||!result)return null;
 const step=record(array(record(run.stepsSnapshot).steps)[index]);
 const parsedStep=StepSchema.safeParse(step);
 const action=parsedStep.success?parsedStep.data.action:'unknown';
 const healing=parseSmartHealingObservation(result.locatorRepairObservation);
 const observed=healing??parseLocatorRepairObservation(result.locatorRepairObservation);
 const msg=typeof result.error==='string'?result.error.slice(0,8000):'';
 const http=record(result.http),db=record(result.database);
 const httpFailed=array(http.assertions).map(record).filter(x=>x.passed===false&&typeof x.type==='string'&&httpAssertionTypes.has(x.type));
 const assertionMismatch=httpFailed.length>0||record(db.assertion).passed===false||(/assert/i.test(action)&&/received\s+(?:string|number|value|text|object):|received:\s*(?!.*element\(s\) not found)/i.test(msg));
 const locatorMissing=observed?.oldCount===0&&/selector not found|element\(s\) not found|element not found|waiting for locator|smart locator is missing or ambiguous/i.test(msg)&&!assertionMismatch;
 const code:ErrorCode=assertionMismatch?'ASSERTION_MISMATCH':locatorMissing?'SELECTOR_MISSING':observed&&observed.oldCount>1?'SELECTOR_AMBIGUOUS':record(result.variableError).code?'VARIABLE_ERROR':/ERR_CONNECTION|ENOTFOUND|ECONNREFUSED|DNS lookup failed|connection refused|network error/i.test(msg)?'CONNECTION_ERROR':/timeout|timed out/i.test(msg)?'TIMEOUT':'UNKNOWN';
 // Only typed protocol status is safe to disclose as a literal. Do not copy
 // raw application text, DB values, expected data, response bodies, locators
 // containing literals, error logs, variable names/values or screenshots.
 const statusAssertion=array(record(step.http).assertions).map(record).find(x=>x.type==='statusEquals');
 return {index,action,errorCode:code,errorMessage:errors[code],expected:action==='httpRequest'?httpStatus(statusAssertion?.expected):action.startsWith('assert')?'Configured assertion (value omitted)':null,
  actual:action==='httpRequest'?httpStatus(http.status):code==='ASSERTION_MISMATCH'?'Assertion mismatch (value omitted)':null,
  locator:repairSelector(step.selector)?step.selector:null,candidates:code==='SELECTOR_MISSING'?observed?.candidates??[]:[],
  scopeRevision:observed?.scopeRevision??null,oldCount:observed?.oldCount??null,healing:code==='SELECTOR_MISSING'?healing:null};
}
export function sameCheckSnapshot(check:Pick<Test,'steps'>,run:Pick<TestRun,'stepsSnapshot'>){
 const snapshot=record(run.stepsSnapshot),steps=array(check.steps);
 // Changes inside Shared Blocks are deliberately not repaired via this path.
 return Array.isArray(snapshot.steps)&&Array.isArray(check.steps)&&!steps.some(x=>record(x).action==='sharedBlockRef')&&
  array(snapshot.groups).length===0&&diagnosticsDigest(check.steps)===diagnosticsDigest(snapshot.steps);
}
export type DiagnosticRun=Pick<TestRun,'id'|'testId'|'status'|'runMode'|'startedAt'|'environmentId'|'stepsSnapshot'|'stepResults'|'error'|'dataCaseIndex'|'dataCaseName'|'variablesSnapshot'>;
export function sameSafeInputs(a:DiagnosticRun,b:DiagnosticRun){
 if(a.dataCaseIndex!==b.dataCaseIndex||a.dataCaseName!==b.dataCaseName||!a.variablesSnapshot||!b.variablesSnapshot)return false;
 try{
  const left=record(decryptRunVariablesSnapshot(a.variablesSnapshot)),right=record(decryptRunVariablesSnapshot(b.variablesSnapshot));
  if(array(left.secretNames).length||array(right.secretNames).length)return false;
  return diagnosticsDigest(left)===diagnosticsDigest(right);
 }catch{return false;}
}
export function repairEligible(check:Test,run:DiagnosticRun,previous:DiagnosticRun|null,scopeRevision:number|null,facts=failedStepFacts(run),isolationRevision:number|null=null,now=Date.now()){
 if(!facts||check.environmentId!==run.environmentId||run.status!=='FAILED'||run.runMode!=='NORMAL'||!facts.locator||facts.errorCode!=='SELECTOR_MISSING'||!facts.candidates.length||
  facts.scopeRevision!==scopeRevision||scopeRevision===null||!sameCheckSnapshot(check,run)||!previous||!sameCheckSnapshot(check,previous)||
  previous.status!=='PASSED'||check.updatedAt>previous.startedAt||!sameSafeInputs(run,previous)||array(check.steps).some(hasArtifactSensitiveStep)||previous.testId!==run.testId||previous.environmentId!==run.environmentId||previous.startedAt>=run.startedAt)return false;
 const prevStep=array(previous.stepResults).map(record).find(x=>x.index===facts.index&&x.status==='passed');
 const parsed=StepSchema.safeParse(array(check.steps)[facts.index]);
 if(!prevStep||!parsed.success||!repairActions.has(parsed.data.action)||parsed.data.selector!==facts.locator||parsed.data.options?.nth!==undefined)return false;
 if(facts.healing){
  const h=facts.healing,p=h.provenance,baseline=parseSmartHealingBaseline(prevStep.smartHealingBaseline),b=baseline?.provenance;
  if(!baseline||!b||isolationRevision===null||p.isolationRevision!==isolationRevision||b.isolationRevision!==isolationRevision||p.scopeRevision!==scopeRevision||b.scopeRevision!==scopeRevision||
   p.projectId!==check.projectId||b.projectId!==check.projectId||p.environmentId!==run.environmentId||b.environmentId!==run.environmentId||p.checkId!==check.id||b.checkId!==check.id||p.runId!==run.id||b.runId!==previous.id||p.stepIndex!==facts.index||b.stepIndex!==facts.index||
   h.selector!==facts.locator||baseline.selector!==facts.locator||h.anchor!==baseline.anchor||!healingAnchors(parsed.data).includes(h.anchor)||h.observedAt<run.startedAt.getTime()||baseline.observedAt<previous.startedAt.getTime()||baseline.observedAt>=h.observedAt||h.observedAt>now||now-h.observedAt>SMART_HEALING_MAX_AGE_MS||
   !healingPrefixSafe(StepSchema.array().parse(check.steps),facts.index,check.url))return false;
  const before=parseSmartLocator(h.selector),after=parseSmartLocator(h.candidates[0].selector);
  return !!before&&!!after&&h.selector!==h.candidates[0].selector&&diagnosticsDigest(before.frames??[])===diagnosticsDigest(after.frames??[])&&diagnosticsDigest(before.scope??null)===diagnosticsDigest(after.scope??null);
 }
 return simpleRepairSelector(facts.locator);
}
export function applyLocatorPatch(steps:unknown,index:number,before:string,after:string){
 const beforeSmart=parseSmartLocator(before),afterSmart=parseSmartLocator(after);
 const equivalentScope=beforeSmart&&afterSmart&&diagnosticsDigest(beforeSmart.frames??[])===diagnosticsDigest(afterSmart.frames??[])&&diagnosticsDigest(beforeSmart.scope??null)===diagnosticsDigest(afterSmart.scope??null);
 if(!(simpleRepairSelector(before)&&simpleRepairSelector(after)||equivalentScope)||before===after||!Array.isArray(steps)||!Number.isInteger(index)||index<0||index>=steps.length)throw new WorkspaceError(409,'REPAIR_STALE');
 const original=record(steps[index]), parsed=StepSchema.safeParse(original);
 if(!parsed.success||!repairActions.has(parsed.data.action)||original.selector!==before||parsed.data.options?.nth!==undefined||(beforeSmart&&parsed.data.selectorCandidates?.length))throw new WorkspaceError(409,'REPAIR_STALE');
 // Preserve every field including unknown legacy metadata; do not reconstruct
 // through Zod. Exactly one primary selector changes; every assertion, value,
 // action, fallback, option and capture remains byte-for-byte JSON-equivalent.
 const patched=steps.map((step,i)=>i===index?{...record(step),selector:after}:step);
 if(!StepSchema.safeParse(patched[index]).success)throw new WorkspaceError(409,'REPAIR_STALE');
 const reversed=patched.map((step,i)=>i===index?{...record(step),selector:before}:step);
 if(diagnosticsDigest(reversed)!==diagnosticsDigest(steps))throw new WorkspaceError(409,'REPAIR_STALE');
 return patched;
}
export function repairVersion(r:Pick<AiWorkspaceLocatorRepair,'id'|'checkId'|'projectId'|'environmentId'|'actorId'|'sourceRunId'|'stepIndex'|'before'|'after'|'beforeVersion'|'appliedVersion'|'status'|'scopeRevision'|'expiresAt'>&{evidenceDigest?:string|null}){
 return diagnosticsDigest({id:r.id,checkId:r.checkId,projectId:r.projectId,environmentId:r.environmentId,actorId:r.actorId,sourceRunId:r.sourceRunId,stepIndex:r.stepIndex,before:r.before,after:r.after,beforeVersion:r.beforeVersion,appliedVersion:r.appliedVersion,status:r.status,scopeRevision:r.scopeRevision,expiresAt:r.expiresAt,...(r.evidenceDigest?{evidenceDigest:r.evidenceDigest}:{})});
}
export function repairView(r:AiWorkspaceLocatorRepair){return {id:r.id,checkId:r.checkId,sourceRunId:r.sourceRunId,stepIndex:r.stepIndex,before:r.before,after:r.after,version:r.planVersion,status:r.status,createdAt:r.createdAt,expiresAt:r.expiresAt,appliedAt:r.appliedAt,rolledBackAt:r.rolledBackAt,evidenceSource:r.evidenceDigest?'LIVE_ISOLATED_V2':'RECORDED_V1'};}
export function buildModelDiagnosticContext(facts:ReturnType<typeof failedStepFacts>,previousSuccessful:boolean,changedSinceRun:boolean,historyCount:number,eligible:boolean,environmentEvidence?:{bound:boolean;scopeCurrent:boolean;previousDefinitionSame:boolean;previousInputsSame:boolean}){
 return {previousSuccessful,changedSinceRun,repairHistoryCount:historyCount,environmentEvidence:environmentEvidence??null,failedStep:facts?{index:facts.index,action:facts.action,errorCode:facts.errorCode,errorMessage:facts.errorMessage,expected:facts.expected,actual:facts.actual,
  locator:facts.locator?facts.healing?'smart selector with exact current semantic evidence (literal omitted)':'single stable CSS selector (literal omitted)':'not available',oldCount:facts.oldCount,
  candidates:eligible?facts.candidates.map(c=>({id:c.id,kind:c.kind,evidence:c.evidence})):[]}:null,
  limits:['No raw application data or artifacts. Facts are observations, not proof of cause. No active requests. Candidate identity is an exact recorded label/tag or previously verified semantic anchor, not proof of business correctness.']};
}
export async function analyzeFailure(row:AiProvider,context:ReturnType<typeof buildModelDiagnosticContext>,language:string){
 const diagnosis=await generateWorkspaceObject(row,[{role:'system',content:`You are a QA reviewer; respond ${language==='en'?'in English':'in Russian'}. Use only the typed diagnostic facts. A failure is an established observation, but its likely cause is a hypothesis, never proof. If failureIntelligence is present, its exact selected occurrence and lastComparablePass are authoritative for history; previousSuccessful is merely the legacy self-healing candidate and does not prove that earlier run is comparable. A missing lastComparablePass is unknown, not evidence that no earlier success exists. If the existing selector did not match and the previous identical Check passed and the server provides an exact semantic candidate, classify LOCATOR_CHANGE and propose one candidate alias. Never propose changing assertions, expected values, data, step order, deleting or skipping steps. An actual assertion mismatch is not a locator repair; may be APPLICATION_DEFECT or uncertain. Use INSUFFICIENT_DATA if no support. Do not invent values, DOM details, secrets, or actions. Explain uncertainty and tell the human to review and rerun before accepting.`},{role:'user',content:JSON.stringify(context)}],diagnosisSchema,undefined,Math.min(row.maxTokens,2048));
 return validateDiagnosticHypothesis(diagnosis,context,language);
}
export function validateDiagnosticHypothesis(diagnosis:Diagnosis,context:ReturnType<typeof buildModelDiagnosticContext>,language:string):Diagnosis{
 if(!safeWorkspaceText(diagnosis.explanation,500))throw new WorkspaceError(422,'INVALID_RESPONSE');
 const candidate=context.failedStep?.candidates.find(c=>c.id===diagnosis.proposedCandidateId);
 const mismatch=context.failedStep?.errorCode==='ASSERTION_MISMATCH';
 // A failed assertion and a missing locator are different observations. Never
 // recategorize actual mismatching behavior as a locator repair. Invalid model
 // hypotheses fail closed with an explicit insufficient-data reason.
 if((diagnosis.proposedCandidateId&&!candidate)||
    (diagnosis.category==='LOCATOR_CHANGE'&&(mismatch||context.failedStep?.errorCode!=='SELECTOR_MISSING'))){
  return {category:'INSUFFICIENT_DATA',confidence:'LOW',proposedCandidateId:null,
    explanation:language==='en'?'The model hypothesis was inconsistent with recorded evidence. The failed run is unchanged; inspect the original assertion before further action.':'Гипотеза модели не согласуется с сохранёнными фактами. Результат FAIL не изменён; изучите исходную проверку перед дальнейшими действиями.'};
 }
 return {...diagnosis,proposedCandidateId:diagnosis.category==='LOCATOR_CHANGE'&&candidate?candidate.id:null};
}
