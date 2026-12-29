import {isBoundedCron} from '../utils/bounded-cron';
import {z} from 'zod';
import type {Step} from '../types/step';
import {StepSchema} from '../schemas/test.schema';
import {safeWorkspaceText,WorkspaceError} from './ai-workspace-policy';
import {genericOperationSchema,genericAuthoredLocatorsGrounded,genericSafeLocator,genericScopedUrl,
  genericDigest,validateGenericSteps,compoundReferenceConfig,genericPassiveIntent,genericSemanticLabel,type GenericOperation} from './ai-workspace-generic-policy';

// This is a compact model response transport (not an execution DSL). Direct
// structured objects are independently converted through the real StepSchema;
// an irrelevant field has null/[] rather than an opaque serialized plan.
const str=z.string().max(512),nullable=str.nullable();
const scalar=z.union([z.string().max(2000),z.number().finite(),z.boolean(),z.null()]);
const token=z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/);
const id=z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
export const requirementKinds=['BROWSER_ACTION','BROWSER_ASSERTION','HTTP_ASSERTION','SQL_ASSERTION','VARIABLE','DEPENDENCY','SUITE','SCHEDULE','PASSIVE'] as const;
export const sectionKinds=['BROWSER','HTTP','SQL','VARIABLES','DEPENDENCIES','SUITE','SCHEDULE','PASSIVE'] as const;
const locator=z.strictObject({kind:z.enum(['ROLE','TEXT','CSS']),role:nullable,label:nullable,css:nullable});
const browserAction=z.strictObject({
  action:str,selector:locator.nullable(),value:nullable,expected:nullable,exact:z.boolean().nullable(),
  captureName:nullable,captureSource:nullable,attributeName:nullable
});
const assertion=z.strictObject({type:str,path:nullable,name:nullable,expected:scalar,expectedType:nullable});
const capture=z.strictObject({source:str,path:nullable,headerName:nullable,saveAs:str});
const httpRequest=z.strictObject({method:str,url:str,bodyJson:z.string().max(20000).nullable(),assertions:z.array(assertion).max(16),captures:z.array(capture).max(8)});
const sqlQuery=z.strictObject({connectionId:str,sql:z.string().max(4000),parameters:z.array(z.strictObject({name:str,value:scalar})).max(12),
  assertionType:str,expected:nullable,column:nullable,rowIndex:z.number().int().nullable(),saveResultAs:nullable,saveResultType:nullable,saveColumn:nullable});
const browserMutation=z.strictObject({method:str,url:str});
const check=z.strictObject({name:str,url:str,browserActions:z.array(browserAction).max(20),httpRequests:z.array(httpRequest).max(8),
  sqlQueries:z.array(sqlQuery).max(8),browserRequests:z.array(browserMutation).max(8)});
const variable=z.strictObject({checkId:str,name:str});
const mapping=z.strictObject({sourceKey:str,outputVariable:str,targetKey:str,targetVariable:str,required:z.boolean(),expectedType:nullable});
const suite=z.strictObject({name:str,checkIds:z.array(str).max(8),run:z.boolean()});
const schedule=z.strictObject({name:str,cron:str,timezone:str});
export const sectionTransport=z.strictObject({id,kind:z.enum(sectionKinds),title:str,requirementIds:z.array(id).max(40),
  check:check.nullable(),variables:z.array(variable).max(24),mappings:z.array(mapping).max(24),suite:suite.nullable(),schedule:schedule.nullable(),passive:z.boolean().nullable()});
const requirement=z.strictObject({id,kind:z.enum(requirementKinds),quote:z.string().max(400),description:str,sectionId:id});
export const sectionalModelSchema=z.strictObject({requirements:z.array(requirement).max(40),sections:z.array(sectionTransport).max(15),question:str.nullable(),explanation:str});
export const sectionalRepairSchema=z.strictObject({sections:z.array(sectionTransport).max(15),requirements:z.array(requirement).max(40),question:str.nullable()});
// Narrow, deterministic requirements profile for an explicit API count → SQL
// comparison. The requirement manifest does not come from the provider. The
// model authors only ordinary typed operations, never capture/mapping IDs.
const fixedCheck=check.extend({httpRequests:z.array(httpRequest.omit({captures:true})).max(8)});
export const fixedTechnicalSchema=z.strictObject({sections:z.array(z.strictObject({id,check:fixedCheck.nullable()})).max(8),explanation:str});
export type FixedTechnical=z.infer<typeof fixedTechnicalSchema>;
// The second layer is a compact intent transport; the server builds ordinary
// StepSchema fields. In particular there are no model-authored capture names,
// SQL connection URLs, column aliases, placeholders, or unused null fields.
const fixedBrowserIntent=z.strictObject({action:z.enum(['GOTO','FILL','CLICK','VISIBLE_TEXT']),label:nullable,value:nullable});
export const fixedModelSchema=z.strictObject({sections:z.array(z.strictObject({id,name:str,browser:z.array(fixedBrowserIntent).max(20),
 http:z.strictObject({url:str,method:z.literal('GET'),status:z.number().int(),fields:z.array(z.strictObject({field:str,value:scalar})).max(16)}).nullable(),
 sql:z.strictObject({table:str,operation:z.literal('COUNT_ALL'),expectedSource:z.literal('API_CAPTURE')}).nullable()})).max(8),explanation:str});
export type FixedModel=z.infer<typeof fixedModelSchema>;

type FixedCountContract={requirements:Requirement[],slots:{id:string,kind:'BROWSER'|'HTTP'|'SQL'}[],field:string,
  target:string,table:string,connectionId:string,expectedStatus:number,fields:{field:string,value:string|number|boolean}[],
  browserIntent:z.infer<typeof fixedBrowserIntent>[],order:string[],run:boolean,schedule:{name:string,cron:string,timezone:string}|null,passive:boolean};
export type SectionEnvelope=z.infer<typeof sectionalModelSchema>;
export type ModelSection=z.infer<typeof sectionTransport>;
type Requirement=z.infer<typeof requirement>;
type SectionKind=typeof sectionKinds[number];
type RequirementKind=typeof requirementKinds[number];
type Compound=Extract<GenericOperation,{kind:'CREATE_WORKFLOW'}>;
type DraftSection={id:string,kind:SectionKind,title:string,status:'VALID'|'ERROR',reasonCodes:string[],requirementIds:string[],preview?:unknown};
type DraftRequirement=Requirement&{status:'COVERED'|'UNMET'};
export type PlanningDraft={version:1,phase:'VALIDATING'|'REPAIRING'|'READY'|'BLOCKED',attempts:1|2,requirements:DraftRequirement[],
  sections:DraftSection[],reasonCodes:string[],question?:string};
type SectionContext={prompt:string,humanRequests:readonly string[],origins:readonly string[],timeout:number,connectionIds:readonly string[],connectionNames?:Readonly<Record<string,string>>,language:string};
type ValidCheck={name:string,url:string,key:string,steps:Step[],browserRequests:Array<{method:'POST'|'PUT'|'PATCH'|'DELETE',url:string}>};
type Validation={draft:PlanningDraft,valid:Map<string,ModelSection>,operation:Compound|null,repairIds:string[],repairEvidence:Map<string,string[]>,envelope:SectionEnvelope};
const reqSection:Record<RequirementKind,SectionKind>={BROWSER_ACTION:'BROWSER',BROWSER_ASSERTION:'BROWSER',HTTP_ASSERTION:'HTTP',SQL_ASSERTION:'SQL',
 VARIABLE:'VARIABLES',DEPENDENCY:'DEPENDENCIES',SUITE:'SUITE',SCHEDULE:'SCHEDULE',PASSIVE:'PASSIVE'};
const cleaned=(x:string,max=500)=>safeWorkspaceText(x,max)?.trim()??'';
const safeId=(x:string)=>id.safeParse(x).success;
const safeToken=(x:string)=>token.safeParse(x).success;
function fail(code:string):never{throw new WorkspaceError(400,code);}
function requireSafe(value:unknown){
  if(!safeWorkspaceText(JSON.stringify(value),40000))fail('INVALID_SECTION');
}
function hasRequestedFamily(prompt:string){
  const t=prompt.toLocaleLowerCase().replace(/https?:\/\/[^\s,;]+/g,' ');
  const known=new Set<SectionKind>();
  if(/browser|браузер|\bui\b|нажм[иите]|кнопк|появ[\p{L}]*\s+(?:текст|сообщен)|открой[\p{L}]*\s+страниц/iu.test(t))known.add('BROWSER');
  if(/\bapi\b|\bhttp\b|эндпоинт|(?<![\p{L}])апи(?![\p{L}])|ответ сервера/iu.test(t))known.add('HTTP');
  if(/\bsql\b|баз[\p{L}]*\s+данн|таблиц|подключени[\p{L}]*\s+[«„"]/iu.test(t))known.add('SQL');
  if(/\bsuite\b|объедини|набор[\p{L}]*\s+(?:провер|тест)|один\s+набор|групп[\p{L}]*\s+(?:провер|тест)|запусти\s+по\s+порядку|комплексн[\p{L}]*\s+сценари/iu.test(t))known.add('SUITE');
  if(/\bschedule\b|расписани|ежедневн|кажд[\p{L}]*\s+день/iu.test(t))known.add('SCHEDULE');
  if(/\bcapture\b|переменн|сохрани[\p{L}]*\s+(?:значен|числ|номер|идентификатор|результат)|переда[йть][\p{L}]*/iu.test(t))known.add('VARIABLES');
  if(/\bdependency\b|переда[йть][\p{L}]*|используй[\p{L}]*\s+(?:его|её|это|полученн|сохраненн)|следующ[\p{L}]*\s+проверк/iu.test(t))known.add('DEPENDENCIES');
  if(genericPassiveIntent(prompt)==='REQUESTED')known.add('PASSIVE');
  return known;
}
/** Detect coordinated authoring without routing unrelated existing Suite runs
 * to creation. It is conservative: review/negative-only ambiguity stays in
 * the ordinary planner. Compound final assembly independently checks every
 * detected family. Arbitrary natural-language semantic equivalence is not proven. */
export function isSectionalRequest(prompt:string){
  const families=hasRequestedFamily(prompt),t=prompt.toLocaleLowerCase();
  const checks=['BROWSER','HTTP','SQL'].filter(k=>families.has(k as SectionKind)).length;
  return /(?:созда|подготов|состав|собер|объедини|create|build|prepare|combine)/iu.test(t)&&
    (checks>=2||checks>=1&&(families.has('SUITE')||families.has('SCHEDULE'))||
      /(?:комплексн[\p{L}]*\s+сценари|составн[\p{L}]*\s+сценари|workflow)/iu.test(t));
}
function inferredFamilies(prompt:string){
  const families=hasRequestedFamily(prompt);families.add('SUITE');
  // Natural negative/ambiguous directives must not silently enable extra
  // schedule/security. If explicit family intent is negated, the draft
  // blocks pending a human clarification rather than guessing.
  return families;
}
export function sectionalRunIntent(prompt:string):'RUN'|'NO_RUN'|'AMBIGUOUS'|'UNSPECIFIED'{
  const negative=/(?:без\s+(?:запуск[\p{L}]*|выполнен[\p{L}]*|прогон[\p{L}]*)|не\s+(?:(?:нужно|надо|следует)\s+)?(?:запуска[\p{L}]*|запусти[\p{L}]*|выполня[\p{L}]*|выполни[\p{L}]*|прогон[\p{L}]*)|(?:without|no|do not|don't)\s+(?:run(?:ning)?|execut(?:e|ing|ion)))/giu;
  const declined=Array.from(prompt.matchAll(negative)).length>0;
  const positive=/(?:^|[\s,.;])(?:запусти(?:те)?|запускай(?:те)?|выполни(?:те)?|прогони(?:те)?|run|execute)(?=$|[\s,.;])/iu.test(prompt.replace(negative,' '));
  return declined&&positive?'AMBIGUOUS':declined?'NO_RUN':positive?'RUN':'UNSPECIFIED';
}
const valueOr=(x:string|null)=>x===null?undefined:x;
function convertLocator(value:z.infer<typeof locator>,ctx:SectionContext){
  let selector='';
  if(value.kind==='ROLE'&&value.role&&value.label&&!value.css)selector='role='+value.role+'[name="'+value.label+'"]';
  else if(value.kind==='TEXT'&&value.label&&!value.role&&!value.css)selector='text="'+value.label+'"';
  else if(value.kind==='CSS'&&value.css&&!value.role&&!value.label)selector=value.css;
  else fail('INVALID_SELECTOR');
  if(!genericSafeLocator(selector)||!genericAuthoredLocatorsGrounded([{action:'click',selector}],ctx.humanRequests))fail('INVALID_SELECTOR');
  return selector;
}
function browserSteps(input:z.infer<typeof browserAction>[],ctx:SectionContext,targetUrl:string):Step[]{
  const actions=new Set(['goto','click','fill','press','keyboardPress','selectOption','assertVisible','assertHidden','assertText','assertValue','assertURL','assertTitle','assertChecked','assertCount','waitForSelector','captureValue']);
  return input.map(original=>{
    // The check URL may fill an omitted goto value only when that exact URL
    // is literally supplied by the human, not a model-created guess.
    const a=original.action==='goto'&&original.value===null&&targetUrl!=='about:blank'&&ctx.humanRequests.some(r=>statedUrls(r).includes(targetUrl))?{...original,value:targetUrl}:original;
    if(!actions.has(a.action))fail('INVALID_SECTION');
    const selector=a.selector?convertLocator(a.selector,ctx):undefined;
    if(a.action==='fill'&&selector&&/password|passwd|secret|token|credential|cookie/i.test(selector)&&!/^\{\{[A-Z][A-Z0-9_]*\}\}$/.test(a.value??''))fail('INVALID_SECTION');
    // No action parameters are silently discarded. Required/optional fields
    // are explicitly mapped to ordinary StepSchema; unsupported extra fields
    // render the section invalid rather than weaken a requested assertion.
    const needsSelector=['click','fill','press','selectOption','assertVisible','assertHidden','assertText','assertValue','assertChecked','assertCount','waitForSelector','captureValue'].includes(a.action)&&!(a.action==='captureValue'&&a.captureSource==='url');
    if(needsSelector!==Boolean(selector))fail('INVALID_SELECTOR');
    const needsValue=['goto','fill','press','keyboardPress','selectOption'].includes(a.action),needsExpected=['assertText','assertValue','assertURL','assertTitle','assertCount'].includes(a.action);
    if(needsValue!==(a.value!==null)||needsExpected!==(a.expected!==null))fail('INVALID_SECTION');
    if(a.exact!==null&&!['assertText','assertURL'].includes(a.action))fail('INVALID_SECTION');
    const capture=a.action==='captureValue';
    if(capture&&(!a.captureName||!a.captureSource)||!capture&&(a.captureName!==null||a.captureSource!==null||a.attributeName!==null))fail('INVALID_SECTION');
    return StepSchema.parse({action:a.action,...(selector?{selector}:{}),...(a.value!==null?{value:a.value}:{}),...(a.expected!==null?{expected:a.expected}:{}),
      ...(a.exact!==null?{options:{exact:a.exact}}:{}),...(capture?{saveAs:a.captureName,captureSource:a.captureSource,...(a.attributeName!==null?{attributeName:a.attributeName}:{})}:{})}) as Step;
  });
}
function httpSteps(requests:z.infer<typeof httpRequest>[]):Step[]{
  return requests.map(r=>{
    const assertions=r.assertions.map(a=>{
      let value:Record<string,unknown>={type:a.type};
      if(a.path!==null)value.path=a.path;if(a.name!==null)value.name=a.name;if(a.expected!==null)value.expected=a.expected;if(a.expectedType!==null)value.expectedType=a.expectedType;
      // The exact shared schema also validates assertion type, numeric values,
      // JSON paths and unsupported combinations. Flat statusIn not supported
      // by this compact transport: clarify rather than reinterpret a list.
      const fields:Record<string,string[]>={statusEquals:['expected'],responseTimeLessThan:['expected'],headerExists:['name'],headerEquals:['name','expected'],headerContains:['name','expected'],
        jsonPathExists:['path'],jsonPathEquals:['path','expected'],jsonPathContains:['path','expected'],jsonPathType:['path','expectedType'],jsonArrayLength:['path','expected'],textContains:['expected'],textEquals:['expected']};
      if(!fields[a.type]||fields[a.type].length!==Object.keys(value).length-1||!fields[a.type].every(f=>f in value))fail('MISSING_ASSERTION');
      return value;
    });
    if(!assertions.length)fail('MISSING_ASSERTION');
    const captures=r.captures.map(c=>({source:c.source,saveAs:c.saveAs,...(c.path!==null?{path:c.path}:{}),...(c.headerName!==null?{headerName:c.headerName}:{})}));
    return StepSchema.parse({action:'httpRequest',http:{method:r.method,url:r.url,followRedirects:false,auth:{type:'none'},body:r.bodyJson===null?{type:'none'}:{type:'json',value:r.bodyJson},assertions,capture:captures}}) as Step;
  });
}
function sqlSteps(queries:z.infer<typeof sqlQuery>[],ctx:SectionContext):Step[]{
  return queries.map(q=>{
    let connectionId=q.connectionId;
    if(!ctx.connectionIds.includes(connectionId)){
      // Allow the exact user-provided display name as an alias, but never
      // resolve a vague/fuzzy guess or a cross-project/non-read-only object.
      const matches=Object.entries(ctx.connectionNames??{}).filter(([id,name])=>ctx.connectionIds.includes(id)&&name===connectionId&&ctx.humanRequests.some(r=>r.includes(name)));
      if(matches.length!==1)fail('SCOPE_DENIED');
      connectionId=matches[0][0];
    }
    if(new Set(q.parameters.map(p=>p.name)).size!==q.parameters.length)fail('INVALID_SECTION');
    if(!q.assertionType)fail('MISSING_ASSERTION');
    const capture=q.saveResultAs!==null;
    if(!capture&&(q.saveResultType!==null||q.saveColumn!==null))fail('INVALID_SECTION');
    return StepSchema.parse({action:'assertDatabaseResult',databaseConnectionId:connectionId,sql:q.sql,
      parameters:Object.fromEntries(q.parameters.map(p=>[p.name,p.value])),
      assertion:{type:q.assertionType,...(q.expected!==null?{expected:q.expected}:{}),...(q.column!==null?{column:q.column}:{}),...(q.rowIndex!==null?{rowIndex:q.rowIndex}:{})},
      ...(capture?{saveResultAs:q.saveResultAs,...(q.saveResultType!==null?{saveResultType:q.saveResultType}:{}),...(q.saveColumn!==null?{saveColumn:q.saveColumn}:{})}:{})}) as Step;
  });
}
function convertCheck(section:ModelSection,ctx:SectionContext):ValidCheck{
  const c=section.check;if(!c||!cleaned(c.name,200))fail('INVALID_SECTION');
  if(c.url!=='about:blank')genericScopedUrl(c.url,ctx.origins,true);
  let steps:Step[]=[];
  if(section.kind==='BROWSER'){
    if(!c.browserActions.length||c.httpRequests.length||c.sqlQueries.length)fail('INVALID_SECTION');
    steps=browserSteps(c.browserActions,ctx,c.url);
    if(!steps.some(s=>s.action==='goto')||!steps.some(s=>s.action.startsWith('assert')))fail('MISSING_ASSERTION');
  }else if(section.kind==='HTTP'){
    if(!c.httpRequests.length||c.browserActions.length||c.sqlQueries.length||c.browserRequests.length)fail('INVALID_SECTION');
    steps=httpSteps(c.httpRequests);
  }else if(section.kind==='SQL'){
    if(!c.sqlQueries.length||c.browserActions.length||c.httpRequests.length||c.browserRequests.length)fail('INVALID_SECTION');
    steps=sqlSteps(c.sqlQueries,ctx);
  }else fail('INVALID_SECTION');
  requireSafe(steps);
  steps=validateGenericSteps(steps,ctx.origins,ctx.timeout);
  const mutations=c.browserRequests.map(r=>{
    if(!['POST','PUT','PATCH','DELETE'].includes(r.method))fail('INVALID_SECTION');
    genericScopedUrl(r.url,ctx.origins);
    return {method:r.method as 'POST'|'PUT'|'PATCH'|'DELETE',url:r.url};
  });
  return {key:section.id,name:c.name,url:c.url,steps,browserRequests:mutations};
}
function outputs(check:ValidCheck){
  const vars=new Set<string>();
  for(const s of check.steps){if(s.saveAs)vars.add(s.saveAs);if(s.saveResultAs)vars.add(s.saveResultAs);for(const cap of s.http?.capture??[])vars.add(cap.saveAs);}
  return vars;
}
const unique=<T>(a:T[])=>Array.from(new Set(a));
function valuesInQuote(quote:string){
  const text=quote.toLocaleLowerCase().replace(/https?:\/\/[^\s]+/g,' ');
  const result=[...text.matchAll(/(?<![\p{L}\d])\d+(?:[.,]\d+)?(?![\p{L}\d])/gu)].map(m=>m[0].replace(',','.'));
  // Common literal count words, not inferred domain values.
  const numbers:Record<string,string>={ноль:'0',один:'1',одна:'1',одно:'1',одну:'1',два:'2',две:'2',три:'3',четыре:'4',пять:'5',шесть:'6',семь:'7',восемь:'8',девять:'9',десять:'10'};
  for(const word of Object.keys(numbers))if(new RegExp('(?:^|[^\\p{L}])'+word+'(?:$|[^\\p{L}])','u').test(text))result.push(numbers[word]);
  return unique(result);
}
// User clauses are independent evidence. Split ordinary sentence punctuation
// only at whitespace (never a hostname), and explicit sequencing transitions.
function clauses(prompt:string){
  return prompt.split(/(?<=[.!?])\s+|[;\n]|\s+(?:затем|далее|отдельно|после этого|after that|then)\s+/iu).map(x=>x.trim()).filter(Boolean);
}
function statedUrls(clause:string){
  return unique(Array.from(clause.matchAll(/https?:\/\/[^\s<>"'«»„“]+/giu),m=>m[0].replace(/[.,;:!?)]+$/u,'')));
}
function explicitExpectedValues(check:ValidCheck){
  return check.steps.flatMap(s=>[s.expected,s.assertion?.expected,...(s.http?.assertions??[]).flatMap(a=>'expected'in a?[a.expected]:[]),
    // A user-requested visible text is itself a literal expectation.
    ...(s.action==='assertVisible'&&s.selector?[genericSemanticLabel(s.selector)]:[])])
    .filter(x=>x!==undefined&&x!==null).map(String).flatMap(v=>[v,...valuesInQuote(v)]);
}
function requirementMatches(r:Requirement,section:ModelSection,check:ValidCheck|undefined){
  if(section.kind!==reqSection[r.kind])return false;
  if(r.kind==='BROWSER_ACTION')return !!check?.steps.some(s=>['goto','click','fill','press','keyboardPress','selectOption','waitForSelector','captureValue'].includes(s.action));
  if(r.kind==='BROWSER_ASSERTION')return !!check?.steps.some(s=>s.action.startsWith('assert'));
  if(r.kind==='HTTP_ASSERTION')return !!check?.steps.some(s=>s.http?.assertions?.length);
  if(r.kind==='SQL_ASSERTION')return !!check?.steps.some(s=>s.action==='assertDatabaseResult'&&s.assertion);
  if(r.kind==='VARIABLE')return section.variables.length>0;
  if(r.kind==='DEPENDENCY')return section.mappings.length>0;
  if(r.kind==='SUITE')return !!section.suite;
  if(r.kind==='SCHEDULE')return !!section.schedule;
  return section.passive===true;
}
function plainQuestion(ctx:SectionContext){
  return ctx.language==='ru'?'Не все части сценария однозначно подтверждены. Проверьте требования и отмеченные разделы, уточните недостающие действия, ожидаемые значения или связь шагов. Ничего не создано и не запускалось.':'Not every workflow section could be verified. Review the requirements and flagged sections, and clarify missing actions, expected values or dependencies. Nothing was created or run.';
}

// Typographic quotes, NFC and whitespace may differ in model evidence. The
// returned text is always an actual user span, never a model paraphrase.
function anchorUserQuote(raw:string,humanRequests:readonly string[]):string|null{
  const q=raw.normalize('NFC').trim();if(!q)return null;
  const pattern=q.split(/(\s+|[«»„“”"])/u).filter(Boolean).map(part=>/^\s+$/u.test(part)?'\\s+':/^[«»„“”"]$/u.test(part)?'[«»„“”"]':part.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('');
  for(const request of humanRequests){const text=request.normalize('NFC');const found=new RegExp(pattern,'u').exec(text)?.[0];if(found)return found;}
  return null;
}
function normalizeSectionEvidence(input:SectionEnvelope,ctx:SectionContext):SectionEnvelope{
  const normalized:SectionEnvelope={...input,requirements:input.requirements.map(r=>({...r,quote:anchorUserQuote(r.quote,ctx.humanRequests)??r.quote})),sections:[...input.sections]};
  if(normalized.sections.some(s=>s.kind==='VARIABLES'))return normalized;
  // VARIABLES is a manifest, not an execution step. Derive only from fully
  // converted captures and a user-anchored instruction. If a check fails
  // conversion, an empty manifest is explicitly invalid and repairable.
  // No variable name or value is generated.
  const checkSections=normalized.sections.filter(s=>['BROWSER','HTTP','SQL'].includes(s.kind));
  let converted:ValidCheck[]=[];let pending=false;
  try{converted=checkSections.map(s=>convertCheck(s,ctx));}catch{pending=true;}
  const variables=converted.flatMap(c=>Array.from(outputs(c)).map(name=>({checkId:c.key,name})));
  if(!pending&&!variables.length||variables.length>24||variables.some(v=>!safeToken(v.name)))return normalized;
  const referenced=normalized.requirements.filter(r=>r.kind==='VARIABLE');
  const existingRef=unique(referenced.map(r=>r.sectionId));
  if(existingRef.length>1)return normalized;
  const explicitCapture=clauses(ctx.prompt).filter(c=>c.length<=400&&/\b(?:capture|save)\b|сохрани[\p{L}]*\s+(?:значен|числ|номер|идентификатор|результат)|переменн[\p{L}]*\s+для/iu.test(c));
  const quote=explicitCapture.length===1?explicitCapture[0]:clauses(ctx.prompt).find(c=>c.length<=400&&hasRequestedFamily(c).has('VARIABLES'));
  if(!quote&&!referenced.length)return normalized;
  // Repair a missing manifest's own stale quote only if there is exactly
  // one explicit human capture instruction. Its execution still depends
  // on the typed capture/mapping and later independent validation.
  for(const r of referenced)if(!anchorUserQuote(r.quote,ctx.humanRequests)){if(explicitCapture.length!==1)return normalized;r.quote=explicitCapture[0];}
  const usedSections=new Set(normalized.sections.map(s=>s.id)),usedRequirements=new Set(normalized.requirements.map(r=>r.id));
  const available=(prefix:string,used:Set<string>)=>{let i=0;while(used.has(prefix+i))i++;return prefix+i;};
  const sectionId=existingRef[0]??available('derivedVariables',usedSections);
  if(!safeId(sectionId)||usedSections.has(sectionId))return normalized;
  if(!referenced.length){const r:Requirement={id:available('derivedVariableRequirement',usedRequirements),kind:'VARIABLE',quote:quote!,description:ctx.language==='ru'?'Переменные из заявленных захватов':'Variables from declared captures',sectionId};normalized.requirements.push(r);referenced.push(r);}
  normalized.sections.push({id:sectionId,kind:'VARIABLES',title:ctx.language==='ru'?'Переменные и захваты':'Variables and captures',requirementIds:referenced.map(r=>r.id),check:null,variables,mappings:[],suite:null,schedule:null,passive:null});
  return normalized;
}

/** Every section is validated independently; final assembly is all-or-nothing.
 * Only safe typed sections get previews. No raw invalid provider output is
 * persisted/forwarded. Model's quotes are exact user evidence, not proof of
 * arbitrary semantic equivalence. Deterministic guards detect requested
 * families, explicit actions, literals, dependencies and scheduling intent. */
export function validateSectionEnvelope(input:SectionEnvelope,ctx:SectionContext,attempts:1|2):Validation {
  const envelope=normalizeSectionEvidence(input,ctx);
  const valid=new Map<string,ModelSection>(),checks=new Map<string,ValidCheck>(),errors=new Map<string,string[]>(),global:string[]=[];
  const sectionViews:DraftSection[]=[];
  const requirementViews:DraftRequirement[]=[];
  const repairEvidence=new Map<string,string[]>();
  const add=(id:string,code:string)=>errors.set(id,unique([...(errors.get(id)??[]),code]));
  const detected=inferredFamilies(ctx.prompt);
  const intent=sectionalRunIntent(ctx.prompt);
  if(intent==='AMBIGUOUS')global.push('AMBIGUOUS_RUN_INTENT');
  const seen=new Set<string>();
  for(const section of envelope.sections){
    const title=cleaned(section.title,200)||section.kind;
    if(seen.has(section.id)){add(section.id,'DUPLICATE_SECTION');global.push('DUPLICATE_SECTION');continue;}
    seen.add(section.id);
    sectionViews.push({id:section.id,kind:section.kind,title,status:'VALID',reasonCodes:[],requirementIds:[]});
    try{
      requireSafe(section);
      if(!safeId(section.id)||!title||new Set(section.requirementIds).size!==section.requirementIds.length)fail('INVALID_SECTION');
      if(['BROWSER','HTTP','SQL'].includes(section.kind)){
        if(section.variables.length||section.mappings.length||section.suite||section.schedule||section.passive!==null)fail('INVALID_SECTION');
        const c=convertCheck(section,ctx);checks.set(section.id,c);
      }else{
        if(section.check||section.kind!=='VARIABLES'&&section.variables.length||section.kind!=='DEPENDENCIES'&&section.mappings.length||
          section.kind!=='SUITE'&&section.suite||section.kind!=='SCHEDULE'&&section.schedule||section.kind!=='PASSIVE'&&section.passive!==null)fail('INVALID_SECTION');
        if(section.kind==='VARIABLES'&&(section.variables.some(v=>!safeId(v.checkId)||!safeToken(v.name))||new Set(section.variables.map(v=>v.checkId+':'+v.name)).size!==section.variables.length))fail('INVALID_DEPENDENCY');
        if(section.kind==='DEPENDENCIES'&&section.mappings.some(m=>!safeId(m.sourceKey)||!safeId(m.targetKey)||!safeToken(m.outputVariable)||!safeToken(m.targetVariable)||
          m.expectedType!==null&&!['string','number','boolean','json','null'].includes(m.expectedType)))fail('INVALID_DEPENDENCY');
        if(section.kind==='SUITE'&&(!section.suite||!cleaned(section.suite.name,200)||!section.suite.checkIds.length||new Set(section.suite.checkIds).size!==section.suite.checkIds.length))fail('INVALID_SECTION');
        if(section.kind==='SCHEDULE'){
          const s=section.schedule;if(!s||!cleaned(s.name,200)||s.cron.trim().split(/\s+/).length!==5||!isBoundedCron(s.cron))fail('INVALID_SECTION');
          try{new Intl.DateTimeFormat('en',{timeZone:s.timezone});}catch{fail('INVALID_SECTION');}
        }
        if(section.kind==='PASSIVE'&&section.passive!==true)fail('INVALID_SECTION');
      }
      valid.set(section.id,section);
    }catch(error){add(section.id,error instanceof WorkspaceError?error.code:error instanceof z.ZodError?(section.kind==='HTTP'?'HTTP_SCHEMA_INVALID':section.kind==='SQL'?'SQL_SCHEMA_INVALID':section.kind==='BROWSER'?'BROWSER_SCHEMA_INVALID':'INVALID_SECTION'):'INVALID_SECTION');}
  }
  for(const kind of detected)if(!envelope.sections.some(s=>s.kind===kind))global.push('MISSING_SECTION');
  for(const kind of ['SUITE','SCHEDULE','PASSIVE','VARIABLES','DEPENDENCIES'] as const)if(envelope.sections.filter(s=>s.kind===kind).length>1)global.push('DUPLICATE_SECTION');
  // Require exact evidence for each requested family, not solely model prose.
  const ids=new Set<string>();

  for(const r of envelope.requirements){
    const quote=cleaned(r.quote,400),description=cleaned(r.description,500);
    const section=envelope.sections.find(s=>s.id===r.sectionId);
    if(ids.has(r.id)||!safeId(r.id)||!section||section.kind!==reqSection[r.kind]){
      global.push('INVALID_REQUIREMENT');continue;
    }
    ids.add(r.id);
    if(!quote||!description||!anchorUserQuote(quote,ctx.humanRequests)){
      // A structurally valid but unanchored HTTP requirement can be repaired
      // only where one explicit human assertion clause uniquely belongs to
      // one HTTP section. The user literals remain independently checked.
      // Ambiguous families or unmatched IDs remain terminal blockers.
      const evidence=r.kind==='HTTP_ASSERTION'&&envelope.sections.filter(s=>s.kind==='HTTP').length===1&&section.requirementIds.includes(r.id)?clauses(ctx.prompt).filter(c=>/\bHTTP\s*[1-5]\d\d\b/i.test(c)&&!hasRequestedFamily(c).has('SQL')&&!hasRequestedFamily(c).has('BROWSER')):[];
      if(evidence.length!==1){global.push('INVALID_REQUIREMENT');continue;}
      repairEvidence.set(r.id,evidence);
      requirementViews.push({id:r.id,kind:r.kind,sectionId:r.sectionId,quote:'',description:ctx.language==='ru'?'Требуется точная цитата требования':'Exact requirement evidence needed',status:'UNMET'});
      add(section.id,'INVALID_REQUIREMENT');continue;
    }
    const view:DraftRequirement={id:r.id,kind:r.kind,quote,description,sectionId:r.sectionId,status:'UNMET'};
    requirementViews.push(view);
    if(!section.requirementIds.includes(r.id)||!requirementMatches(r,section,checks.get(section.id))){
      add(section.id,'NO_COVERAGE');continue;
    }
    // Literal numeric expectations cannot silently change to different
    // values. Only apply to assertion evidence, not schedule/action/IDs.
    if(['HTTP_ASSERTION','SQL_ASSERTION','BROWSER_ASSERTION'].includes(r.kind)){
      const c=checks.get(section.id)!;
      const expected=explicitExpectedValues(c);
      const numbers=valuesInQuote(quote);
      if(numbers.length&&numbers.some(n=>!expected.includes(n))){add(section.id,'EXPECTATION_MISMATCH');continue;}
    }
    view.status='COVERED';
  }
  if(!requirementViews.length)global.push('INVALID_REQUIREMENT');
  for(const kind of detected)if(!requirementViews.some(r=>reqSection[r.kind]===kind))global.push('NO_COVERAGE');
  // All sections must have an explicit covered requirement (including the
  // dependency/variable manifest when requested). No orphaned model steps.
  for(const section of envelope.sections){
    const owned=requirementViews.filter(r=>r.sectionId===section.id);
    if(!owned.length||section.requirementIds.some(id=>!owned.some(r=>r.id===id)))add(section.id,'INVALID_REQUIREMENT');
  }
  // Strong independent checks for literal Browser labels and actions.
  const browserReq=clauses(ctx.prompt).filter(c=>/нажм|кнопк|browser|браузер|появил|сообщени|click/i.test(c)).join(' ').toLocaleLowerCase();
  const labels=[...browserReq.matchAll(/[«„"]([^»“"]{1,120})[»“"]/gu)].map(m=>m[1]);
  if(labels.length&&detected.has('BROWSER')){
    const browserCheckIds=envelope.sections.filter(s=>s.kind==='BROWSER').map(s=>s.id);
    const actual=browserCheckIds.flatMap(id=>checks.get(id)?.steps??[]).map(s=>[s.selector,s.expected,s.value].filter(Boolean).join(' ').toLocaleLowerCase()).join(' ');
    if(labels.some(label=>!actual.includes(label)))for(const id of browserCheckIds)add(id,'EXPECTATION_MISMATCH');
    const actions=browserCheckIds.flatMap(id=>checks.get(id)?.steps??[]).map(s=>s.action);
    for(const [pattern,action] of [[/нажм|\bclick\b/iu,'click'],[/введ|заполн|\bfill\b/iu,'fill'],[/выбер[иите]|\bselect\b/iu,'selectOption']] as const)
      if(pattern.test(browserReq)&&!actions.includes(action))for(const id of browserCheckIds)add(id,'NO_COVERAGE');
  }
  const httpStatuses=unique([...ctx.prompt.matchAll(/\bHTTP\s*([1-5]\d\d)\b/gi)].map(m=>Number(m[1])));
  if(httpStatuses.length&&detected.has('HTTP')){
    const httpIds=envelope.sections.filter(s=>s.kind==='HTTP').map(s=>s.id);
    const actual=httpIds.flatMap(id=>checks.get(id)?.steps??[]).flatMap(s=>s.http?.assertions??[]).filter(a=>a.type==='statusEquals').map(a=>a.expected);
    if(httpStatuses.some(n=>!actual.includes(n)))for(const id of httpIds)add(id,'EXPECTATION_MISMATCH');
  }
  // The model's manifest can omit an explicit user clause while presenting a
  // plausible subset. Check independently extracted literal targets/values
  // for each family and associate URLs with their actual check when provided.
  for(const clause of clauses(ctx.prompt)){
    const families:SectionKind[]=[];
    const familyText=clause.replace(/https?:\/\/[^\s]+/giu,' ');
    if(/\bapi\b|\bhttp\s*[1-5]\d\d|эндпоинт|(?<![\p{L}])апи(?![\p{L}])|ответ сервера/iu.test(familyText))families.push('HTTP');
    if(/\bsql\b|баз[\p{L}]*\s+данн|таблиц|подключени[\p{L}]*\s+[«„"]/iu.test(familyText))families.push('SQL');
    if(/нажм|кнопк|browser|браузер|появил|сообщени|click/iu.test(familyText))families.push('BROWSER');
    // Ambiguous multi-family clauses are not reinterpreted as a shared
    // literal requirement; explicit HTTP statuses/Browser labels handled
    // separately above. If a number cannot be attributed, ask the human.
    if(!families.length)continue;
    const urls=statedUrls(clause);
    for(const family of families){
      const ids=envelope.sections.filter(s=>s.kind===family).map(s=>s.id);
      if(!ids.length)continue;
      let familyChecks=ids.map(id=>checks.get(id)).filter((c):c is ValidCheck=>!!c);
      if(!familyChecks.length)continue;
      if(family!=='SQL'&&urls.length&&families.length===1){
        const matched=familyChecks.filter(c=>c.steps.some(s=>family==='HTTP'?s.http&&urls.includes(s.http.url):s.action==='goto'&&!!s.value&&urls.includes(s.value)));
        for(const target of urls)if(!matched.some(c=>c.steps.some(s=>family==='HTTP'?s.http?.url===target:s.action==='goto'&&s.value===target)))
          for(const id of ids)add(id,'NO_COVERAGE');
        if(matched.length)familyChecks=matched;
      }
      if(family==='HTTP'||family==='SQL'){
        const noUrls=clause.replace(/https?:\/\/[^\s]+/g,' ');
        // A mixed suite/schedule orchestration clause such as "three
        // checks, one run, API to SQL, 10 AM" is not an HTTP/SQL expected
        // value. Only use an assertion-specific anchor in mixed clauses.
        const anchor=(families.length>1?/(?:http\s*[1-5]\d\d|ожида[\p{L}]*|долж[\p{L}]*|числ[\p{L}]*|количеств[\p{L}]*|равн[\p{L}]*|assert|expect|count)/iu:/(?:http\s*[1-5]\d\d|провер[\p{L}]*|ожида[\p{L}]*|долж[\p{L}]*|числ[\p{L}]*|количеств[\p{L}]*|равн[\p{L}]*|assert|expect|count)/iu).exec(noUrls);
        const numbers=anchor?valuesInQuote(noUrls.slice(anchor.index)):[];
        if(numbers.length&&families.length>1){global.push('AMBIGUOUS_REQUIREMENT');continue;}
        const actual=familyChecks.flatMap(explicitExpectedValues);
        if(numbers.some(n=>!actual.includes(n)))for(const c of familyChecks)add(c.key,'EXPECTATION_MISMATCH');
        // Explicit field names plus literal values are stronger evidence
        // than a bare number anywhere in the section.
        if(family==='HTTP'){
          // A leading API: GET <url> identifies the request, not a JSON field named API.
          const fieldText=/^\s*(?:API|HTTP)\s*:\s*(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\s+https?:\/\//iu.test(clause)?noUrls.replace(/^\s*(?:API|HTTP)\s*:\s*(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\b/iu,''):noUrls;
          const pairs=Array.from(fieldText.matchAll(/(?:\(([A-Za-z_][A-Za-z0-9_]*)\)|\b([A-Za-z_][A-Za-z0-9_]*)\b)\s*(?:—|–|=|:|равно|равен|равна|equals)\s*(да|нет|true|false|-?\d+(?:[.,]\d+)?|[«„"][^»“"]+[»“"]|[A-Za-z][A-Za-z0-9_-]*(?=\s*[,.;]|\s*$))/giu));
          for(const p of pairs){
            const field=p[1]??p[2],raw=p[3],lc=raw.toLowerCase(),value=lc==='да'||lc==='true'?true:lc==='нет'||lc==='false'?false:/^-?\d/.test(raw)?Number(raw.replace(',','.')):(/^[«„"]/u.test(raw)?raw.slice(1,-1):raw);
            const matches=familyChecks.some(c=>c.steps.some(s=>s.http?.assertions?.some(a=>a.type==='jsonPathEquals'&&
              (a.path==='$.'+field||a.path.endsWith('.'+field))&&a.expected===value)));
            if(!matches)for(const c of familyChecks)add(c.key,'EXPECTATION_MISMATCH');
          }
        }
        if(family==='SQL'&&ctx.connectionNames){
          const named=Object.entries(ctx.connectionNames).filter(([,name])=>name&&clause.includes(name));
          if(named.length===1&&!familyChecks.some(c=>c.steps.some(s=>s.databaseConnectionId===named[0][0])))for(const c of familyChecks)add(c.key,'SCOPE_DENIED');
          else if(named.length>1)global.push('AMBIGUOUS_REQUIREMENT');
        }
      }
    }
  }
  // An explicitly named captured API field must be the one forwarded, not
  // another arbitrary field with a coincidentally compatible variable name.
  const captureFields=Array.from(ctx.prompt.matchAll(/сохрани[\p{L}]*\s+значение\s+поля\s+([A-Za-z_][A-Za-z0-9_]*)|capture\s+(?:the\s+)?(?:value\s+of\s+)?field\s+([A-Za-z_][A-Za-z0-9_]*)/giu),m=>m[1]??m[2]);
  for(const field of captureFields){
    const http=envelope.sections.filter(s=>s.kind==='HTTP');
    const matched=http.flatMap(s=>checks.get(s.id)?.steps??[]).flatMap(s=>s.http?.capture??[]).filter(c=>c.source==='jsonPath'&&c.path&& (c.path==='$.'+field||c.path.endsWith('.'+field)));
    if(!matched.length)for(const s of http)add(s.id,'EXPECTATION_MISMATCH');
    else if(/(?:ожидаемое\s+число\s+строк|ожидаемое\s+количество\s+записей|expected\s+row\s+count)/iu.test(ctx.prompt)&&detected.has('DEPENDENCIES')){
      const dep=envelope.sections.find(s=>s.kind==='DEPENDENCIES');
      if(dep&&!dep.mappings.some(m=>matched.some(c=>c.saveAs===m.outputVariable)&&checks.get(m.targetKey)?.steps.some(s=>s.assertion?.expected==='{{'+m.targetVariable+'}}')))add(dep.id,'INVALID_DEPENDENCY');
    }
  }
  const suiteSection=envelope.sections.find(s=>s.kind==='SUITE');
  const variableSection=envelope.sections.find(s=>s.kind==='VARIABLES');
  const dependencies=envelope.sections.find(s=>s.kind==='DEPENDENCIES');
  const scheduleSection=envelope.sections.find(s=>s.kind==='SCHEDULE');
  const passiveSection=envelope.sections.find(s=>s.kind==='PASSIVE');
  if(suiteSection?.suite){
    const ss=suiteSection.suite;
    const allCheckIds=envelope.sections.filter(s=>['BROWSER','HTTP','SQL'].includes(s.kind)).map(s=>s.id);
    // Compare IDs independently of validity of another check section, so an
    // invalid Browser Check does not make an otherwise valid Suite mutable.
    if(ss.checkIds.length!==allCheckIds.length||ss.checkIds.some(k=>!allCheckIds.includes(k))||ss.run!==(intent==='RUN'))add(suiteSection.id,'NO_COVERAGE');
  }
  if(variableSection){
    const actual=[...checks.values()].flatMap(c=>Array.from(outputs(c)).map(name=>c.key+':'+name));
    for(const entry of variableSection.variables){if(checks.has(entry.checkId)&&!actual.includes(entry.checkId+':'+entry.name))add(variableSection.id,'INVALID_DEPENDENCY');}
    if(actual.some(x=>!variableSection.variables.some(v=>v.checkId+':'+v.name===x)))add(variableSection.id,'INVALID_DEPENDENCY');
  }else if([...checks.values()].some(c=>outputs(c).size))global.push('MISSING_SECTION');
  if(dependencies){
    for(const m of dependencies.mappings){
      const source=checks.get(m.sourceKey),target=checks.get(m.targetKey);
      if(source&&!outputs(source).has(m.outputVariable)||target&&!JSON.stringify(target.steps).includes('{{'+m.targetVariable+'}}'))add(dependencies.id,'INVALID_DEPENDENCY');
    }
    if(detected.has('DEPENDENCIES')&&!dependencies.mappings.length)add(dependencies.id,'INVALID_DEPENDENCY');
  }
  if(scheduleSection?.schedule){
    const s=scheduleSection.schedule,prompt=ctx.prompt.toLocaleLowerCase(),parts=s.cron.trim().split(/\s+/);
    const explicitTime=/(?:на\s+|в\s+|at\s+)(\d{1,2})(?::(\d{2})|\s+(?:утра|вечера|час[\p{L}]*))/iu.exec(prompt);
    if(explicitTime){let hours=Number(explicitTime[1]);if(explicitTime[0].includes('вечера')&&hours<12)hours+=12;
      if(parts[0]!==String(Number(explicitTime[2]??'0'))||parts[1]!==String(hours))add(scheduleSection.id,'EXPECTATION_MISMATCH');}
    if(/ежедневн|кажд[\p{L}]*\s+день|daily|every day/iu.test(prompt)&&parts.slice(2).some(x=>x!=='*'))add(scheduleSection.id,'EXPECTATION_MISMATCH');
    if(/по\s+москве|московск[\p{L}]*\s+врем|europe\/moscow/iu.test(prompt)&&s.timezone!=='Europe/Moscow')add(scheduleSection.id,'EXPECTATION_MISMATCH');
  }
  const passiveIntent=genericPassiveIntent(ctx.prompt);
  if(passiveSection&&passiveIntent!=='REQUESTED')add(passiveSection.id,'NO_COVERAGE');
  if(passiveIntent==='REQUESTED'&&!passiveSection)global.push('MISSING_SECTION');
  if(passiveSection&&!suiteSection?.suite?.run)add(passiveSection.id,'NO_COVERAGE');
  let operation:Compound|null=null;
  if(!global.length&&!errors.size&&suiteSection?.suite){
    try{
      const order=suiteSection.suite.checkIds.map(k=>checks.get(k)!);
      const candidate=genericOperationSchema.parse({kind:'CREATE_WORKFLOW',name:suiteSection.suite.name,checks:order.map(({key,name,url,steps})=>({key,name,url,steps})),
        mappings:dependencies?.mappings.map(m=>({sourceKey:m.sourceKey,outputVariable:m.outputVariable,targetKey:m.targetKey,targetVariable:m.targetVariable,required:m.required,...(m.expectedType?{expectedType:m.expectedType}:{})}))??[],
        run:suiteSection.suite.run,passive:passiveSection?.passive===true,...(scheduleSection?.schedule?{schedule:scheduleSection.schedule}:{}),
        browserRequests:order.flatMap(c=>c.browserRequests)});
      if(candidate.kind!=='CREATE_WORKFLOW')fail('INVALID_SECTION');
      compoundReferenceConfig(candidate,Object.fromEntries(candidate.checks.map(c=>[c.key,c.key])));
      operation=candidate;
    }catch{if(dependencies)add(dependencies.id,'INVALID_DEPENDENCY');else add(suiteSection.id,'INVALID_SECTION');}
  }
  for(const view of requirementViews)if(errors.has(view.sectionId))view.status='UNMET';
  for(const view of sectionViews){
    view.requirementIds=requirementViews.filter(r=>r.sectionId===view.id).map(r=>r.id);
    view.reasonCodes=errors.get(view.id)??[];view.status=view.reasonCodes.length?'ERROR':'VALID';
    if(view.status==='VALID'){
      const section=valid.get(view.id)!;const c=checks.get(view.id);
      // Persist only already typed, validated plan pieces. Do not retain or
      // serialize invalid provider content, raw body data, or model errors.
      view.preview=c?{name:c.name,url:c.url,steps:c.steps.map(s=>({action:s.action,...(s.selector?{selector:s.selector}:{}),
        ...(s.expected!==undefined?{expected:s.expected}:{}),...(s.http?{method:s.http.method,url:s.http.url,assertions:s.http.assertions,captures:s.http.capture?.map(cap=>({source:cap.source,saveAs:cap.saveAs}))}:{}),
        ...(s.sql?{sql:s.sql,assertion:s.assertion,connectionId:s.databaseConnectionId}:{}),...(s.saveAs?{saveAs:s.saveAs}:{})}))}:
        section.kind==='SCHEDULE'?{...section.schedule,enabled:false}:section.kind==='SUITE'?section.suite:section.kind==='VARIABLES'?section.variables:
        section.kind==='DEPENDENCIES'?section.mappings:section.passive;
    }else valid.delete(view.id);
  }
  const reasonCodes=unique(global);
  const ready=!!operation&&!reasonCodes.length&&sectionViews.every(s=>s.status==='VALID')&&requirementViews.every(r=>r.status==='COVERED');
  const draft:PlanningDraft={version:1,phase:ready?'READY':'BLOCKED',attempts,requirements:requirementViews,sections:sectionViews,reasonCodes,
    ...(!ready?{question:plainQuestion(ctx)}:{})};
  // We can only repair identifiable invalid sections; missing/invalid
  // manifest evidence cannot be invented by a correction call.
  const repairIds=reasonCodes.length?[]:sectionViews.filter(s=>s.status==='ERROR').map(s=>s.id);
  return {draft,valid,operation:ready?operation:null,repairIds,repairEvidence,envelope};
}
function declaredExpectations(section:ModelSection){
  if(!section.check)return [];
  const c=section.check;
  return [
    ...c.browserActions.filter(a=>a.action.startsWith('assert')&&a.expected!==null).map(a=>genericDigest({type:a.action,expected:a.expected,exact:a.exact})),
    ...c.httpRequests.flatMap(r=>r.assertions.filter(a=>a.expected!==null||a.expectedType!==null).map(a=>genericDigest({type:a.type,path:a.path,name:a.name,expected:a.expected,expectedType:a.expectedType}))),
    ...c.sqlQueries.filter(q=>q.expected!==null).map(q=>genericDigest({type:q.assertionType,expected:q.expected,column:q.column}))
  ];
}
export function mergeSectionRepair(_initial:SectionEnvelope,repair:z.infer<typeof sectionalRepairSchema>,validation:Validation){
  const initial=validation.envelope;
  const target=new Set(validation.repairIds);
  if(!target.size||repair.sections.length!==target.size||new Set(repair.sections.map(s=>s.id)).size!==target.size||
    repair.sections.some(s=>!target.has(s.id)||initial.sections.find(x=>x.id===s.id)?.kind!==s.kind))fail('CORRECTION_REJECTED');
  for(const item of repair.sections){
    const original=initial.sections.find(s=>s.id===item.id)!;
    if(genericDigest([...item.requirementIds].sort())!==genericDigest([...original.requirementIds].sort()))fail('CORRECTION_REJECTED');
    // A selector/schema correction must not silently change previously
    // declared assertion values. An explicitly detected user-literal mismatch
    // can be repaired, but final validation must prove the original quote.
    const reasons=validation.draft.sections.find(s=>s.id===item.id)?.reasonCodes??[];
    if(!reasons.includes('EXPECTATION_MISMATCH')){
      const after=new Set(declaredExpectations(item));
      if(declaredExpectations(original).some(x=>!after.has(x)))fail('CORRECTION_REJECTED');
      if(original.schedule&&item.schedule&&(original.schedule.cron!==item.schedule.cron||original.schedule.timezone!==item.schedule.timezone))fail('CORRECTION_REJECTED');
    }
  }
  const replacements=repair.requirements;
  if(replacements.length!==validation.repairEvidence.size||new Set(replacements.map(r=>r.id)).size!==replacements.length)fail('CORRECTION_REJECTED');
  for(const r of replacements){
    const before=initial.requirements.find(x=>x.id===r.id),allowed=validation.repairEvidence.get(r.id);
    if(!before||!allowed||before.kind!==r.kind||before.sectionId!==r.sectionId||!target.has(r.sectionId)||!anchorUserQuote(r.quote,allowed))fail('CORRECTION_REJECTED');
  }
  const requirements=initial.requirements.map(r=>replacements.find(x=>x.id===r.id)??r);
  const corrected=initial.sections.map(s=>target.has(s.id)?repair.sections.find(r=>r.id===s.id)!:s);
  // Repair can change only invalid IDs. The previously accepted manifest,
  // section order and every byte of valid sections remain immutable.
  for(const [id,section] of validation.valid)if(genericDigest(corrected.find(s=>s.id===id))!==genericDigest(section))fail('CORRECTION_REJECTED');
  return {...initial,requirements,sections:corrected,question:repair.question};
}
export const sectionalPlannerInstructions=
  'Produce a direct structured compound draft. Keep every independently valid section even if another section needs clarification. '+
  'Requirements: list exact verbatim short user evidence quotes covering each action, assertion, capture, dependency, Suite, schedule, passive request. Use unique IDs and each section requirementIds refers only to its own requirements. '+
  'Checks: separate BROWSER, HTTP and SQL sections with unique id, check.name/url and only the corresponding action/request/query array; all unrelated fields null or []. Use existing Step actions, no code. For browser visible labels use selector.kind ROLE + explicit role/label, or TEXT + exact human-provided label. CSS only when explicitly supplied. Server constructs and validates ordinary selectors; never output page.* expressions or infer identifiers. For goto use value=exact URL, selector/expected/exact/captureName/captureSource/attributeName all null. For click use selector={kind:ROLE,role:button,label:exact user-visible label,css:null}, all other action fields null. For assertVisible use selector={kind:TEXT,role:null,label:exact visible text,css:null}, value/expected/exact/captureName/captureSource/attributeName all null. For assertText use a grounded selector and expected=exact expected text; independent assertions retain target and expected values. For HTTP assertion type use ordinary names statusEquals, jsonPathEquals, jsonPathExists, jsonPathType, jsonArrayLength, headerExists/headerEquals/headerContains, textContains/textEquals, responseTimeLessThan. Use path e.g. $.count and correctly typed expected. Capture: source jsonPath/path or status/header, saveAs uppercase. For SQL use existing read-only connection ID (or the exact unique connection display name literally provided by the user), SELECT only. rowCountEquals has expected=string literal digits, column/rowIndex/saveResultAs/saveResultType/saveColumn null unless an explicit capture is requested. For SQL-only check use url=about:blank. Use named :PARAM with parameters [{"name":"PARAM","value":"{{VARIABLE}}"}], assertionType rowCountEquals/columnEquals/columnContains/columnNotNull/rowCountGreaterThan/empty/notEmpty. For expected counts taken from a captured variable, the ordinary rowCountEquals/rowCountGreaterThan requires literal digits. Use read-only SELECT COUNT(*) AS alias with columnEquals, column alias, and expected {{VARIABLE}} when a dynamic captured count is requested. Preserve its actual forward mapping. Never invent SQL schema; user must supply table/contract. '+
  'VARIABLES lists every produced capture by checkId/name. DEPENDENCIES maps sourceKey/outputVariable from earlier Check to targetKey/targetVariable of later Check (actual target consumes {{VAR}}). SUITE lists all check IDs exactly once in order and run=true only if requested. SCHEDULE has name, five-field cron and IANA timezone; it is a disabled draft (separate explicit activation). PASSIVE true only if explicitly requested, using saved observations. Include only requested sections or needed explicit dependencies; no speculative mutations. If one section is invalid or unknown, keep other sections and ask one meaningful question. No active security probes, shell, JavaScript, or arbitrary execution. Nothing is executed before human approval.';

const fixedVariable='WT_CAPTURE_1';
const emptyFixedSection=(i:string,kind:SectionKind,req:Requirement[]):ModelSection=>({id:i,kind,title:kind,requirementIds:req.filter(r=>r.sectionId===i).map(r=>r.id),check:null,variables:[],mappings:[],suite:null,schedule:null,passive:null});

/** Extract independent, exact user spans before the technical model call.
 * This intentionally handles the unambiguous single-source numeric count
 * profile; other compound shapes retain the existing sectional planner.
 * No table/field/path or literal is inferred from a fixture or from a model.
 */
export function prepareFixedCountContract(ctx:SectionContext):FixedCountContract|null{
 const p=ctx.prompt,cs=clauses(p),families=hasRequestedFamily(p);
 if(!families.has('HTTP')||!families.has('SQL')||!families.has('DEPENDENCIES')||
   !/(?:числ[оа]|количеств[оа]|count).{0,55}(?:строк|запис|rows)|(?:строк|запис|rows).{0,55}(?:числ[оа]|количеств[оа]|count)/iu.test(p)||
   !/(?:переменн|полученн|сохран[её]н|captur)/iu.test(p))return null;
 const http=cs.filter(c=>/\b(?:api|http)\b|эндпоинт/iu.test(c.replace(/https?:\/\/[^\s]+/g,' '))&&statedUrls(c).length);
 if(http.length!==1)return null;
 const urls=statedUrls(http[0]);if(urls.length!==1)return null;
 const target=urls[0];
 // Only one explicit GET-like request and one whole-table SQL count.
 // Other verbs, extra assertions with different semantics, additional SQL
 // checks or explicit reverse ordering stay in the general planner.
 if(/\b(?:POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b|\b(?:header|latency|response time)\b|заголов[\p{L}]*\s+ответ|время\s+ответа/iu.test(p))return null;
 const status=unique([...p.matchAll(/\bHTTP\s*([1-5]\d\d)\b/gi)].map(m=>Number(m[1])));
 if(status.length!==1)return null;
 const fields=Array.from(p.replace(/https?:\/\/[^\s]+/g,' ').matchAll(/(?:\bполе\s+)?\b([A-Za-z_][A-Za-z0-9_]*)\b\s*(?:—|–|=|равно|равен|равна|equals)\s*(да|нет|true|false|-?\d+(?:[.,]\d+)?|[«„"][^»“"]+[»“"]|[A-Za-z][A-Za-z0-9_-]*(?=\s*[,.;]|\s*$))/giu),m=>{
   const raw=m[2],lc=raw.toLowerCase(),value=lc==='да'||lc==='true'?true:lc==='нет'||lc==='false'?false:/^-?\d/.test(raw)?Number(raw.replace(',','.')):/^[«„"]/u.test(raw)?raw.slice(1,-1):raw;
   return {field:m[1],value};
 });
 if(!fields.length||fields.length>16||new Set(fields.map(f=>f.field)).size!==fields.length)return null;
 const explicit=unique([...p.matchAll(/сохрани[\p{L}]*\s+значение\s+поля\s+([A-Za-z_][A-Za-z0-9_]*)|capture\s+(?:the\s+)?(?:value\s+of\s+)?field\s+([A-Za-z_][A-Za-z0-9_]*)/giu)].map(m=>m[1]??m[2]));
 const numeric=fields.filter(f=>typeof f.value==='number');
 const field=explicit.length===1?explicit[0]:!explicit.length&&numeric.length===1?numeric[0].field:null;
 if(!field||!numeric.some(f=>f.field===field)||/(?:не\s+(?:сохраняй|передавай)|без\s+передачи)/iu.test(p))return null;
 const tables=unique([...p.matchAll(/(?:таблиц[еуы]|table)\s+([A-Za-z_][A-Za-z0-9_]*)/giu)].map(m=>m[1]));
 const connections=Object.entries(ctx.connectionNames??{}).filter(([id,name])=>ctx.connectionIds.includes(id)&&name&&p.includes(name));
 if(tables.length!==1||connections.length!==1)return null;
 // Only an explicitly unfiltered whole-table count; unsupported SQL details
 // go through the ordinary planner rather than silently dropping a predicate.
 const sqlClause=cs.find(c=>c.includes(tables[0])&&/(?:числ|количеств|count)/iu.test(c));
 if(!sqlClause||/(?:\bwhere\b|фильтр|статус|только\s+(?:открыт|актив)|услови|за\s+последн)/iu.test(sqlClause))return null;
 const link=cs.find(c=>/переда[йть][\p{L}]*|сравни[\p{L}]*|совпада[\p{L}]*|expected row count/iu.test(c)&&/(?:переменн|api|полученн|сохран[её]н)/iu.test(c));
 const scheduleClause=cs.find(c=>/расписани|schedule/iu.test(c)&&/(?:ежедневн|кажд[\p{L}]*\s+день|daily)/iu.test(c));
 const suiteClause=cs.find(c=>/объедини|набор|suite|собери\s+последовательно/iu.test(c)&&!/(?:расписани|schedule)/iu.test(c))??cs.find(c=>/набор|suite/iu.test(c));
 const captureClause=cs.find(c=>explicit.length>0&&c.includes(field)&&/сохрани|capture/iu.test(c))??link;
 if(!link||!suiteClause||!captureClause||sectionalRunIntent(p)==='AMBIGUOUS')return null;
 const slots:FixedCountContract['slots']=[{id:'http',kind:'HTTP'},{id:'sql',kind:'SQL'}];
 const browserIntent:z.infer<typeof fixedBrowserIntent>[]=[];
 const browserClauses=cs.filter(c=>/браузер|\bui\b|открой|нажм|кнопк|введи|проверь.*(?:текст|видимость)|появ[\p{L}]*\s+сообщени/iu.test(c)&&!/(?:suite|набор|расписани)/iu.test(c));
 if(families.has('BROWSER')){
  if(!browserClauses.length||unique(browserClauses.flatMap(statedUrls)).length!==1)return null;
  const uiPosition=p.indexOf(statedUrls(browserClauses.find(c=>statedUrls(c).length)!)[0]);
  const apiPosition=p.indexOf(target);
  // Preserve the expressed order of the technical targets. A count source
  // must precede its consumer. Do not silently rearrange explicit SQL-first
  // or other ambiguous sequences.
  const sqlPosition=p.indexOf(sqlClause);
  if(apiPosition>sqlPosition||/SQL\s*[,→-]+\s*(?:API|HTTP)/iu.test(p))return null;
  if(uiPosition<apiPosition)slots.unshift({id:'browser',kind:'BROWSER'});
  else if(uiPosition<sqlPosition)slots.splice(1,0,{id:'browser',kind:'BROWSER'});
  else slots.push({id:'browser',kind:'BROWSER'});
  // This compact profile supports exact, simple user-authored visible UI
  // actions only. Preserve every label and entered value, and fall back
  // to the general planner for additional/ambiguous browser behaviors.
  const text=browserClauses.join(' ');
  const quote='[«„"]([^»“"]{1,120})[»“"]';
  const actions:{at:number,intent:z.infer<typeof fixedBrowserIntent>}[]=[{at:text.indexOf(statedUrls(browserClauses.find(c=>statedUrls(c).length)!)[0]),intent:{action:'GOTO',label:null,value:statedUrls(browserClauses.find(c=>statedUrls(c).length)!)[0]}}];
  for(const [pattern,reverse] of [[new RegExp('введи\\s+'+quote+'\\s+в\\s+поле\\s+'+quote,'giu'),true],[new RegExp('в\\s+поле\\s+'+quote+'\\s+введи\\s+'+quote,'giu'),false]] as const)
   for(const m of text.matchAll(pattern))actions.push({at:m.index!,intent:{action:'FILL',label:reverse?m[2]:m[1],value:reverse?m[1]:m[2]}});
  for(const m of text.matchAll(new RegExp('нажми\\s+кнопку\\s+'+quote,'giu')))actions.push({at:m.index!,intent:{action:'CLICK',label:m[1],value:null}});
  for(const m of text.matchAll(new RegExp('(?:видимост[ьи]\\s+текста|виден\\s+текст|появ(?:ляется|илось)\\s+сообщение)\\s+'+quote,'giu')))actions.push({at:m.index!,intent:{action:'VISIBLE_TEXT',label:m[1],value:null}});
  const labels=[...text.matchAll(new RegExp(quote,'gu'))].map(m=>m[1]);
  const used=actions.flatMap(a=>[a.intent.label,...(a.intent.action==='FILL'?[a.intent.value]:[])]).filter((x):x is string=>x!==null);
  if(!actions.some(a=>a.intent.action==='VISIBLE_TEXT')||labels.length!==used.length||labels.some(l=>!used.includes(l))||
    /(?:скриншот|ожидай|прокрут|выбери|чекбокс|assert\\s+(?:count|title)|заголовок|наведи|проверь\\s+количеств)/iu.test(text))return null;
  browserIntent.push(...actions.sort((a,b)=>a.at-b.at).map(a=>a.intent));
 }
 const req:Requirement[]=[];
 const add=(kind:RequirementKind,quote:string,sectionId:string)=>{
  if(!quote||quote.length>400||!anchorUserQuote(quote,ctx.humanRequests))return false;
  req.push({id:'r'+(req.length+1),kind,quote,description:quote,sectionId});return true;
 };
 for(const c of browserClauses){
  const match=/(?:и\s+)?(?:убедись|проверь|assert|verify)(?=\s|,)/iu.exec(c);
  if(match){const before=c.slice(0,match.index).trim().replace(/,\s*$/,'');if(before&&!add('BROWSER_ACTION',before,'browser'))return null;
   if(!add('BROWSER_ASSERTION',c.slice(match.index).trim(),'browser'))return null;
  }else if(!add('BROWSER_ACTION',c,'browser'))return null;
 }
 if(families.has('BROWSER')&&!req.some(r=>r.kind==='BROWSER_ASSERTION'))return null;
 // Exact status and every field/value get their own anchors; semicolon
 // separated clauses no longer need to be reassembled into fabricated quotes.
 const statusQuote=new RegExp('HTTP\\s*'+status[0],'i').exec(p)?.[0];
 if(!statusQuote||!add('HTTP_ASSERTION',statusQuote,'http'))return null;
 for(const f of fields){
  const raw=cs.find(c=>new RegExp('\\b'+f.field+'\\b\\s*(?:—|–|=|равно|равен|равна|equals)','iu').test(c));
  // Extract the exact field/literal fragment, not an entire multi-family clause.
  const quoted=raw?.match(new RegExp('\\b'+f.field+'\\b\\s*(?:—|–|=|равно|равен|равна|equals)\\s*(?:[«„"][^»“"]+[»“"]|[-\\d.,]+|[\\p{L}\\w-]+)','iu'))?.[0]?.replace(/[.,]+$/,'');
  if(!quoted||!add('HTTP_ASSERTION',quoted,'http'))return null;
 }
 if(!add('SQL_ASSERTION',sqlClause,'sql')||!add('VARIABLE',captureClause,'variables')||!add('DEPENDENCY',link,'dependencies')||!add('SUITE',suiteClause,'suite'))return null;
 let schedule:FixedCountContract['schedule']=null;
 if(families.has('SCHEDULE')){
  const time=scheduleClause?.match(/(?:на\s+|в\s+|at\s+)(\d{1,2})(?::(\d{2})|\s+(?:утра|вечера|час[\p{L}]*))/iu);
  if(!scheduleClause||!time||!/по\s+москве|московск[\p{L}]*\s+врем|europe\/moscow/iu.test(p)||!/(?:выключен|черновик|отключен|disabled)/iu.test(p))return null;
  let hour=Number(time[1]);if(time[0].includes('вечера')&&hour<12)hour+=12;
  const minute=Number(time[2]??0);if(hour>23||minute>59)return null;
  schedule={name:'Daily workflow',cron:minute+' '+hour+' * * *',timezone:'Europe/Moscow'};
  if(!add('SCHEDULE',scheduleClause,'schedule'))return null;
 }
 const passive=genericPassiveIntent(p)==='REQUESTED';
 if(passive){const c=cs.find(c=>genericPassiveIntent(c)==='REQUESTED');if(!c||!add('PASSIVE',c,'passive'))return null;}
 if(req.length>40)return null;
 return {requirements:req,slots,field,target,table:tables[0],connectionId:connections[0][0],expectedStatus:status[0],fields,browserIntent,order:slots.map(x=>x.id),run:sectionalRunIntent(p)==='RUN',schedule,passive};
}
/** Assemble deterministic captures and mappings from fixed requirements.
 * The authored checks remain subject to the same StepSchema, scope checks,
 * full binding and human approval. A dynamic SQL assertion must consume the
 * actual captured value, not a literal or a substitute query.
 */
export function fixedCountEnvelope(contract:FixedCountContract,technical:FixedTechnical):SectionEnvelope{
 const req=contract.requirements,sections:ModelSection[]=[];
 if(new Set(technical.sections.map(s=>s.id)).size!==technical.sections.length||technical.sections.some(s=>!contract.slots.some(x=>x.id===s.id)))fail('INVALID_SECTION');
 for(const slot of contract.slots){
  const section=emptyFixedSection(slot.id,slot.kind,req);
  const c=technical.sections.find(s=>s.id===slot.id)?.check;
  if(c){section.check={...c,...(slot.kind==='SQL'?{url:'about:blank'}:{}),httpRequests:c.httpRequests.map(r=>({...r,captures:[]}))};
   if(slot.kind==='HTTP'){
    const requests=section.check.httpRequests;
    if(requests.length===1&&requests[0].method==='GET'&&requests[0].url===contract.target){
     requests[0].captures=[{source:'jsonPath',path:'$.'+contract.field,headerName:null,saveAs:fixedVariable}];
    }
   }
  }
  sections.push(section);
 }
 const vars=emptyFixedSection('variables','VARIABLES',req);vars.variables=[{checkId:'http',name:fixedVariable}];sections.push(vars);
 const dep=emptyFixedSection('dependencies','DEPENDENCIES',req);dep.mappings=[{sourceKey:'http',outputVariable:fixedVariable,targetKey:'sql',targetVariable:fixedVariable,required:true,expectedType:'number'}];sections.push(dep);
 const suite=emptyFixedSection('suite','SUITE',req);suite.suite={name:'Compound workflow',checkIds:contract.order,run:contract.run};sections.push(suite);
 if(contract.schedule){const sch=emptyFixedSection('schedule','SCHEDULE',req);sch.schedule=contract.schedule;sections.push(sch);}
 if(contract.passive){const pa=emptyFixedSection('passive','PASSIVE',req);pa.passive=true;sections.push(pa);}
 return {requirements:req,sections,question:null,explanation:technical.explanation};
}
export function validateFixedCount(contract:FixedCountContract,technical:FixedTechnical,ctx:SectionContext,attempts:1|2):Validation{
 const envelope=fixedCountEnvelope(contract,technical);
 const broken=new Map<string,string>();
 const h=envelope.sections.find(s=>s.id==='http')?.check?.httpRequests??[];
 const q=envelope.sections.find(s=>s.id==='sql')?.check?.sqlQueries??[];
 if(contract.browserIntent.length){
  const actions=envelope.sections.find(s=>s.id==='browser')?.check?.browserActions??[];
  const actual=actions.map(a=>({action:a.action==='goto'?'GOTO':a.action==='fill'?'FILL':a.action==='click'?'CLICK':a.action==='assertVisible'?'VISIBLE_TEXT':'OTHER',
   label:a.selector?.label??null,value:a.value}));
  if(genericDigest(actual)!==genericDigest(contract.browserIntent))broken.set('browser','BROWSER_CONTRACT_MISMATCH');
 }
 if(h.length!==1||h[0].method!=='GET'||h[0].url!==contract.target||h[0].bodyJson!==null||
   h[0].assertions.length!==contract.fields.length+1||!h[0].assertions.some(a=>a.type==='statusEquals'&&a.expected===contract.expectedStatus)||
   contract.fields.some(f=>!h[0].assertions.some(a=>a.type==='jsonPathEquals'&&a.path==='$.'+f.field&&a.expected===f.value)))broken.set('http','HTTP_CONTRACT_MISMATCH');
 // Exact unfiltered COUNT(*) over the user-named table; never accept a
 // different query, fixed value, row-count-for-aggregate, or omitted comparison.
 const table=contract.table.replace(/[.*+?^\$\{\}()|[\]\\]/g,'\\$&');
 const count=new RegExp('^\\s*SELECT\\s+COUNT\\s*\\(\\s*\\*\\s*\\)\\s+AS\\s+([A-Za-z_][A-Za-z0-9_]*)\\s+FROM\\s+'+table+'\\s*$','i');
 const match=q.length===1?count.exec(q[0].sql):null;
 if(!match||q[0].connectionId!==contract.connectionId||q[0].assertionType!=='columnEquals'||q[0].column!==match[1]||q[0].expected!=='{{'+fixedVariable+'}}'||
   q[0].parameters.length||q[0].rowIndex!==0&&q[0].rowIndex!==null||q[0].saveResultAs!==null)broken.set('sql','SQL_CAPTURE_MISMATCH');
 const v=validateSectionEnvelope(envelope,ctx,attempts);
 v.repairIds=v.repairIds.filter(id=>contract.slots.some(s=>s.id===id));
 if(!broken.size)return v;
 v.operation=null;v.draft.phase='BLOCKED';v.draft.question=ctx.language==='ru'?'Требования распознаны. Технический план отмеченных разделов не прошёл проверку; уже предоставленные данные повторять не нужно. Ничего не создано и не запускалось.':'Requirements were extracted. The marked technical sections failed validation; there is no need to repeat the provided information. Nothing was created or run.';
 for(const [key,reason] of broken){
  const section=v.draft.sections.find(s=>s.id===key)!;section.status='ERROR';section.reasonCodes=unique([...section.reasonCodes,reason]);delete section.preview;v.valid.delete(key);
  for(const r of v.draft.requirements.filter(r=>r.sectionId===key))r.status='UNMET';
 }
 // Derived manifests are fixed by the server, not sent for technical repair.
 v.repairIds=unique([...v.repairIds,...broken.keys()]).filter(id=>contract.slots.some(s=>s.id===id));
 return v;
}
export function mergeFixedTechnical(original:FixedTechnical,repair:FixedTechnical,validation:Validation):FixedTechnical{
 const target=new Set(validation.repairIds);if(!target.size||repair.sections.length!==target.size||new Set(repair.sections.map(s=>s.id)).size!==target.size||repair.sections.some(s=>!target.has(s.id)))fail('CORRECTION_REJECTED');
 const sections=[...original.sections.filter(s=>!target.has(s.id)),...repair.sections];
 for(const item of repair.sections){
  const before=original.sections.find(s=>s.id===item.id);
  if(!before?.check||!item.check)continue;
  const reasons=validation.draft.sections.find(s=>s.id===item.id)?.reasonCodes??[];
  if(!reasons.some(r=>['EXPECTATION_MISMATCH','HTTP_CONTRACT_MISMATCH','SQL_CAPTURE_MISMATCH'].includes(r))){
   const old=before.check.browserActions.filter(a=>a.action.startsWith('assert')).map(a=>genericDigest({type:a.action,expected:a.expected}));
   const next=new Set(item.check.browserActions.filter(a=>a.action.startsWith('assert')).map(a=>genericDigest({type:a.action,expected:a.expected})));
   if(old.some(x=>!next.has(x)))fail('CORRECTION_REJECTED');
  }
 }
 return {...original,sections};
}

export function compileFixedTechnical(contract:FixedCountContract,model:FixedModel):FixedTechnical{
 const make=(name:string,url:string):z.infer<typeof fixedCheck>=>({name,url,browserActions:[],httpRequests:[],sqlQueries:[],browserRequests:[]});
 const sections=model.sections.map(s=>{
  const slot=contract.slots.find(x=>x.id===s.id);
  if(!slot)return {id:s.id,check:null};
  // Invalid/missing payload is local to this slot. Nothing from another
  // slot is interpreted as an action here.
  const c=make(s.name,'about:blank');
  if(slot.kind==='BROWSER'){
   if(!s.browser.length||s.http||s.sql)return {id:s.id,check:null};
   for(const a of s.browser){
    if(a.action==='GOTO'&&a.value&&!a.label){
     c.url=a.value;c.browserActions.push({action:'goto',selector:null,value:a.value,expected:null,exact:null,captureName:null,captureSource:null,attributeName:null});
    }else if(a.action==='FILL'&&a.label&&a.value!==null||a.action==='CLICK'&&a.label&&a.value===null||a.action==='VISIBLE_TEXT'&&a.label&&a.value===null){
     c.browserActions.push({action:a.action==='FILL'?'fill':a.action==='CLICK'?'click':'assertVisible',
      selector:a.action==='VISIBLE_TEXT'?{kind:'TEXT',role:null,label:a.label,css:null}:{kind:'ROLE',role:a.action==='FILL'?'textbox':'button',label:a.label,css:null},value:a.value,expected:null,exact:null,captureName:null,captureSource:null,attributeName:null});
    }else return {id:s.id,check:null};
   }
  }else if(slot.kind==='HTTP'){
   if(!s.http||s.browser.length||s.sql)return {id:s.id,check:null};
   c.url=s.http.url;c.httpRequests=[{method:s.http.method,url:s.http.url,bodyJson:null,assertions:[
     {type:'statusEquals',path:null,name:null,expected:s.http.status,expectedType:null},...s.http.fields.map(f=>({type:'jsonPathEquals',path:'$.'+f.field,name:null,expected:f.value,expectedType:null}))]}];
  }else{
   if(!s.sql||s.browser.length||s.http||s.sql.table!==contract.table)return {id:s.id,check:null};
   // The typed intent is deliberately COUNT_ALL/actual API value, not raw SQL.
   // table passed exact user-derived identifier and cannot be substituted.
   c.sqlQueries=[{connectionId:contract.connectionId,sql:'SELECT COUNT(*) AS count FROM '+contract.table,parameters:[],assertionType:'columnEquals',expected:'{{'+fixedVariable+'}}',column:'count',rowIndex:0,saveResultAs:null,saveResultType:null,saveColumn:null}];
  }
  return {id:s.id,check:c};
 });
 return {sections,explanation:model.explanation};
}
export const fixedModelInstructions='Return section IDs exactly as supplied, and short names. Use only one payload per section: browser array OR http OR sql; unused browser=[], http=null, sql=null. Browser ordered ordinary actions: GOTO with label=null and exact URL in value; FILL with exact user field label and exact input in value; CLICK with exact user button label and value=null; VISIBLE_TEXT with label=exact requested visible text, value=null. Do not invent labels or add actions. HTTP: method GET, exact target URL, status integer, fields each exact field and JSON typed value, no captures or mappings. SQL: table exact requested identifier, operation COUNT_ALL, expectedSource API_CAPTURE. Backend constructs the read-only SQL, binds the approved connection, creates capture/mapping using the fixed contract. Do not invent requirements or change expected values. Omit a section if unavailable rather than guessing. Nothing is executed before approval.';
