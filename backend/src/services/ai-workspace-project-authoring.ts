import {z} from 'zod';
import type {Test} from '@prisma/client';
import type {Step} from '../types/step';
import {StepSchema} from '../schemas/test.schema';
import {WorkspaceError,safeWorkspaceText} from './ai-workspace-policy';
import {genericDigest,genericEqual,genericOperationSchema,type GenericOperation} from './ai-workspace-generic-policy';
import {applyInteractiveEdits,draftUrl,validateAuthoredDraftSteps} from './ai-workspace-interactive-policy';

export const projectCreateModel=z.strictObject({name:z.string().min(1).max(200),url:z.string().min(1).max(1024),stepsJson:z.string().min(2).max(25000),answer:z.string().min(1).max(1500)});
export const projectAuthorModel=z.strictObject({answer:z.string().min(1).max(3000),operationJson:z.string().max(25000).nullable(),runRequested:z.boolean()});
export const projectDraftSchema=z.strictObject({kind:z.enum(['CREATE','EDIT']),name:z.string().trim().min(1).max(200),url:z.string().max(1024),steps:z.array(StepSchema).max(40),checkId:z.string().nullable(),baseDigest:z.string().nullable()});
export type ProjectDraft=z.infer<typeof projectDraftSchema>;
export const checkDigest=(check:Test)=>genericDigest({id:check.id,projectId:check.projectId,environmentId:check.environmentId,name:check.name,url:check.url,steps:check.steps,testData:check.testData,device:check.device,useProjectAuthentication:check.useProjectAuthentication,updatedAt:check.updatedAt});
export class ProjectDraftValidationError extends WorkspaceError {
 constructor(public readonly reason:'TYPED_OPERATION'|'INVALID_STEPS'|'URL_ASSERTION'|'MISSING_ASSERTION'|'DRAFT_POLICY'){super(400,'INVALID_RESPONSE');}
}
const bad=(reason:ProjectDraftValidationError['reason']='DRAFT_POLICY')=>new ProjectDraftValidationError(reason);
// A browser assertion observes the URL including its fragment; a fragment is
// NOT a new network destination. Keep draftUrl (navigation) unchanged.
export function draftAssertionUrl(value:string){
 try{
   if(value.length>1024||/[\u0000-\u0020\u007f\\]/u.test(value)||!safeWorkspaceText(value,1024))throw Error();
   const u=new URL(value);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||/[{}]/.test(value))throw Error();return u.href;
 }catch{throw bad('URL_ASSERTION');}
}
export function safeRelativeAssertionPath(value:string){
 if(!/^\/(?!\/)[^\s\\]*$/u.test(value)||value.length>1024||!safeWorkspaceText(value,1024)||/[{}]/.test(value))return null;
 try{const u=new URL(value,'https://invalid.invalid');return u.origin==='https://invalid.invalid'?u.pathname+u.search+u.hash:null;}catch{return null;}
}
// Normalize lossless model spelling variations only. Grounding and the strict
// StepSchema below remain mandatory. Never rewrite existing Check steps.
function normalizeModelSteps(raw:unknown):unknown{
 if(!Array.isArray(raw))return raw;
 return raw.map(step=>{
  if(!step||typeof step!=='object'||Array.isArray(step))return step;
  const x={...step as Record<string,unknown>};
  if(x.action==='assertCount'&&typeof x.expected==='number'&&Number.isSafeInteger(x.expected)&&x.expected>=0)x.expected=String(x.expected);
  if(x.action==='assertURL'&&typeof x.expected==='string'&&(safeRelativeAssertionPath(x.expected)||/^https?:\/\//i.test(x.expected))){
   if(x.options===undefined)x.options={exact:true};
   else if(x.options&&typeof x.options==='object'&&!Array.isArray(x.options)&&!('exact' in x.options))x.options={...x.options,exact:true};
  }
  return x;
 });
}
function normalizeModelOperation(raw:unknown):unknown{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return raw;
 const x={...raw as Record<string,unknown>};
 if(x.kind==='CREATE_DRAFT')x.steps=normalizeModelSteps(x.steps);
 if(x.kind==='EDIT_DRAFT'&&Array.isArray(x.edits))x.edits=x.edits.map(edit=>edit&&typeof edit==='object'&&!Array.isArray(edit)&&['APPEND','INSERT'].includes(String(edit.kind))?{...edit,steps:normalizeModelSteps(edit.steps)}:edit);
 return x;
}

export function explicitDraftRequest(prompt:string){
  return /(?:созда(?:й|ть|дим)|сдела(?:й|ть)|добав(?:ь|ить)|встав(?:ь|ить)|измен(?:и|ить)|поправ(?:ь|ить)|перемест(?:и|ить)|удал(?:и|ить)|убери|состав(?:ь|ить)|настрой|create|make|add|insert|edit|change|update|move|remove|delete|build)\s|(?:нужно|надо)\s+(?:создать|добавить|изменить|составить)/iu.test(prompt)
    && !/^(?:как|почему|объясни|расскажи|how|why|explain)(?:\s|$)/iu.test(prompt);
}

export function completeBrowserCreateRequest(prompt:string){
 return explicitDraftRequest(prompt)&&/(?:созда(?:й|ть|дим)|сдела(?:й|ть)|состав(?:ь|ить)|create|make|build)\s/iu.test(prompt)&&(/https?:\/\//iu.test(prompt)||/(?:главн(?:ую|ая)|home ?page|initial page)/iu.test(prompt))&&/(?:тест|check|test|проверк)/iu.test(prompt);
}
export function parseProjectCreate(output:z.infer<typeof projectCreateModel>){
 try{const raw=normalizeModelSteps(JSON.parse(output.stepsJson));const op=genericOperationSchema.parse({kind:'CREATE_DRAFT',name:output.name,url:output.url,steps:raw});if(op.kind!=='CREATE_DRAFT'||!genericEqual(raw,op.steps)||!op.steps.length)throw Error();return op;}catch{throw bad('TYPED_OPERATION');}
}

export function safeRelativePath(value:string){
  if(!/^\/(?!\/)[^\s\\#]*$/u.test(value)||value.length>1024||!safeWorkspaceText(value,1024)||/[{}]/.test(value))return null;
  try{const u=new URL(value,'https://invalid.invalid');return u.origin==='https://invalid.invalid'?u.pathname+u.search:null;}catch{return null;}
}
export function resolveRelativeProjectDraft(draft:ProjectDraft,baseUrl:string){
  if(draft.url!=='about:blank')return draft;
  const base=draftUrl(baseUrl);if(base==='about:blank')throw new WorkspaceError(400,'INVALID_TARGET');
  const origin=new URL(base).origin;
  const steps=draft.steps.map(step=>{
   if(step.action==='goto'&&step.value&&safeRelativePath(step.value))return {...step,value:new URL(step.value,origin).href};
   if(step.action==='assertURL'&&step.expected&&safeRelativeAssertionPath(step.expected))return {...step,expected:new URL(step.expected,origin).href,options:{...step.options,exact:true}};
   return step;
  });
  return {...draft,url:new URL('/',origin).href,steps};
}
function givenUrls(requests:readonly string[],assertion=false){
 return new Set(requests.flatMap(s=>[...s.matchAll(/https?:\/\/[^\s<>"'«»,;]+/gu)].flatMap(m=>{try{return [assertion?draftAssertionUrl(m[0].replace(/[.)]+$/,'')):draftUrl(m[0].replace(/[.)]+$/,''))]}catch{return []}})));
}
export function validateProjectDraft(draft:ProjectDraft,requests:readonly string[],original?:Test){
  if(!safeWorkspaceText(draft.name,200)||!genericEqual(projectDraftSchema.parse(draft),draft))throw bad();
  const url=draftUrl(draft.url),given=givenUrls(requests),asserted=givenUrls(requests,true);
  if(original){if(draft.kind!=='EDIT'||draft.checkId!==original.id||draft.baseDigest!==checkDigest(original)||original.environmentId!==null||original.useProjectAuthentication||draft.name!==original.name||url!==draftUrl(original.url))throw new WorkspaceError(409,'CONTEXT_CHANGED');}
  else if(draft.kind!=='CREATE'||draft.checkId!==null||draft.baseDigest!==null)throw bad();
  if(draft.kind==='CREATE'&&url!=='about:blank'&&!given.has(url))throw bad();
  const prev=original?StepSchema.array().parse(original.steps):[];
  // Existing validated steps are preserved byte-for-byte; newly authored steps
  // must be grounded in explicit user dialogue and cannot add network permission.
  const added=draft.steps.filter(s=>!prev.some(p=>genericEqual(p,s)));
  const relative=draft.url==='about:blank';
  const syntactic=relative?resolveRelativeProjectDraft({...draft,steps:added},'https://invalid.invalid/').steps:added;
  try{validateAuthoredDraftSteps(syntactic as Step[],requests);}catch(error){if(error instanceof WorkspaceError&&error.code!=='INVALID_RESPONSE')throw error;throw bad('INVALID_STEPS');}
  for(const s of added){
    if(s.action==='goto'){
     const v=s.value??'', rel=relative?safeRelativePath(v):null;
     if(rel){if(rel!=='/'&&!requests.some(t=>t.includes(rel)))throw bad();}
     else if(!v||!given.has(draftUrl(v)))throw bad();
    }
    if(s.action==='assertURL'){
     const v=s.expected??'', rel=relative?safeRelativeAssertionPath(v):null;
     if(s.options?.exact!==true||(rel?!requests.some(t=>t.includes(rel)):(!v||!asserted.has(draftAssertionUrl(v)))))throw bad('URL_ASSERTION');
    }
  }
  const latest=requests.at(-1)??'';
  const explicitExpected=[...latest.matchAll(/(?:\burl|адрес)[^.!?\n]{0,80}?(?:равен|равным|должен\s+быть(?:\s+равен)?|equals|must\s+be|is)\s*[:=]?\s*(https?:\/\/[^\s<>"'«»,;]+)/giu)].map(m=>draftAssertionUrl(m[1].replace(/[.)]+$/,'')));
  for(const expected of explicitExpected){
    if(!draft.steps.some(s=>s.action==='assertURL'&&s.options?.exact===true&&s.expected&&(/^https?:\/\//i.test(s.expected))&&draftAssertionUrl(s.expected)===expected))throw bad('MISSING_ASSERTION');
  }
  // A requested count of one DOM element must not disappear during correction.
  if(/(?:ссылка|кнопка|элемент)(?:[^.!?\n]{0,80})(?:\b1\b|\b1\s|одна|один|only one|exactly one)/iu.test(latest)&&/(?:провер|сравн|assert|verify|count)/iu.test(latest)){
    if(!added.some(s=>s.action==='assertCount'&&s.expected==='1'))throw bad('MISSING_ASSERTION');
  }
  if(draft.kind==='CREATE'){
   const prompt=latest, urls=[...givenUrls([prompt],true)];
   if(urls.length>1&&/(?:результат|ожидаем|expected|assert|verify|должны|должен)/iu.test(prompt)){
    const expected=urls.at(-1);
    if(!draft.steps.some(s=>s.action==='assertURL'&&s.expected&&draftAssertionUrl(s.expected)===expected&&s.options?.exact===true))throw bad();
   }
   if(relative&&/(?:результат|ожида|expected|assert|verify|должны|должен)/iu.test(prompt)){
    const paths=[...prompt.matchAll(/(?:^|\s)(\/(?!\/)[^\s<>"'«»,;]+)/gu)].map(m=>safeRelativeAssertionPath(m[1].replace(/[.)]+$/,''))).filter(Boolean);
    if(paths.length&&!draft.steps.some(s=>s.action==='assertURL'&&s.expected===paths.at(-1)&&s.options?.exact===true))throw bad();
   }
   if(/(?:нажат[ьие]|нажм[и]|press)\s+Enter/i.test(prompt)&&!draft.steps.some(s=>['press','keyboardPress'].includes(s.action)&&s.value==='Enter'))throw bad();
  }
  return {...draft,url};
}
export function makeProjectDraft(op:GenericOperation,requests:readonly string[],current?:Test){
 if(op.kind==='CREATE_DRAFT'){
   const draft:ProjectDraft={kind:'CREATE',name:op.name,url:draftUrl(op.url),steps:op.steps,checkId:null,baseDigest:null};
   return validateProjectDraft(draft,requests);
 }
 if(op.kind==='EDIT_DRAFT'){
   if(!current||current.id!==op.checkId||current.environmentId!==null||current.useProjectAuthentication)throw new WorkspaceError(409,'CONTEXT_CHANGED');
   const original=StepSchema.array().parse(current.steps) as Step[];
   if(!genericEqual(original,current.steps))throw bad();
   let steps:Step[];try{steps=applyInteractiveEdits(original,op,requests);}catch(error){if(error instanceof WorkspaceError&&error.code!=='INVALID_RESPONSE')throw error;throw bad('INVALID_STEPS');}
   return validateProjectDraft({kind:'EDIT',name:current.name,url:current.url,steps:StepSchema.array().parse(steps),checkId:current.id,baseDigest:checkDigest(current)},requests,current);
 }
 throw bad();
}
export function parseProjectOperation(raw:string){
  try{const source=normalizeModelOperation(JSON.parse(raw)),parsed=genericOperationSchema.parse(source);if(!genericEqual(source,parsed))throw Error();if(!['CREATE_DRAFT','EDIT_DRAFT','VIEW_CHECK','RUN_CHECK','CLARIFY','ANSWER'].includes(parsed.kind))throw Error();return parsed;}catch{throw bad('TYPED_OPERATION');}
}
