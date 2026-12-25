import {createHash} from 'node:crypto';
import type {Page} from 'playwright';
import {z} from 'zod';
import type {Step} from '../types/step';
import {encodeSmartLocator,parseSmartLocator,resolveSmartLocator,smartLocatorCount,smartLocatorTargetSafe,safeSmartText,SMART_TARGET_ROLES,type SmartLocator} from '../utils/smart-locator';
import {collectDiscoverySnapshot} from './smart-element-discovery';
import {discoveryReplayPrefix,discoveryReadOnlyRequest,terminalMutationLabel} from './smart-discovery-policy';

// Observation from the live failed isolated run; no replay, no extra navigation
// and no model call. All identity evidence is based on the saved Check and a
// prior successful run, not solely on a label supplied by the current page.
export const SMART_HEALING_MAX_AGE_MS=15*60_000;
const id=z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const locator=z.string().refine(x=>Boolean(parseSmartLocator(x)));
const provenance=z.strictObject({projectId:id,environmentId:id,checkId:id,runId:id,stepIndex:z.number().int().min(0).max(12),scopeRevision:z.number().int().positive(),isolationRevision:z.number().int().positive()});
export type HealingProvenance=z.infer<typeof provenance>;
const baselineSchema=z.strictObject({version:z.literal(2),source:z.literal('LIVE_ISOLATED_BEFORE_STEP'),provenance,selector:locator,anchor:locator,observedAt:z.number().int().positive()});
export type SmartHealingBaseline=z.infer<typeof baselineSchema>;
const observation=z.strictObject({version:z.literal(2),source:z.literal('LIVE_ISOLATED_FAILED_STEP'),provenance,selector:locator,anchor:locator,snapshotId:z.uuid(),observedAt:z.number().int().positive(),oldCount:z.literal(0),scopeRevision:z.number().int().positive(),candidates:z.tuple([z.strictObject({id:z.literal('candidate-1'),selector:locator,kind:z.literal('smart'),evidence:z.literal('EXACT_PREVIOUS_SEMANTIC_ANCHOR_CURRENT_UNIQUE')})])});
export type SmartHealingObservation=z.infer<typeof observation>;
export const parseSmartHealingBaseline=(x:unknown)=>baselineSchema.safeParse(x).data??null;
export const parseSmartHealingObservation=(x:unknown)=>observation.safeParse(x).data??null;
export const healingDigest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const supportedActions=new Set<Step['action']>(['click','fill','press','selectOption','waitForSelector','assertVisible','assertText','assertValue','assertChecked']);
const targetRole=(role:string):role is typeof SMART_TARGET_ROLES[number]=>SMART_TARGET_ROLES.includes(role as typeof SMART_TARGET_ROLES[number]);
export function healingAnchors(step:Step):string[]{
 if(!supportedActions.has(step.action)||step.secret||step.options?.nth!==undefined||step.selectorCandidates?.length)return [];
 const old=parseSmartLocator(step.selector);if(!old)return [];
 const {frames,scope,target}=old,anchors:SmartLocator['target'][]=[];
 if(target.kind==='classToken')return []; // lower-stability marker is never a semantic healing anchor
 if(target.kind!=='testId')anchors.push(target);
 if(target.kind==='testId'&&safeSmartText(step.elementText)&&step.elementTag?.startsWith('smart-role:')){
  const role=step.elementTag.slice('smart-role:'.length),value=step.elementText;
  if(targetRole(role))anchors.push({kind:'role',role,name:value});
  if(['textbox','searchbox','combobox'].includes(role)){anchors.push({kind:'label',value});anchors.push({kind:'placeholder',value});}
  if(role==='text')anchors.push({kind:'text',value});
 }
 return [...new Set(anchors.map(target=>{try{return encodeSmartLocator({...(frames?{frames}:{}),...(scope?{scope}:{}),target});}catch{return '';}}).filter(Boolean))];
}
export function healingPrefixSafe(steps:readonly Step[],index:number,url:string){
 if(!discoveryReadOnlyRequest(url,'GET'))return false;
 try{const prefix=discoveryReplayPrefix(steps,index);return prefix.every(s=>s.action!=='goto'||discoveryReadOnlyRequest(s.value!,'GET'))&&prefix.every(s=>s.action!=='click'||!terminalMutationLabel([s.selector,s.elementText].filter(Boolean).join(' ')));}catch{return false;}
}
async function sameTarget(page:Page,a:string,b:string){
 try{return await smartLocatorCount(page,a)===1&&await smartLocatorCount(page,b)===1&&await resolveSmartLocator(page,a).and(resolveSmartLocator(page,b)).count()===1;}catch{return false;}
}
export async function collectSmartHealingBaseline(page:Page,step:Step,p:HealingProvenance):Promise<SmartHealingBaseline|undefined>{
 if(!step.selector||!await smartLocatorTargetSafe(page,step.selector))return;
 for(const anchor of healingAnchors(step))if(await sameTarget(page,step.selector,anchor)){
  return baselineSchema.parse({version:2,source:'LIVE_ISOLATED_BEFORE_STEP',provenance:p,selector:step.selector,anchor,observedAt:Date.now()});
 }
}
export async function collectSmartHealingObservation(page:Page,step:Step,p:HealingProvenance,primary:string):Promise<SmartHealingObservation|undefined>{
 if(!step.selector||await smartLocatorCount(page,step.selector)!==0||new URL(page.url()).origin!==primary)return;
 const original=parseSmartLocator(step.selector);if(!original)return;
 const validAnchors:string[]=[];
 for(const anchor of healingAnchors(step))if(await smartLocatorCount(page,anchor)===1&&await smartLocatorTargetSafe(page,anchor)&&await resolveSmartLocator(page,anchor).isVisible())validAnchors.push(anchor);
 if(!validAnchors.length)return;
 // A label and placeholder might both exist but denote different elements.
 // Reject instead of choosing one whose semantics are not uniquely proven.
 for(const anchor of validAnchors.slice(1))if(!await sameTarget(page,validAnchors[0],anchor))return;
 const snapshot=await collectDiscoverySnapshot(page,primary,1);
 const equivalent=new Map<string,string>();
 for(const candidate of snapshot.candidates){
  const spec=parseSmartLocator(candidate.selector);if(!spec||JSON.stringify(spec.frames??[])!==JSON.stringify(original.frames??[]))continue;
  // Preserve the original exact frame and card scope. A globally unique leaf
  // never authorizes weakening an existing scope or choosing a different card.
  const replacement=encodeSmartLocator({...(original.frames?{frames:original.frames}:{}),...(original.scope?{scope:original.scope}:{}),target:spec.target});
  if(replacement===step.selector||!await sameTarget(page,replacement,validAnchors[0])||!await smartLocatorTargetSafe(page,replacement))continue;
  equivalent.set(replacement,validAnchors[0]);
 }
 if(!equivalent.size)return;
 // Multiple descriptors of the exact same DOM element are not ambiguous; prefer
 // stable testid then role/label/placeholder then text, all proven same target.
 const entries=[...equivalent];entries.sort((a,b)=>{const rank=(x:string)=>({testId:0,role:1,label:2,placeholder:3,text:4,classToken:5})[parseSmartLocator(x)!.target.kind];return rank(a[0])-rank(b[0]);});
 const [selector,anchor]=entries[0];
 return observation.parse({version:2,source:'LIVE_ISOLATED_FAILED_STEP',provenance:p,selector:step.selector,anchor,snapshotId:snapshot.id,observedAt:Date.now(),oldCount:0,scopeRevision:p.scopeRevision,candidates:[{id:'candidate-1',selector,kind:'smart',evidence:'EXACT_PREVIOUS_SEMANTIC_ANCHOR_CURRENT_UNIQUE'}]});
}
/** Check resolved prefix click without executing any extra action. The service
 * returns false for missing/ambiguous targets or side-effect labels. */
export async function healingClickSafe(page:Page,step:Step,resolve:(page:Page,selector:string)=>import('playwright').Locator):Promise<boolean>{
 if(step.action!=='click')return true;if(!step.selector||terminalMutationLabel([step.selector,step.elementText].filter(Boolean).join(' ')))return false;
 try{const loc=resolve(page,step.selector);if(await loc.count()!==1)return false;
  return await loc.evaluate(node=>{const e=node as HTMLElement;const text=[e.getAttribute('aria-label'),e.getAttribute('data-testid'),e.getAttribute('title'),e.getAttribute('name'),(e.innerText??'').slice(0,200)].filter(Boolean).join(' ').slice(0,500);return !/(?:add[ _-]?(?:to[ _-]?)?cart|cart[ _-]?add|в корзину|добав[\p{L}]*\s+в\s+корзин|checkout|place[ _-]?order|buy now|purchase|купить|заказать|оформ[\p{L}]*\s+заказ|оплат|pay(?:ment)?|удал[\p{L}]*|delete|remove|logout|sign[ _-]?out|выйти|выход|submit|отправ[\p{L}]*|сохран[\p{L}]*|save[ _-]?changes|обновить|update[ _-]?record|отмен[\p{L}]*\s+заказ)/iu.test(text);},undefined,{timeout:500});
 }catch{return false;}
}
