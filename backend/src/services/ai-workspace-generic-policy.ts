import {failureAnalysisOperation,failureTrendsOperation,issueDraftOperation,monitorOperation,isIntelligenceOperation} from './ai-workspace-intelligence-policy';
import type {AiWorkspaceTask,AiProvider} from '@prisma/client';
import {normalizeObservedEndpoint} from './security-endpoints';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {StepSchema} from '../schemas/test.schema';
import type {Step} from '../types/step';
import {validateStepRequirements} from '../utils/step-validation';
import {isSmartLocator,parseSmartLocator} from '../utils/smart-locator';
import {exactOrigin} from './security-scope';
import {WorkspaceError,safeWorkspaceText} from './ai-workspace-policy';

const id=z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const token=z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/);
const stepList=z.array(StepSchema).min(1).max(40);
const dataCaseIndex=z.number().int().min(0).max(99).optional();
const browserRequests=z.array(z.strictObject({method:z.enum(['POST','PUT','PATCH','DELETE']),url:z.string().min(1).max(1024)})).max(20).optional();
const replacementHttpAssertion=z.strictObject({stepIndex:z.number().int().nonnegative().max(999),assertionIndex:z.number().int().nonnegative().max(99),expected:z.union([z.string().max(2000),z.number().finite(),z.boolean()])});
type HttpAssertionReplacement=z.infer<typeof replacementHttpAssertion>;
const httpAssertion=z.union([
  z.strictObject({type:z.literal('statusEquals'),expected:z.number().int().min(100).max(599)}),
  z.strictObject({type:z.literal('statusIn'),expected:z.array(z.number().int().min(100).max(599)).min(1).max(20)}),
  z.strictObject({type:z.literal('responseTimeLessThan'),expected:z.number().int().positive().max(120000)}),
  z.strictObject({type:z.literal('headerExists'),name:z.string().min(1).max(256)}),
  z.strictObject({type:z.enum(['headerEquals','headerContains']),name:z.string().min(1).max(256),expected:z.string().max(2000)}),
  z.strictObject({type:z.literal('jsonPathExists'),path:z.string().min(1).max(256)}),
  z.strictObject({type:z.enum(['jsonPathEquals','jsonPathContains']),path:z.string().min(1).max(256),expected:z.union([z.string().max(2000),z.number().finite(),z.boolean()])}),
  z.strictObject({type:z.literal('jsonPathType'),path:z.string().min(1).max(256),expectedType:z.enum(['string','number','boolean','object','array','null'])}),
  z.strictObject({type:z.literal('jsonArrayLength'),path:z.string().min(1).max(256),expected:z.number().int().nonnegative()}),
  z.strictObject({type:z.enum(['textContains','textEquals']),expected:z.string().max(2000)})
]);
// The compound operation is an authoring DAG, not an arbitrary command list.
const draftSchedule=z.strictObject({name:z.string().trim().min(1).max(200),cron:z.string().min(1).max(100),timezone:z.string().min(1).max(100)});
const draftCheck=z.strictObject({key:id,name:z.string().trim().min(1).max(200),url:z.string().max(1024),steps:stepList,existingCheckId:id.optional()});
const draftMapping=z.strictObject({sourceKey:id,outputVariable:token,targetKey:id,targetVariable:token,required:z.boolean(),expectedType:z.enum(['string','number','boolean','json','null']).optional()});
const apiImportLiteral=z.union([z.string().max(2000),z.number().finite(),z.boolean()]);
const apiImportBusinessAssertion=z.union([
 z.strictObject({type:z.literal('jsonPathExists'),path:z.string().min(1).max(256)}),
 z.strictObject({type:z.enum(['jsonPathEquals','jsonPathContains']),path:z.string().min(1).max(256),expected:apiImportLiteral}),
 z.strictObject({type:z.literal('jsonPathType'),path:z.string().min(1).max(256),expectedType:z.enum(['string','number','boolean','object','array','null'])}),
 z.strictObject({type:z.literal('jsonArrayLength'),path:z.string().min(1).max(256),expected:z.number().int().nonnegative()}),
 z.strictObject({type:z.enum(['textContains','textEquals']),expected:z.string().max(2000)})
]);
const apiImportCapture=z.strictObject({source:z.literal('jsonPath'),path:z.string().min(1).max(256),saveAs:token});
const apiImportSelection=z.strictObject({key:id,operationId:id,name:z.string().min(1).max(200),expectedStatus:z.number().int().min(100).max(599),assertSchema:z.boolean(),assertions:z.array(apiImportBusinessAssertion).max(20),captures:z.array(apiImportCapture).max(10)});
export const importedWorkflowRequestSchema=z.strictObject({kind:z.literal('IMPORT_API_WORKFLOW'),name:z.string().trim().min(1).max(200),previewId:id,version:z.string().regex(/^[a-f0-9]{64}$/),selections:z.array(apiImportSelection).min(1).max(8),existingChecks:z.array(z.strictObject({key:id,checkId:id})).max(4),sqlChecks:z.array(z.strictObject({key:id,name:z.string().trim().min(1).max(200),connectionName:z.string().min(1).max(128),sql:z.string().min(1).max(4000),parameters:z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,80}$/),z.union([z.string().max(1024),z.number(),z.boolean(),z.null()])),assertion:z.union([z.strictObject({type:z.literal('rowCountEquals'),expected:z.string().regex(/^\d{1,8}$/)}),z.strictObject({type:z.literal('rowCountGreaterThan'),expected:z.string().regex(/^\d{1,8}$/)}),z.strictObject({type:z.literal('notEmpty')})])})).max(4),mappings:z.array(draftMapping).max(30)});
export type ImportedWorkflowRequest=z.infer<typeof importedWorkflowRequestSchema>;

const draftIndex=z.number().int().min(0).max(39);
const draftPatch=z.strictObject({selector:z.string().min(1).max(256).optional(),value:z.string().max(2000).optional(),expected:z.string().max(2000).optional(),options:z.strictObject({exact:z.boolean().optional(),timeout:z.number().int().min(100).max(30000).optional(),nth:z.number().int().nonnegative().optional()}).optional()});
export const draftEditSchema=z.discriminatedUnion('kind',[
 z.strictObject({kind:z.literal('APPEND'),steps:stepList}),
 z.strictObject({kind:z.literal('INSERT'),index:draftIndex,steps:stepList}),
 z.strictObject({kind:z.literal('MOVE'),from:draftIndex,to:draftIndex}),
 z.strictObject({kind:z.literal('REMOVE'),index:draftIndex}),
 z.strictObject({kind:z.literal('PATCH'),index:draftIndex,patch:draftPatch})
]);
export const genericOperationSchema=z.discriminatedUnion('kind',[
 failureAnalysisOperation,failureTrendsOperation,issueDraftOperation,monitorOperation,
 z.strictObject({kind:z.literal('ANSWER'),answer:z.string().trim().min(1).max(1500)}),
 z.strictObject({kind:z.literal('VIEW_CHECK'),checkId:id}),
 z.strictObject({kind:z.literal('DISCOVER'),authenticated:z.literal(true).optional(),url:z.string().min(1).max(1024),run:z.boolean(),checkId:id.optional(),insertAt:draftIndex.optional(),referenceTaskId:id.optional(),referenceStepIndex:draftIndex.optional()}),
 z.strictObject({kind:z.literal('DISCOVERY_EDIT'),authenticated:z.literal(true).optional(),checkId:id,insertAt:draftIndex,steps:stepList}),
 z.strictObject({kind:z.literal('CREATE_DRAFT'),name:z.string().trim().min(1).max(200),url:z.string().max(1024),steps:z.array(StepSchema).max(40)}),
 z.strictObject({kind:z.literal('EDIT_DRAFT'),checkId:id,edits:z.array(draftEditSchema).min(1).max(20)}),
  z.strictObject({kind:z.literal('CREATE_WORKFLOW'),name:z.string().trim().min(1).max(200),checks:z.array(draftCheck).min(1).max(8),mappings:z.array(draftMapping).max(30),run:z.boolean(),passive:z.boolean(),schedule:draftSchedule.optional(),browserRequests,importSource:z.strictObject({input:importedWorkflowRequestSchema,binding:z.string().regex(/^[a-f0-9]{64}$/)}).optional()}),
  z.strictObject({kind:z.literal('CREATE_SUITE'),name:z.string().trim().min(1).max(200),checkIds:z.array(id).min(1).max(20),mappings:z.array(z.strictObject({sourceCheckId:id,outputVariable:token,targetCheckId:id,targetVariable:token,required:z.boolean(),expectedType:z.enum(['string','number','boolean','json','null']).optional()})).max(30),run:z.boolean(),passive:z.boolean(),browserRequests}),
  z.strictObject({kind:z.literal('CREATE_SCHEDULE'),...draftSchedule.shape,testId:id.optional(),suiteId:id.optional()}),
  z.strictObject({kind:z.literal('CLARIFY'),question:z.string().trim().min(1).max(500)}),
  z.strictObject({kind:z.literal('CREATE_CHECK'),name:z.string().trim().min(1).max(200),url:z.string().max(1024),steps:stepList,run:z.boolean(),passive:z.boolean(),browserRequests}),
  z.strictObject({kind:z.literal('EDIT_CHECK'),checkId:id,appendSteps:stepList.optional(),name:z.string().trim().min(1).max(200).optional(),httpAssertions:z.array(z.strictObject({stepIndex:z.number().int().nonnegative().max(999),assertions:z.array(httpAssertion).min(1).max(20)})).min(1).max(20).optional(),replaceHttpAssertion:replacementHttpAssertion.optional(),run:z.boolean(),passive:z.boolean(),browserRequests,dataCaseIndex}),
  z.strictObject({kind:z.literal('RUN_CHECK'),checkId:id,dataCaseIndex,passive:z.boolean(),browserRequests}),
  z.strictObject({kind:z.literal('RUN_SUITE'),suiteId:id,passive:z.boolean(),browserRequests,nativeSideEffects:z.enum(['READ_ONLY','SYNTHETIC_ISOLATED']).optional()}),
  z.strictObject({kind:z.literal('RESCHEDULE'),scheduleId:id,cron:z.string().min(1).max(100),timezone:z.string().min(1).max(100).optional()}),
  z.strictObject({kind:z.literal('HISTORY'),hours:z.number().int().min(1).max(720),status:z.enum(['FAILED','PASSED','ALL']),checkId:id.optional()}),
  z.strictObject({kind:z.literal('COMPARE_RUNS'),runIds:z.tuple([id,id])}),
  z.strictObject({kind:z.literal('USES_VARIABLE'),variableName:token}),
  z.strictObject({kind:z.literal('PASSIVE_ANALYSIS'),endpointIds:z.array(id).min(1).max(30),ruleIds:z.array(id).min(1).max(30),runId:id.optional()}),
  z.strictObject({kind:z.literal('UNTESTED_ENDPOINTS')}),
]);
export type GenericOperation=z.infer<typeof genericOperationSchema>;
export const genericWorkflowSchema=z.strictObject({kind:z.literal('GENERIC'),targetCheckId:id.optional()});
export const genericModelSchema=z.strictObject({operationJson:z.string().min(2).max(30000),explanation:z.string().min(1).max(500)});
const digest=z.string().regex(/^[a-f0-9]{64}$/);
export const genericPlanSchema=z.strictObject({
  targetUrl:z.string().max(1024),expectedStatus:z.literal(200),checkId:z.null(),timeoutMs:z.number().int().min(100).max(30000),
  explanation:z.string().max(500),operation:genericOperationSchema,binding:digest,
  details:z.record(z.string(),z.unknown()),
  steps:z.array(z.strictObject({kind:z.enum(['PREPARE','EXECUTE','REPORT']),title:z.string().max(160)})).length(3)
});
export type GenericPlan=z.infer<typeof genericPlanSchema>;
export const isGenericWorkflow=(workflow:unknown):boolean=>genericWorkflowSchema.safeParse(workflow).success;
export const isGenericPlan=(plan:unknown):plan is GenericPlan=>!!plan&&typeof plan==='object'&&'operation' in plan;
const stable=(value:unknown):unknown=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'&&!(value instanceof Date)
  ?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,v])=>[key,stable(v)])):value;
export const genericDigest=(value:unknown)=>createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
export const genericEqual=(a:unknown,b:unknown)=>genericDigest(a)===genericDigest(b);
export const genericModelContract=()=>{
 // Server-only metadata is not part of the model's operation surface.
 const shape=z.toJSONSchema(genericOperationSchema);
 const remove=new Set(['nativeSideEffects','importSource','existingCheckId']);
 const visit=(v:unknown)=>{if(!v||typeof v!=='object')return;if(Array.isArray(v)){v.forEach(visit);return;}const o=v as Record<string,unknown>;if(o.properties&&typeof o.properties==='object'&&!Array.isArray(o.properties)){for(const key of remove)delete (o.properties as Record<string,unknown>)[key];if(Array.isArray(o.required))o.required=o.required.filter(x=>typeof x!=='string'||!remove.has(x));}Object.values(o).forEach(visit);};
 visit(shape);return JSON.stringify(shape);
};
/** Semantics are taken from the ordinary Browser Runner rather than inferred
 * from action names. In particular numeric text and element counts differ. */
export const genericAssertionSemantics=[
  'Browser assertText compares the displayed text content of the selected element. Set expected to a string, including numeric display text; options.exact=true means exact text, options.exact=false (or omit) means contains text.',
  'Browser assertCount counts matching DOM elements, not the numerical text, value, badge or total displayed in one element. Use assertCount only when the user explicitly specifies the number of matching elements.',
  'When the user says a selector contains a word or number, choose assertText with expected equal to that word or number as a string. Never infer assertCount merely from a numeric expected value or selector name.',
  'Use assertValue for the value of an input/control, assertVisible for visibility, and assertChecked for checked state. Preserve each requested expected value exactly; do not substitute a different assertion that would pass for another reason.',
  'HTTP statusEquals expected is an integer; jsonPathEquals expected preserves the requested JSON type; textContains expected is a string.'
].join(' ');

// A schedule for an existing Suite is not a request to create a Suite.
export function isPrimaryScheduleRequest(prompt:string){
 const text=prompt.trim();
 return /^(?:(?:create|add|set up|make)\s+(?:(?:a|an|new|daily|weekly|recurring)\s+){0,4}schedule\b|schedule\s+(?=.*(?:daily|weekly|every|at\s+[0-9]))|(?:создай|создать|добавь|установи)\s+(?:(?:новое|ежедневное|еженедельное|регулярное)\s+){0,4}расписани[\p{L}]*|запланируй(?:\s|$))/iu.test(text);
}
export const isNetworkOperation=(op:GenericOperation)=>op.kind==='DISCOVER'||op.kind==='RUN_CHECK'||op.kind==='RUN_SUITE'||((op.kind==='CREATE_CHECK'||op.kind==='EDIT_CHECK'||op.kind==='CREATE_WORKFLOW'||op.kind==='CREATE_SUITE')&&op.run);
export const needsScope=(op:GenericOperation)=>isNetworkOperation(op)||op.kind==='PASSIVE_ANALYSIS'||op.kind==='UNTESTED_ENDPOINTS'||op.kind==='CREATE_CHECK'||op.kind==='EDIT_CHECK'||op.kind==='CREATE_WORKFLOW'||op.kind==='CREATE_SUITE'||op.kind==='DISCOVERY_EDIT'||op.kind==='CREATE_MONITOR';
export function parseGenericModelOutput(raw:z.infer<typeof genericModelSchema>):{operation:GenericOperation,explanation:string}{
  try{
    const source=JSON.parse(raw.operationJson);
    const operation=genericOperationSchema.parse(source);
    if(isIntelligenceOperation(operation))throw Error(); // only the dedicated, grounded intelligence planner may author these
    if(operation.kind==='DISCOVER'||operation.kind==='DISCOVERY_EDIT'||operation.kind==='RUN_SUITE'&&operation.nativeSideEffects)throw Error();
    if(operation.kind==='EDIT_CHECK'&&operation.replaceHttpAssertion&&!replacementOnly(operation))throw Error();
    if(operation.kind==='CREATE_WORKFLOW'){
      if(operation.importSource||operation.checks.some(c=>c.existingCheckId))throw Error();
      if(new Set(operation.checks.map(c=>c.key)).size!==operation.checks.length||
        new Set(operation.checks.map(c=>c.name)).size!==operation.checks.length||
        operation.checks.reduce((n,c)=>n+c.steps.length,0)>100||(!operation.run&&operation.passive))throw Error();
    }
    if(operation.kind==='CREATE_SUITE'&&(new Set(operation.checkIds).size!==operation.checkIds.length||!operation.run&&operation.passive))throw Error();
    if(operation.kind==='CREATE_SCHEDULE'&&Boolean(operation.testId)===Boolean(operation.suiteId))throw Error();

    // Zod's shared Step schema strips unknown properties. Do not silently
    // transform model-defined steps or interpret unsupported instructions.
    if(!genericEqual(operation,source))throw Error();
    const explanation=safeWorkspaceText(raw.explanation,500);
    if(!explanation||!safeWorkspaceText(raw.operationJson,30000))throw Error();
    return {operation,explanation};
  }catch{throw new WorkspaceError(400,'INVALID_RESPONSE');}
}
export function genericDialogueTitle(firstRequest:string){
  const safe=safeWorkspaceText(firstRequest,2000)?.replace(/\s+/gu,' ').trim();
  if(!safe)return 'AI Workspace';
  if(safe.length<=100)return safe;
  return safe.slice(0,97).replace(/[\uD800-\uDBFF]$/u,'')+'…';
}
/** A small conservative intent reconciliation for an independently optional
 * passive-only report. It is not a scenario classifier, never adds a network
 * step, and does not infer a positive request from a bare keyword. */
export function genericPassiveIntent(prompt:string):'REQUESTED'|'DECLINED'|'AMBIGUOUS'|'UNSPECIFIED'{
  const flags=new Set<string>();
  for(const clause of prompt.toLocaleLowerCase().split(/[.!?;\n]/u)){
    const phrases=[...clause.matchAll(/пассивн[\p{L}]*\s+(?:(?:security|сетев[\p{L}]*|безопасност[\p{L}]*)[-\s]+){0,2}(?:анализ[\p{L}]*|провер[\p{L}]*|оценк[\p{L}]*)|passive\s+(?:(?:security|network)\s+)?(?:analysis|checks?|assessment)/gu)];
    for(const found of phrases){
      const prefix=clause.slice(0,found.index),near=prefix.slice(-160);
      const negative=/(?:^|\s)(?:не|без|нет|without|no|never|don't|do not|not)\s+(?:[\p{L}'-]+\s+){0,5}$/u.test(near);
      const positive=/(?:^|[\s,])(?:покаж[\p{L}]*|выполн[\p{L}]*|сдела[\p{L}]*|добав[\p{L}]*|провед[\p{L}]*|включ[\p{L}]*|запуст[\p{L}]*|нужно|нужен|хочу|требуется|show|include|perform|run|add|need|want|with)(?:$|\s)/u.test(near);
      const negationAnywhere=/(?:^|[\s,])(?:не|без|нет|without|no|never|don't|do not|not)(?:$|\s)/u.test(near);
      flags.add(negative?'DECLINED':positive&&!negationAnywhere?'REQUESTED':'AMBIGUOUS');
    }
  }
  return !flags.size?'UNSPECIFIED':flags.size===1?[...flags][0] as 'REQUESTED'|'DECLINED'|'AMBIGUOUS':'AMBIGUOUS';
}
export function reconcileGenericPassiveIntent(operation:GenericOperation,prompt:string,language:string):{operation:GenericOperation,note?:string}{
  if(operation.kind==='CLARIFY')return {operation};
  const intent=genericPassiveIntent(prompt);
  const requested='passive' in operation&&operation.passive||operation.kind==='PASSIVE_ANALYSIS';
  if(intent==='REQUESTED'&&'passive' in operation&&isNetworkOperation(operation)&&!operation.passive){
    return {operation:{...operation,passive:true},note:language==='ru'?'Явно запрошенный пассивный анализ сохранён в плане; новых сетевых запросов он не добавляет.':'Explicitly requested passive analysis is preserved; it adds no network requests.'};
  }
  if(intent==='REQUESTED'&&(!requested||operation.kind!=='PASSIVE_ANALYSIS'&&!isNetworkOperation(operation))||requested&&(intent==='DECLINED'||intent==='AMBIGUOUS'||intent==='UNSPECIFIED')){
    const question=language==='ru'?'Нужно ли включить пассивный анализ сохранённых наблюдений в этот план? Уточните, для какого запуска или эндпоинта.':'Should this plan include passive analysis of stored observations? Specify the run or endpoint.';
    return {operation:{kind:'CLARIFY',question},note:question};
  }
  return {operation};
}
export function normalizeGenericPrompt(raw:string){
  const prompt=safeWorkspaceText(raw,2000);
  if(!prompt)throw new WorkspaceError(400,'INVALID_PROMPT');
  return prompt;
}
/** Only the existing literal CSS selector form is admitted. No recorder
 * page.* expression reaches the ordinary evaluator from a generic task.
 * Runtime variable substitutions are rechecked with this same predicate. */
// Playwright's built-in selector engines, NOT JavaScript expressions. Exact
// single visible labels from the human request support natural QA tasks
// without asking for CSS. Forbid chaining, escapes, delimiters and arbitrary
// selector-engine grammar. The actual Runner still checks uniqueness.
export function genericSemanticLabel(value:string){
  const found=/^(?:role=(?:button|link|heading|checkbox|radio|textbox|searchbox|combobox|tab|menuitem|status)\[name=(?:"([^"\\\r\n\[\]{}<>;]{1,120})"|'([^'\\\r\n\[\]{}<>;]{1,120})')\]|text=(?:"([^"\\\r\n\[\]{}<>;]{1,120})"|'([^'\\\r\n\[\]{}<>;]{1,120})'))$/u.exec(value);
  // Exact human-described placeholder is a single literal CSS attribute,
  // not a generalized selector engine or arbitrary CSS. Unicode is allowed in the literal.
  const placeholder=/^input\[placeholder="([^"\\\r\n\[\]{}<>;]{1,120})"\]$/u.exec(value);
  const label=found?found.slice(1).find(x=>x!==undefined)??null:placeholder?.[1]??null;
  return label&&label.trim()===label&&safeWorkspaceText(label,120)&&!label.startsWith('/')?label:null;
}
export function genericSafeLocator(value:string){
  if(isSmartLocator(value))return Boolean(parseSmartLocator(value));
  if(genericSemanticLabel(value))return true;
  return value.length>0&&value.length<=256&&value.trim()===value&&!value.includes('>>')&&!/^[A-Za-z_-][A-Za-z0-9_-]*\s*=/.test(value)&&!/^page\d*\./i.test(value)&&!/[;{}\\\r\n`]/.test(value)&&
    !/\b(?:javascript|xpath|text|role|internal|react|vue|nth|visible)\s*=/i.test(value)&&
    // Plain CSS subset. Attribute values and ordinary combinators allowed.
    /^[a-zA-Z0-9_#.*:>+~\-\s\[\]="'^$|(),]+$/.test(value);
}
/** Existing Check execution is unchanged; only NEW model-authored locator
 * fields must be grounded in explicit user text from this dialogue. */
export function genericAuthoredLocatorsGrounded(steps:readonly Step[],humanRequests:readonly string[]){
  const sources=humanRequests.join('\n').normalize('NFC');
  const normalized=sources.toLocaleLowerCase();
  return steps.flatMap(s=>[s.selector,...(s.selectorCandidates??[])]).filter((x):x is string=>typeof x==='string').every(selector=>{
    if(isSmartLocator(selector)||!genericSafeLocator(selector))return false;
    const label=genericSemanticLabel(selector);
    return label?normalized.includes(label.normalize('NFC').toLocaleLowerCase()):sources.includes(selector);
  });
}
export function genericScopedUrl(raw:string,origins:readonly string[],template=false){
  try{
    if(raw.length>8192||/[\u0000-\u0020\u007f\\]/.test(raw))throw Error();
    const value=template?raw.replace(/\{\{[A-Z][A-Z0-9_]{0,99}\}\}/g,'wt-variable'):raw;
    if(template&&/^https?:\/\/[^/?#]*\{\{/i.test(raw))throw Error();
    if(/[{}]/.test(value))throw Error();
    const origin=exactOrigin(value);
    const parsed=new URL(value);
    if(parsed.username||parsed.password||!origins.includes(origin))throw Error();
    return parsed;
  }catch{throw new WorkspaceError(403,'SCOPE_DENIED');}
}
/** Model-authored and Workspace-executed SQL is a bounded read query;
 * the normal Runner still validates its dialect and transaction. Reject
 * side-effecting or unclassified function calls and polling in this MVP. */
export function genericReadOnlySql(sql:string){
  if(!/^\s*SELECT\b/i.test(sql)||/;|--|\/\*|["`]\s*\(/.test(sql))return false;
  const allowed=new Set(['COUNT','SUM','AVG','MIN','MAX','COALESCE','NULLIF','CAST','LOWER','UPPER','TRIM','ROUND','ABS','LENGTH','IN','EXISTS','FROM','AS','OVER','FILTER','VALUES','SELECT','WHERE','AND','OR','NOT']);
  return [...sql.matchAll(/([A-Za-z_][A-Za-z0-9_$.]*)\s*\(/g)].every(m=>allowed.has(m[1].toUpperCase()));
}
export function validateGenericSteps(input:unknown,origins:readonly string[],timeout:number){
  const steps=stepList.parse(input) as Step[];
  if(!genericEqual(steps,input))throw new WorkspaceError(400,'INVALID_RESPONSE');
  for(const step of steps){
    if(step.action==='sharedBlockRef')continue;
    if(validateStepRequirements(step))throw new WorkspaceError(400,'INVALID_RESPONSE');
    if(step.action==='assertCount'&&(!/^\d+$/.test(step.expected??'')||!Number.isSafeInteger(Number(step.expected))))throw new WorkspaceError(400,'INVALID_RESPONSE');
    if(step.selector&&!genericSafeLocator(step.selector))throw new WorkspaceError(400,'INVALID_RESPONSE');
    if(isSmartLocator(step.selector)&&(step.options?.nth!==undefined||step.selectorCandidates?.length)||step.selectorCandidates?.some(isSmartLocator))throw new WorkspaceError(400,'INVALID_RESPONSE');
    if(step.selectorCandidates?.some(x=>!genericSafeLocator(x)))throw new WorkspaceError(400,'INVALID_RESPONSE');
    if(step.options?.timeout!==undefined&&step.options.timeout>timeout)throw new WorkspaceError(400,'LIMIT');
    if(step.action==='goto')genericScopedUrl(step.value!,origins,true);
    if(step.action==='httpRequest'){
      genericScopedUrl(step.http!.url,origins,true);
      if(step.http!.timeoutMs!==undefined&&step.http!.timeoutMs>timeout)throw new WorkspaceError(400,'LIMIT');
    }
    if(step.sql&&(/[{}]/.test(step.sql)||!genericReadOnlySql(step.sql)||step.waitForResult))throw new WorkspaceError(400,'INVALID_RESPONSE'); // SQL variables are bound parameters only.
  }
  return steps;
}
type EditCheckOperation=Extract<GenericOperation,{kind:'EDIT_CHECK'}>;
const replaceableAssertions=new Set(['statusEquals','responseTimeLessThan','headerEquals','headerContains','jsonPathEquals','jsonPathContains','jsonArrayLength','textContains','textEquals']);
function replacementOnly(op:EditCheckOperation){
  return !op.run&&!op.passive&&op.name===undefined&&op.appendSteps===undefined&&op.httpAssertions===undefined&&op.browserRequests===undefined&&op.dataCaseIndex===undefined;
}
export function isHttpAssertionReplacementIntent(prompt:string){
  return /(?:^|\s)(?:измени(?:ть)?|замени(?:ть)?|поменяй|обнови|поправь|change|replace|update|set)(?:\s|$)/iu.test(prompt)
    && /assertion|ассер[тц]|утверждени|ожидаем|expected|статус|status|json\s*path|\$\.|stepIndex|assertionIndex/iu.test(prompt);
}
const replacementLiteral = /(?:^|\s)(?:на(?:\s+(?:значение|число))?|to(?:\s+value)?|expected\s*=)\s*(-?\d+(?:\.\d+)?|true|false|"[^"\r\n]{1,2000}"|'[^'\r\n]{1,2000}'|«[^»\r\n]{1,2000}»)\s*[.!?]?$/iu;
function typedLiteral(raw:string):string|number|boolean|null {
  if(raw==='true'||raw==='false')return raw==='true';
  if(/^[-]?\d+(?:\.\d+)?$/.test(raw)){const n=Number(raw);return Number.isFinite(n)?n:null;}
  if(/^"[^"\r\n]+"$|^'[^'\r\n]+'$|^«[^»\r\n]+»$/u.test(raw))return raw.slice(1,-1);
  return null;
}
/** Local, narrow authoring command. The new value and target must be explicit in the current request, never taken from failure history. */
export function explicitHttpAssertionReplacement(prompt:string,original:Step[]):HttpAssertionReplacement|null {
  if(!safeWorkspaceText(prompt,2000)||!isHttpAssertionReplacementIntent(prompt))return null;
  // Approval can change a requirement, but a healing request cannot rewrite it.
  if(/(?:heal(?:ing)?|self[- ]?healing|make.+pass|fix.+pass|почини|починить|самовосстанов|чтобы.+прош[её]л)/iu.test(prompt))return null;
  const text=prompt.trim().replace(/\s*[,.;]?\s*(?:без запуска|не запускай(?:те)?(?: проверку| тест)?|do not run(?: the check)?|without running)[.!?]?$/iu,'');
  if(/(?:^|\s)(?:запусти(?:ть)?|выполни(?:ть)?|run|execute|launch)(?:\s|$)/iu.test(text))return null;
  const tail=replacementLiteral.exec(text);if(!tail||tail.index===undefined)return null;
  const expected=typedLiteral(tail[1]);if(expected===null||typeof expected==='string'&&!safeWorkspaceText(expected,2000))return null;
  const targetText=text.slice(0,tail.index);
  const candidates=original.flatMap((step,stepIndex)=>step.action==='httpRequest'?(step.http?.assertions??[]).flatMap((a,assertionIndex)=>replaceableAssertions.has(a.type)&&'expected'in a&&!Array.isArray(a.expected)?[{stepIndex,assertionIndex,assertion:a}]:[]):[]);
  const zeroStep=/\bstepIndex\s*[:=]\s*(\d+)\b/iu.exec(targetText),zeroAssertion=/\bassertionIndex\s*[:=]\s*(\d+)\b/iu.exec(targetText);
  const oneStep=/(?:^|\s)(?:шаг(?:е|а|у)?|step)\s*(\d+)\b/iu.exec(targetText),oneAssertion=/(?:^|\s)(?:assertion|ассер[тц][\p{L}]*|утверждени[\p{L}]*|проверку)\s*(\d+)\b/iu.exec(targetText);
  if((targetText.match(/\bstepIndex\s*[:=]\s*\d+\b/giu)??[]).length>1||(targetText.match(/\bassertionIndex\s*[:=]\s*\d+\b/giu)??[]).length>1||(targetText.match(/(?:^|\s)(?:шаг(?:е|а|у)?|step)\s*\d+\b/giu)??[]).length>1||(targetText.match(/(?:^|\s)(?:assertion|ассер[тц][\p{L}]*|утверждени[\p{L}]*|проверку)\s*\d+\b/giu)??[]).length>1)return null;
  const paths=[...targetText.matchAll(/\$(?:\.[A-Za-z_][A-Za-z0-9_-]*|\[\d+\])+/g)].map(m=>m[0]);
  const old=/(?:^|\s)(?:с|из|from)\s+(-?\d+(?:\.\d+)?|true|false|"[^"\r\n]{1,2000}"|'[^'\r\n]{1,2000}'|«[^»\r\n]{1,2000}»)\s*$/iu.exec(targetText);
  let matches=candidates;
  if(zeroStep||zeroAssertion||oneStep||oneAssertion){
    if(zeroStep&&zeroAssertion&&!oneStep&&!oneAssertion)matches=matches.filter(c=>c.stepIndex===Number(zeroStep[1])&&c.assertionIndex===Number(zeroAssertion[1]));
    else if(oneStep&&oneAssertion&&!zeroStep&&!zeroAssertion)matches=matches.filter(c=>c.stepIndex===Number(oneStep[1])-1&&c.assertionIndex===Number(oneAssertion[1])-1);
    else return null;
  }else if(paths.length===1)matches=matches.filter(c=>'path'in c.assertion&&c.assertion.path===paths[0]);
  else if(paths.length>1)return null;
  else if(/(?:statusEquals|\bstatus\b|статус)/iu.test(targetText))matches=matches.filter(c=>c.assertion.type==='statusEquals');
  else {
      if(old){const prior=typedLiteral(old[1]);matches=matches.filter(c=>'expected'in c.assertion&&c.assertion.expected===prior);}
      else matches=matches.filter(c=>'path'in c.assertion&&typeof c.assertion.path==='string'&&c.assertion.path.split('.').at(-1)?.match(/^[A-Za-z_][A-Za-z0-9_]*$/)&&new RegExp(`(?:^|[^A-Za-z0-9_])${c.assertion.path.split('.').at(-1)}(?:$|[^A-Za-z0-9_])`,'i').test(targetText));
  }
  if(matches.length!==1||paths.length>1)return null;
  const target=matches[0];
  if(!('expected'in target.assertion)||target.assertion.expected===expected)return null;
  if(paths.length===1&&(!('path'in target.assertion)||target.assertion.path!==paths[0]))return null;
  if(!paths.length&&/(?:statusEquals|\bstatus\b|статус)/iu.test(targetText)&&target.assertion.type!=='statusEquals')return null;
  if(old&&target.assertion.expected!==typedLiteral(old[1]))return null;
  const targetLabel='path'in target.assertion?target.assertion.path:'name'in target.assertion?target.assertion.name:'';
  if(/password|passwd|secret|token|authorization|cookie|credential|api[-_]?key/i.test(targetLabel)&&!(typeof expected==='string'&&/^\{\{[A-Z][A-Z0-9_]*\}\}$/.test(expected)))return null;
  // The replacement cannot change the assertion type, path/name, or any other requirement.
  const proposed:Step=structuredClone(original[target.stepIndex]);
  proposed.http!.assertions![target.assertionIndex]={...target.assertion,expected} as NonNullable<NonNullable<Step['http']>['assertions']>[number];
  if(!StepSchema.safeParse(proposed).success)return null;
  return {stepIndex:target.stepIndex,assertionIndex:target.assertionIndex,expected};
}

export function applyGenericEdit(original:Step[],op:EditCheckOperation,requestText=''):Step[]{
  const copy=structuredClone(original);
  if(op.replaceHttpAssertion){
    if(!replacementOnly(op))throw new WorkspaceError(400,'INVALID_RESPONSE');
    const verified=explicitHttpAssertionReplacement(requestText,original);
    if(!verified||!genericEqual(verified,op.replaceHttpAssertion))throw new WorkspaceError(400,'INVALID_RESPONSE');
    const target=copy[verified.stepIndex].http!.assertions![verified.assertionIndex];
    copy[verified.stepIndex].http!.assertions![verified.assertionIndex]={...target,expected:verified.expected} as NonNullable<NonNullable<Step['http']>['assertions']>[number];
    return copy;
  }
  const seen=new Set<number>();
  for(const change of op.httpAssertions??[]){
    const step=copy[change.stepIndex];
    if(seen.has(change.stepIndex)||!step||step.action!=='httpRequest'||!step.http)throw new WorkspaceError(400,'INVALID_RESPONSE');
    seen.add(change.stepIndex);
    step.http.assertions=[...(step.http.assertions??[]),...change.assertions];
  }
  if(op.appendSteps)copy.push(...op.appendSteps as Step[]);
  if(!op.name&&!op.appendSteps&&!op.httpAssertions)throw new WorkspaceError(400,'INVALID_RESPONSE');
  return copy;
}

// Authored static paths may contain confidential literal identifiers. The
// provider's inventory must not reuse authored templates or raw path segments.
export function genericAiEndpoint(row:{id:string,origin:string,method:string,path:string}){
  try{return {id:row.id,...normalizeObservedEndpoint({origin:row.origin,method:row.method,path:row.path},[])};}
  catch{return null;}
}

/** Bounded same-dialogue continuation. Send prior prompt/question text
 * only when already submitted to this same exact provider revision and
 * destination. Other revisions/providers get only typed statuses/IDs.
 * Never send historical report payloads, Check step values, artifacts or
 * raw model output. Object IDs are merely context, not authorization. */
export function genericDialogueProjection(row:Pick<AiWorkspaceTask,'id'|'status'|'prompt'|'providerId'|'providerRevision'|'destination'|'modelCalls'|'plan'|'checkId'|'runId'|'suiteId'|'suiteRunId'|'scheduleId'|'steps'>,provider:Pick<AiProvider,'id'|'revision'|'baseUrl'>,verifiedSuccessfulRun=false){
  const same=row.modelCalls>0&&row.providerId===provider.id&&row.providerRevision===provider.revision&&row.destination===provider.baseUrl;
  const parsed=genericPlanSchema.safeParse(row.plan);
  const operation=parsed.success?parsed.data.operation:undefined;
  const prep=Array.isArray(row.steps)?row.steps.find(x=>x&&typeof x==='object'&&!Array.isArray(x)&&x.kind==='PREPARE'):null;
  const result=prep&&typeof prep==='object'&&!Array.isArray(prep)&&prep.result&&typeof prep.result==='object'&&!Array.isArray(prep.result)?prep.result:null;
  const createdCheckIds=result&&Array.isArray(result.checkIds)?result.checkIds.filter((x):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)).slice(0,8):[];
  // The planner can reuse exact semantic evidence from an earlier approved,
  // actually passed owned Run. No raw Check definitions, DOM, expectations,
  // inputs, generated values, arbitrary CSS, secrets or output artifacts.
  // This is historical evidence for the same human-supplied label/page, not
  // a guarantee about the current target or permission to skip confirmation.
  const successfulSemanticActions:Array<{checkId:string,action:string,selector:string,pageUrl?:string}>=[];
  const request=same?safeWorkspaceText(row.prompt,2000)??'':'';
  if(same&&verifiedSuccessfulRun&&row.status==='SUCCEEDED'&&row.runId&&request){
    const checks=operation?.kind==='CREATE_CHECK'&&operation.run&&row.checkId?[{id:row.checkId,steps:operation.steps}]:
      operation?.kind==='CREATE_WORKFLOW'&&operation.run&&createdCheckIds.length===operation.checks.length?
        operation.checks.map((c,index)=>({id:createdCheckIds[index],steps:c.steps})):[];
    for(const check of checks){
      let pageUrl:string|undefined;
      for(const step of check.steps){
        if(step.action==='goto'){
          pageUrl=undefined;
          try{const u=new URL(step.value??'');if(['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&!u.search&&!u.hash&&
            typeof step.value==='string'&&request.includes(step.value)&&safeWorkspaceText(step.value,512))pageUrl=step.value;}catch{}
        }
        if(!step.selector||step.secret||!['click','assertVisible','assertHidden','waitForSelector','assertText','assertValue','assertChecked'].includes(step.action))continue;
        const label=genericSemanticLabel(step.selector);
        if(!label||/password|passwd|secret|token|key|credential|auth|cookie|session|email|phone|otp|private/i.test(label)||
          !genericAuthoredLocatorsGrounded([{action:step.action,selector:step.selector}],[request]))continue;
        // Never project a selector without the actual explicitly named
        // human page; this prevents cross-page label collisions.
        if(!pageUrl)continue;
        successfulSemanticActions.push({checkId:check.id,action:step.action,selector:step.selector,pageUrl});
        if(successfulSemanticActions.length>=12)break;
      }
      if(successfulSemanticActions.length>=12)break;
    }
  }
  return {taskId:row.id,status:row.status,operation:operation?.kind??null,checkId:row.checkId,runId:row.runId,suiteId:row.suiteId,suiteRunId:row.suiteRunId,scheduleId:row.scheduleId,createdCheckIds,
    ...(same?{request:request.slice(0,800),...(operation?.kind==='CLARIFY'?{question:safeWorkspaceText(operation.question,500)??null}:{}),
      ...(successfulSemanticActions.length?{successfulSemanticActions}:{})}:{})};
}

export function compoundReferenceConfig(op:Extract<GenericOperation,{kind:'CREATE_WORKFLOW'}>,ids:Record<string,string>) {
  if(new Set(op.checks.map(c=>c.key)).size!==op.checks.length||
    new Set(op.checks.map(c=>c.name)).size!==op.checks.length||
    op.checks.reduce((n,c)=>n+c.steps.length,0)>100||(!op.run&&op.passive))throw new WorkspaceError(400,'INVALID_RESPONSE');
  const get=(key:string)=>Object.prototype.hasOwnProperty.call(ids,key)?ids[key]:undefined;
  const order=op.checks.map(c=>get(c.key));
  if(order.some(x=>!x)||new Set(order).size!==order.length)throw new WorkspaceError(400,'INVALID_RESPONSE');
  const orderIndex=new Map(order.map((item,index)=>[item,index]));
  const targets=new Set<string>();
  const mappings=op.mappings.map(m=>{
    const sourceTestId=get(m.sourceKey),targetTestId=get(m.targetKey);
    if(!sourceTestId||!targetTestId||orderIndex.get(sourceTestId)!>=orderIndex.get(targetTestId)!)throw new WorkspaceError(400,'INVALID_RESPONSE');
    const targetKey=targetTestId+':'+m.targetVariable;if(targets.has(targetKey))throw new WorkspaceError(400,'INVALID_RESPONSE');targets.add(targetKey);
    return {sourceTestId,targetTestId,outputVariable:m.outputVariable,targetVariable:m.targetVariable,required:m.required,...(m.expectedType?{expectedType:m.expectedType}:{})};
  });
  const result={orderedTestIds:order as string[],mappings,dataCaseIndexes:{}};
  // A mapping must be consumed by the target, not merely declared as unused
  // metadata. Keep it a genuine ordinary variable handoff.
  for(const m of op.mappings){
    const target=op.checks.find(c=>c.key===m.targetKey)!;
    if(!JSON.stringify(target.steps).includes('{{'+m.targetVariable+'}}'))throw new WorkspaceError(400,'INVALID_RESPONSE');
  }
  return result;
}
