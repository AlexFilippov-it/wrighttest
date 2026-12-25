import { z } from 'zod';
import type { Page } from 'playwright';
import type { Step } from '../types/step';

// A repair is an exact single CSS id/test-id selector, never executable code,
// a positional match, a broad text search, or an arbitrary model expression.
const semanticIdentifier = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+){0,7}$/;
const sensitive = /password|passwd|secret|token|key|credential|auth|cookie|session|email|phone|otp|private/i;
export function safeLocatorIdentifier(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 48 && semanticIdentifier.test(value) && !sensitive.test(value) && !/\d{3,}/.test(value);
}
export function simpleRepairSelector(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = /^(?:#([a-z0-9_-]+)|\[data-testid="([a-z0-9_-]+)"\])$/.exec(value);
  return !!match && safeLocatorIdentifier(match[1] ?? match[2]);
}
const semanticTags = ['button','a','input','select','textarea','label','span','div','p','h1','h2','h3','li','td'] as const;
export const repairActions = new Set<Step['action']>(['click','fill','press','selectOption','waitForSelector','assertVisible','assertText','assertValue','assertChecked']);
const observationSchema = z.strictObject({
  version:z.literal(1), oldCount:z.number().int().min(0).max(10_000),
  candidates:z.array(z.strictObject({
    id:z.string().regex(/^candidate-[1-4]$/), selector:z.string().refine(simpleRepairSelector),
    kind:z.enum(['id','test-id']), evidence:z.literal('SAME_TAG_AND_EXACT_RECORDED_LABEL_UNIQUE'),
  })).max(2), scopeRevision:z.number().int().positive(),
});
export type LocatorRepairObservation = z.infer<typeof observationSchema>;
export function parseLocatorRepairObservation(value:unknown): LocatorRepairObservation|null {
  const parsed=observationSchema.safeParse(value);
  return parsed.success?parsed.data:null;
}

/** Read already loaded page only. No navigation, network calls, content dumps,
 * attribute values other than the bounded candidate identifier, or screenshots.
 * A candidate needs a unique visible element with the exact CHECK-authored
 * semantic label AND tag; a currently matching old selector is never repaired.
 * Model receives only candidate aliases, not these local selector strings. */
export async function collectLocatorRepairObservation(page:Page, step:Step, scopeRevision:number):Promise<LocatorRepairObservation|undefined> {
 if(!repairActions.has(step.action)||!simpleRepairSelector(step.selector)||step.options?.nth!==undefined||
    step.secret||!semanticTags.includes(step.elementTag as typeof semanticTags[number])||
    typeof step.elementText!=='string'||step.elementText.length>120||!step.elementText.trim()||
    /[\u0000-\u001f{}]/.test(step.elementText)||sensitive.test(step.elementText)) return;
 const input={selector:step.selector,tag:step.elementTag!,label:step.elementText.trim().replace(/\s+/g,' ')};
 const read=page.evaluate(({selector,tag,label})=>{
   const oldCount=document.querySelectorAll(selector).length;
   if(oldCount!==0)return {oldCount:Math.min(oldCount,10_000),candidates:[]};
   const all=document.getElementsByTagName(tag);
   if(all.length>1500)return {oldCount,candidates:[]};
   const matches:Element[]=[];
   for(let index=0;index<all.length;index++){
     const node=all[index];
     // Do not inspect input values or any content inside inputs, textareas or selects.
     let text=node.getAttribute('aria-label');
     if(text===null&&!['input','select','textarea'].includes(tag))text=node.textContent;
     if(!text||text.length>240||text.trim().replace(/\s+/g,' ')!==label)continue;
     const rect=node.getBoundingClientRect();const style=getComputedStyle(node);
     if(rect.width<=0||rect.height<=0||style.visibility==='hidden'||style.display==='none')continue;
     matches.push(node);
     if(matches.length>1)return {oldCount,candidates:[]};
   }
   if(matches.length!==1)return {oldCount,candidates:[]};
   const node=matches[0]; const candidates:Array<{kind:'id'|'test-id';value:string}>=[];
   for(const [attribute,kind] of [['data-testid','test-id'],['id','id']] as const){
     const value=node.getAttribute(attribute);
     // Filter in page before transferring anything to Node.
     if(!value||value.length>48||!/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+){0,7}$/.test(value)||/password|passwd|secret|token|key|credential|auth|cookie|session|email|phone|otp|private/i.test(value)||/\d{3,}/.test(value))continue;
     const candidate=kind==='id'?'#'+value:'[data-testid="'+value+'"]';
     if(document.querySelectorAll(candidate).length===1)candidates.push({kind,value});
   }
   return {oldCount,candidates};
 },input);
 let timer:ReturnType<typeof setTimeout>|undefined;
 try {
   const found=await Promise.race([read,new Promise<null>(resolve=>{timer=setTimeout(()=>resolve(null),500);})]);
   if(!found)return;
   return parseLocatorRepairObservation({version:1,scopeRevision,oldCount:found.oldCount,candidates:found.candidates.filter(c=>safeLocatorIdentifier(c.value)).map((c,i)=>({id:'candidate-'+(i+1),kind:c.kind,
    selector:c.kind==='id'?'#'+c.value:'[data-testid="'+c.value+'"]',evidence:'SAME_TAG_AND_EXACT_RECORDED_LABEL_UNIQUE'}))})??undefined;
 }catch{return;}finally{if(timer)clearTimeout(timer);}
}
