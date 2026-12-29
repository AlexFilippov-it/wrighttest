import {z} from 'zod';
// Keep operation schemas independent of generic workspace-policy initialization.
const safeWorkspaceText=(x:unknown,max:number):x is string=>typeof x==='string'&&x.length<=max&&!/[\u0000-\u001f\u007f]|\b(?:wts_|wtm_|sk-)[A-Za-z0-9_-]{12,}|\bBearer\s+[A-Za-z0-9_.-]{16,}|(?:password|passwd|secret|api[_-]?key|token|authorization|cookie)\s*[:=]\s*\S+/i.test(x);

const id=z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const hypothesis=z.enum(['APPLICATION_DEFECT','LOCATOR_CHANGE','TEST_DATA','ENVIRONMENT','CONNECTION','INSUFFICIENT_DATA']);
const nextAction=z.enum(['REVIEW_APPLICATION','REVIEW_LOCATOR','VERIFY_TEST_DATA','VERIFY_ENVIRONMENT','REVIEW_HISTORY','COLLECT_SAFE_EVIDENCE']);
/** The model may classify a hypothesis, never alter facts, assertions or issues. */
export const failureAnalysisOperation=z.strictObject({kind:z.literal('ANALYZE_FAILURE'),runId:id,hypothesis,nextAction});
export const failureTrendsOperation=z.strictObject({kind:z.literal('FAILURE_TRENDS'),days:z.literal(7),checkId:id.optional(),nextAction});
export const issueDraftOperation=z.strictObject({kind:z.literal('DRAFT_ISSUE'),runId:id});
export const monitorOperation=z.strictObject({kind:z.literal('CREATE_MONITOR'),name:z.string().trim().min(1).max(100),targetKind:z.enum(['check','suite']),targetId:id,intervalMinutes:z.number().int().refine(n=>[15,20,30,60,120,180,240,360,480,720,1440].includes(n)),timezone:z.string().min(1).max(100),failureThreshold:z.number().int().min(1).max(5),recoveryThreshold:z.number().int().min(1).max(5),destinationIds:z.array(id).max(10).refine(a=>new Set(a).size===a.length)});
export const intelligenceOperation=z.discriminatedUnion('kind',[failureAnalysisOperation,failureTrendsOperation,issueDraftOperation,monitorOperation]);
export type IntelligenceOperation=z.infer<typeof intelligenceOperation>;
export type IntelligenceKind=IntelligenceOperation['kind'];
export const isIntelligenceOperation=(op:{kind:string}):op is IntelligenceOperation=>['ANALYZE_FAILURE','FAILURE_TRENDS','DRAFT_ISSUE','CREATE_MONITOR'].includes(op.kind);
const lastFailure=/\b(?:last|latest|most recent)\s+(?:(?:failed|failing)\s+(?:run|check)|fail(?:ure)?|failed)\b|(?:последн[\p{L}]*\s+(?:падени[\p{L}]*|неуспешн[\p{L}]*\s+запуск[\p{L}]*|ошибк[\p{L}]*|fail))/iu;
const issue=/\b(?:draft|prepare|compose|preview)\s+(?:(?:an?|the|a new)\s+)?(?:issue|ticket|bug report)\b|(?:подготов[\p{L}]*|состав[\p{L}]*|создай|сделай)\s+(?:черновик\s+)?(?:issue|тикет|баг[- ]?репорт|задач[\p{L}]*)/iu;
const monitor=/^(?:(?:please|пожалуйста)\s+)?(?:create|prepare|set up|configure|add|draft|создай|подготовь|настрой|добавь|сделай|поставь)\b[^.!?\n]{0,100}\b(?:monitor(?:ing)?|мониторинг[\p{L}]*)\b/iu;
const trends=/(?:\b(?:repeated|recurring|frequent|most common|top)\s+(?:fail(?:ure)?s?|errors?)\b|(?:повтор[\p{L}]*|част[\p{L}]*|типичн[\p{L}]*)\s+(?:ошиб[\p{L}]*|падени[\p{L}]*|fail[\p{L}]*))/iu;
const week=/(?:\b(?:week|7\s+days)\b|(?:недел[\p{L}]*|7\s+дн[\p{L}]*))/iu;
export function intelligenceIntent(prompt:string,hasPriorFailure=false):IntelligenceKind|null{
 if(issue.test(prompt))return 'DRAFT_ISSUE';
 // Use Unicode-aware starts for Russian (JS \b treats Cyrillic as non-word).
 if(monitor.test(prompt)||/^(?:(?:пожалуйста)\s+)?(?:создай|подготовь|настрой|добавь|сделай|поставь)\s+[^.!?\n]{0,100}мониторинг[\p{L}]*(?=\s|$|[,.])/iu.test(prompt.trim()))return 'CREATE_MONITOR';
 if(trends.test(prompt)&&week.test(prompt))return 'FAILURE_TRENDS';
 if(lastFailure.test(prompt)||/(?:\b(?:analy[sz]e|diagnose|explain)\s+(?:the\s+)?(?:failed run|failure|fail)\b|(?:объясни|разбер[\p{L}]*|проанализируй)\s+(?:падени[\p{L}]*|неуспешн[\p{L}]*\s+запуск|fail))/iu.test(prompt)||hasPriorFailure&&/(?:last\s+(?:good|comparable|passing|pass)|последн[\p{L}]*\s+(?:успешн[\p{L}]*|сопоставим[\p{L}]*))/iu.test(prompt))return 'ANALYZE_FAILURE';
 return null;
}
export function explicitLastFailure(prompt:string){return lastFailure.test(prompt);}
const bad=()=>new Error('INVALID_RESPONSE');
/** Whole-token identifier or exact quoted/display name, no substring selection. */
export function hasExactReference(prompt:string,value:string){
 if(!value||!safeWorkspaceText(value,200))return false;
 const esc=value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');return new RegExp('(?:^|[^\\p{L}\\p{N}_-])'+esc+'(?=$|[^\\p{L}\\p{N}_-])','iu').test(prompt);
}
/** Explicit named/ID references must never silently become environment-wide latest. */
export function explicitCheckReference(prompt:string):{requested:boolean;id?:string;name?:string;ambiguous?:boolean}{
 const quoted=[...prompt.matchAll(/(?:\b(?:check|test)\b|провер[\p{L}]*)\s+(?:"([^"\r\n]{1,200})"|«([^»\r\n]{1,200})»|'([^'\r\n]{1,200})')/giu)].map(m=>m[1]??m[2]??m[3]);
 const ids=[...prompt.matchAll(/(?:\b(?:check|test)\s+(?:id\s*[:=]?\s*)?|ID\s+проверки\s*[:=]?\s*)([A-Za-z0-9_-]{16,128})(?=$|[^A-Za-z0-9_-])/giu)].map(m=>m[1]);
 if(quoted.length+ids.length>1)return {requested:true,ambiguous:true};
 if(ids.length)return {requested:true,id:ids[0]};if(quoted.length)return {requested:true,name:quoted[0]};
 // A human explicitly says 'for Check X' but X may be outside the bounded
 // inventory; require an exact selected match rather than defaulting to latest.
 const named=/(?:\b(?:for|of|in|failure|fail)\s+(?:the\s+)?(?:check|test)\s+(?!history\b|runs?\b|results?\b|status\b|details?\b)|(?:для|по)\s+проверк[\p{L}]*\s+)[\p{L}\p{N}_-]/iu.test(prompt);
 return {requested:named};
}
export type MonitorChoice={id:string;name:string;kind:'check'|'suite'};
export type MonitorDestinationChoice={id:string;name:string};
export function monitorTarget(prompt:string,choices:MonitorChoice[],currentCheckId?:string){
 const explicit=choices.filter(x=>hasExactReference(prompt,x.id)||hasExactReference(prompt,x.name));
 if(explicit.length===1)return explicit[0];if(explicit.length>1)return null;
 if(/\b(?:this|current|selected|existing)\s+(?:check|test)\b|(?:эту|текущую|выбранную)\s+проверку/iu.test(prompt)&&currentCheckId){return choices.find(x=>x.kind==='check'&&x.id===currentCheckId)??null;}
 return null;
}
function oneNumber(matches:Iterable<RegExpMatchArray>){const values=[...matches].map(x=>Number(x[1]));return values.length===1&&Number.isSafeInteger(values[0])?values[0]:null;}
export function monitorIntentFields(prompt:string,destinations:MonitorDestinationChoice[]){
 const minute=[...prompt.matchAll(/(?:\bevery\s+|каждые\s+|каждый\s+|интервал\s*[:=]?\s*|intervalMinutes\s*[:=]\s*)(\d+)\s*(?:minutes?|mins?|минут[\p{L}]*|мин\.?)(?![\p{L}])/giu)];
 const hour=[...prompt.matchAll(/(?:\bevery\s+|каждые\s+|каждый\s+)(\d+)\s*(?:hours?|hrs?|час[\p{L}]*)(?![\p{L}])/giu)];
 const intervalMinutes=minute.length+hour.length===1?(minute.length?Number(minute[0][1]):60*Number(hour[0][1])):null;
 const failureThreshold=oneNumber(prompt.matchAll(/(?:\b(?:after|threshold|failure threshold)\s*[:=]?\s*|после\s+|порог\s+(?:падений|ошибок)\s*[:=]?\s*|failureThreshold\s*[:=]\s*)(\d+)\s*(?:consecutive\s+)?(?:failures?|failed runs?|падени[\p{L}]*|ошиб[\p{L}]*|неуспешн[\p{L}]*\s+запуск[\p{L}]*)/giu));
 const recoveryThreshold=oneNumber(prompt.matchAll(/(?:\b(?:after|recovery threshold|recover after)\s*[:=]?\s*|после\s+|порог\s+восстановления\s*[:=]?\s*|recoveryThreshold\s*[:=]\s*)(\d+)\s*(?:consecutive\s+)?(?:successes|success|passes?|passed runs?|successful runs?|успешн[\p{L}]*\s+запуск[\p{L}]*|успех[\p{L}]*)/giu));
 const tz=[...prompt.matchAll(/(?:^|[^\p{L}\p{N}_-])(UTC|[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z][A-Za-z0-9_+-]*){1,2})(?=$|[^\p{L}\p{N}_/-])/giu)].map(x=>x[1]).filter(x=>{try{new Intl.DateTimeFormat('en',{timeZone:x});return true;}catch{return false;}});
 const distinctTz=[...new Set(tz)],timezone=distinctTz.length===1?distinctTz[0]:null;
 const noExternal=/(?:\bin[- ]app only\b|\bno external (?:destinations|notifications|alerts)\b|только\s+(?:в\s+приложении|внутри\s+приложения)|без\s+внешн[\p{L}]*\s+(?:уведомлен[\p{L}]*|отправ[\p{L}]*))/iu.test(prompt);
 const selected=destinations.filter(x=>hasExactReference(prompt,x.id)||hasExactReference(prompt,x.name));
 const destinationIds=noExternal&&!selected.length?[]:!noExternal&&selected.length?selected.map(x=>x.id):null;
 return {intervalMinutes,timezone,failureThreshold,recoveryThreshold,destinationIds};
}
export function validateMonitorAuthoring(op:z.infer<typeof monitorOperation>,target:MonitorChoice,fields:ReturnType<typeof monitorIntentFields>,prompt:string){
 if(!safeWorkspaceText(op.name,200)||!hasExactReference(prompt,op.name)&&!hasExactReference(op.name,target.name)||op.targetId!==target.id||op.targetKind!==target.kind||
  fields.intervalMinutes===null||op.intervalMinutes!==fields.intervalMinutes||fields.timezone===null||op.timezone!==fields.timezone||fields.failureThreshold===null||op.failureThreshold!==fields.failureThreshold||fields.recoveryThreshold===null||op.recoveryThreshold!==fields.recoveryThreshold||fields.destinationIds===null||[...op.destinationIds].sort().join('\0')!==[...fields.destinationIds].sort().join('\0'))throw bad();
 return op;
}
export const workspaceIntelligenceSystem='You are a QA reviewer. Return the exact typed operation given in context; only select permitted hypothesis/nextAction enums. All observed facts and grouped counts are server-provided data, never rewrite them, guess a cause, strengthen certainty, infer missing expected values, change assertions, threshold, scope or destinations. Hypotheses are not facts. If observed evidence is insufficient choose INSUFFICIENT_DATA and COLLECT_SAFE_EVIDENCE. Issue draft is local preview text only, never submits or closes anything. Monitor is a disabled authoring draft for an exact existing Check or Suite and explicitly selected cadence, timezone, thresholds and destinations; never enable, run, add new origins, alter assertions, or notify external service. No shell, browser or mutation. Reply in the requested language.';
