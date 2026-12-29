import type {Step} from '../types/step';
import {StepSchema} from '../schemas/test.schema';
import {validateStepRequirements} from '../utils/step-validation';
import {WorkspaceError,safeWorkspaceText} from './ai-workspace-policy';
import {isQualityStep} from './ai-workspace-quality';
import {genericEqual,genericSafeLocator,genericAuthoredLocatorsGrounded,genericScopedUrl,validateGenericSteps,type GenericOperation} from './ai-workspace-generic-policy';
const bad=()=>new WorkspaceError(400,'INVALID_RESPONSE');
const draftActions=new Set(['goto','click','fill','press','keyboardPress','selectOption','assertVisible','assertHidden','assertText','assertValue','assertURL','assertTitle','assertChecked','assertCount','waitForSelector']);
export function draftUrl(value:string){if(value==='about:blank')return value;try{const u=new URL(value);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.hash||!safeWorkspaceText(value,1024))throw Error();return u.href;}catch{throw bad();}}
/** Authoring-only: derive an origin list solely for validation of syntax, never store it as Security Scope or authorize a Run. */
export function validateAuthoredDraftSteps(steps:Step[],requests:readonly string[],allowQuality=false){
 if(steps.length>40||!genericAuthoredLocatorsGrounded(steps,requests))throw bad();
 const origins=new Set<string>();
 for(const step of steps){
  if(!(draftActions.has(step.action)||allowQuality&&isQualityStep(step))||!safeWorkspaceText(JSON.stringify(step),30000)||validateStepRequirements(step))throw bad();
  for(const raw of [step.action==='goto'?step.value:null,step.action==='httpRequest'?step.http?.url:null,step.action==='uploadFile'?step.upload?.mutationUrl:null])if(raw){const url=draftUrl(raw);if(url==='about:blank')throw bad();origins.add(new URL(url).origin);}
  if(step.action==='fill'&&/password|passwd|secret|token|credential|cookie/i.test(step.selector??'')&&!/^\{\{[A-Z][A-Z0-9_]*\}\}$/.test(step.value??''))throw bad();
  if(step.http?.auth&&step.http.auth.type!=='none')throw bad();
 }
 if(steps.length)validateGenericSteps(steps,[...origins],30000);
 return steps;
}
export function authoredDraftSteps(op:GenericOperation):Step[]{return op.kind==='CREATE_DRAFT'?op.steps as Step[]:op.kind==='EDIT_DRAFT'?op.edits.flatMap(e=>e.kind==='APPEND'||e.kind==='INSERT'?e.steps as Step[]:[]):[];}
export function applyInteractiveEdits(original:Step[],op:Extract<GenericOperation,{kind:'EDIT_DRAFT'}>,requests:readonly string[],allowQuality=false){
 const copy=structuredClone(original);
 for(const edit of op.edits){
  if(edit.kind==='APPEND'||edit.kind==='INSERT'){
   if(edit.kind==='INSERT'&&edit.index>copy.length)throw bad();
   const steps=validateAuthoredDraftSteps(edit.steps as Step[],requests,allowQuality);
   copy.splice(edit.kind==='APPEND'?copy.length:edit.index,0,...steps);
  }else if(edit.kind==='MOVE'){
   if(edit.from>=copy.length||edit.to>=copy.length)throw bad();
   const [item]=copy.splice(edit.from,1);copy.splice(edit.to,0,item);
  }else if(edit.kind==='REMOVE'){
   if(edit.index>=copy.length||!requests.some(text=>/(?:удал|убери|убрать|remove|delete)/iu.test(text)))throw bad();copy.splice(edit.index,1);
  }else if(edit.kind==='PATCH'){
   if(edit.index>=copy.length||!Object.keys(edit.patch).length)throw bad();
   // Only the requested fields change; existing options and all other step parameters remain intact.
   const before=copy[edit.index];if(isQualityStep(before))throw bad();const next={...before,...edit.patch,...(edit.patch.options?{options:{...before.options,...edit.patch.options}}:{})} as Step;
   if(edit.patch.selector)delete next.selectorCandidates;
   if(edit.patch.selector){if(!genericSafeLocator(edit.patch.selector)||!genericAuthoredLocatorsGrounded([{action:next.action,selector:edit.patch.selector} as Step],requests))throw bad();}
   if(!genericEqual(StepSchema.parse(next),next)||validateStepRequirements(next))throw bad();
   if(edit.patch.value!==undefined&&next.action==='goto')draftUrl(edit.patch.value);
   if(next.action==='fill'&&/password|passwd|secret|token|credential|cookie/i.test(next.selector??'')&&!/^\{\{[A-Z][A-Z0-9_]*\}\}$/.test(next.value??''))throw bad();
   if(!safeWorkspaceText(JSON.stringify(edit.patch),30000))throw bad();
   copy[edit.index]=next;
  }
  if(copy.length>40)throw bad();
 }
 return copy;
}
export const hasBusinessAssertion=(steps:Step[])=>steps.some(s=>s.action.startsWith('assert')||['compareScreenshot','accessibilityAudit','downloadAssert'].includes(s.action)||(s.http?.assertions?.length??0)>0);
/** Exact, bounded, unambiguous commands need no paid planner round-trip. Other phrasing falls back to the model. */
export function localInteractiveIntent(prompt:string,currentCheckId?:string):GenericOperation|null{
 const s=prompt.trim();const quoted=(x:string)=>x.trim().replace(/^[«"']|[»"']$/g,'');
 let m=/^(?:создай (?:пустой |пустую |черновик )(?:browser[- ]?check|browser[- ]?проверку|проверку|check)|create (?:an? )?(?:empty |draft )(?:browser )?check)\s+(.+)$/iu.exec(s);
 if(m&&m[1].length<=180&&!/(https?:|[;\n]| с шаг| with | и запус| and run|assertion|проверь|затем)/iu.test(m[1]))return {kind:'CREATE_DRAFT',name:quoted(m[1]),url:'about:blank',steps:[]};
 m=/^(?:запусти проверку|run check)\s+([A-Za-z0-9_-]{1,128})$/iu.exec(s);if(m)return {kind:'RUN_CHECK',checkId:m[1],passive:false};
 // Exact diagnostics button commands are deterministic, including data-case
 // provenance. Extra words never grant another action or silently alter inputs.
 m=/^Запусти один раз существующий Check с ID ([A-Za-z0-9_-]{1,128}), не изменяя assertions и другие шаги\. Покажи фактический результат\.(?: Используй именно существующий набор данных с индексом (\d{1,2})\.)?$/u.exec(s)??/^Run the existing Check with ID ([A-Za-z0-9_-]{1,128}) once, without changing its assertions or other steps\. Report the factual outcome\.(?: Use exactly the existing data case index (\d{1,2})\.)?$/u.exec(s);
 if(m)return {kind:'RUN_CHECK',checkId:m[1],passive:false,...(m[2]===undefined?{}:{dataCaseIndex:Number(m[2])})};
 if(!currentCheckId)return null;
 if(/^(?:покажи (?:текущую проверку|состав проверки|шаги)|show (?:current check|steps))\s*[.!]?$/iu.test(s))return {kind:'VIEW_CHECK',checkId:currentCheckId};
 if(/^(?:запусти (?:его|её|ее|проверку|текущую проверку|созданную проверку)|выполни (?:пробный запуск|созданную проверку|проверку|её|ее|его)|run (?:it|the check|current check)|trial run)\s*[.!]?$/iu.test(s))return {kind:'RUN_CHECK',checkId:currentCheckId,passive:false};
 m=/^(?:удали|remove|delete)\s+(?:шаг|step)\s+(\d+)$/iu.exec(s);if(m&&+m[1]>0)return {kind:'EDIT_DRAFT',checkId:currentCheckId,edits:[{kind:'REMOVE',index:+m[1]-1}]};
 m=/^(?:перемести|move)\s+(?:шаг|step)\s+(\d+)\s+(?:на позицию|to position|to)\s+(\d+)$/iu.exec(s);if(m&&+m[1]>0&&+m[2]>0)return {kind:'EDIT_DRAFT',checkId:currentCheckId,edits:[{kind:'MOVE',from:+m[1]-1,to:+m[2]-1}]};
 let index:number|undefined;let command=s;
 m=/^(?:вставь перед шагом|insert before step)\s+(\d+)\s*[:—-]?\s*(.+)$/iu.exec(s);if(m&&+m[1]>0){index=+m[1]-1;command=m[2];}
 command=command.replace(/^(?:добавь (?:ещё один |еще один )?шаг|add (?:another )?step)\s*[:—-]?\s*/iu,'');
 let step:Step|undefined;
 m=/^(?:открой|открыть|перейди (?:на|по адресу)|open|navigate to)\s+(https?:\/\/[^\s]+)$/iu.exec(command);if(m)step={action:'goto',value:m[1]};
 m=/^(?:ожидай|ожидать|дождись|wait for)\s+(?:селектор|selector)\s+([^\s]+)$/iu.exec(command);if(m)step={action:'waitForSelector',selector:m[1]};
 m=/^(?:нажми|нажать|click)\s+(?:кнопку|button)\s+[«"']([^»"'\n]{1,120})[»"']$/iu.exec(command);if(m)step={action:'click',selector:'role=button[name='+JSON.stringify(m[1])+']'};
 m=/^(?:проверь|проверить|assert|verify)\s+(?:видимый текст|наличие текста|текст|visible text|text)\s+[«"']([^»"'\n]{1,120})[»"']$/iu.exec(command);if(m)step={action:'assertVisible',selector:'text='+JSON.stringify(m[1])};
 m=/^(?:проверь|проверить|assert|verify)\s+(?:селектор|selector)\s+([^\s]+)\s+(?:содержит|contains)\s+[«"']([^»"'\n]{1,120})[»"']$/iu.exec(command);if(m)step={action:'assertText',selector:m[1],expected:m[2],options:{exact:false}};
 if(step)return {kind:'EDIT_DRAFT',checkId:currentCheckId,edits:[index===undefined?{kind:'APPEND',steps:[StepSchema.parse(step)]}:{kind:'INSERT',index,steps:[StepSchema.parse(step)]}]};
 return null;
}
