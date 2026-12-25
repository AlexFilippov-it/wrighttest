import { z } from 'zod';
import type { FrameLocator, Locator, Page } from 'playwright';

// A portable, exact-match locator descriptor. Never feed its string to the
// Playwright selector grammar or to the legacy recorder's expression evaluator.
export const SMART_LOCATOR_PREFIX='wt1:';
export const SMART_LOCATOR_LIMIT=768;
export const SMART_TARGET_ROLES=['button','link','heading','textbox','searchbox','checkbox','radio','combobox','tab','menuitem','status','option','switch','slider','spinbutton','cell','columnheader','rowheader','img','alert','paragraph'] as const;
export const SMART_SCOPE_ROLES=['article','region','group','row','listitem','form','table','dialog','navigation','main'] as const;
export const SMART_CONTAINER_TAGS=['article','li','tr','form','section','fieldset','td'] as const;
const sensitive=/password|passwd|secret|token|credential|authenticat|authorization|cookie|session|api[ _-]?key|otp|личны[ейх]|парол|секрет|токен|авторизац/i;
const dynamicId=/^(?:e\d+|ref-?\d+|(?:react|radix|headlessui|mui|ember|reka|mantine|generated)(?:[-_]|\d)|[a-f0-9]{8,})/i;
/** Deliberately conservative; useful text, not user records, URLs, keys, or
 * multiline page instructions. This does not certify external page content. */
export function safeSmartText(value:unknown):value is string {
 return typeof value==='string'&&value.length>0&&value.length<=120&&value.trim()===value&&
   !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069{}<>\\]/u.test(value)&&!sensitive.test(value)&&
   !/https?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\+?\d[\s().-]*){10,}|\b(?:wts_|wtm_|sk-)[A-Za-z0-9_-]{10,}|\b[A-Fa-f0-9]{24,}\b|\b[A-Za-z0-9_-]{36,}\b|\b(?:ignore (?:previous|all)|system prompt|developer message)\b|игнорируй (?:предыдущ|все)/iu.test(value);
}
export function safeSmartIdentifier(value:unknown):value is string {
 return safeSmartText(value)&&value.length<=64&&/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(value)&&
   !dynamicId.test(value)&&!/\d{4,}|(?:[a-f0-9]{8}-){1,}|[-_][a-f0-9]{10,}$/i.test(value)&&!sensitive.test(value);
}
const text=z.string().refine(safeSmartText);
const identifier=z.string().refine(safeSmartIdentifier);
const SEMANTIC_CLASS_TAGS=['p','span','output','dd','div','td','strong','b','ins','del','data'] as const;
export const safeSemanticClassToken=(v:unknown):v is string=>safeSmartIdentifier(v)&&/(?:^|[-_])(?:price|amount|total|status|message|summary|result|value|count|label|name|title|heading|description|sku|availability|quantity|stock|date|time|currency)(?:$|[-_])/i.test(v);
const semanticClass=z.string().refine(safeSemanticClassToken);
const frame=z.discriminatedUnion('kind',[
 z.strictObject({kind:z.literal('testId'),value:identifier}),
 z.strictObject({kind:z.literal('name'),value:identifier}),
 z.strictObject({kind:z.literal('title'),value:text}),
]);
const scope=z.discriminatedUnion('kind',[
 z.strictObject({kind:z.literal('role'),role:z.enum(SMART_SCOPE_ROLES),name:text}),
 z.strictObject({kind:z.literal('testId'),value:identifier}),
 z.strictObject({kind:z.literal('container'),tag:z.enum(SMART_CONTAINER_TAGS),text}),
 z.strictObject({kind:z.literal('classToken'),tag:z.enum(SEMANTIC_CLASS_TAGS),value:semanticClass}),
]);
const target=z.discriminatedUnion('kind',[
 z.strictObject({kind:z.literal('role'),role:z.enum(SMART_TARGET_ROLES),name:text}),
 z.strictObject({kind:z.literal('testId'),value:identifier}),
 z.strictObject({kind:z.literal('label'),value:text}),
 z.strictObject({kind:z.literal('placeholder'),value:text}),
 z.strictObject({kind:z.literal('text'),value:text}),
 z.strictObject({kind:z.literal('classToken'),tag:z.enum(SEMANTIC_CLASS_TAGS),value:semanticClass}),
]);
export const smartLocatorSchema=z.strictObject({frames:z.array(frame).min(1).max(2).optional(),scope:scope.optional(),target});
export type SmartLocator=z.infer<typeof smartLocatorSchema>;
export function encodeSmartLocator(value:SmartLocator):string {
 const encoded=SMART_LOCATOR_PREFIX+JSON.stringify(smartLocatorSchema.parse(value));
 if(encoded.length>SMART_LOCATOR_LIMIT)throw new Error('Smart locator exceeds bounded size.');
 return encoded;
}
export function parseSmartLocator(value:unknown):SmartLocator|null {
 if(typeof value!=='string'||value.length>SMART_LOCATOR_LIMIT||!value.startsWith(SMART_LOCATOR_PREFIX))return null;
 try {
  const parsed=smartLocatorSchema.safeParse(JSON.parse(value.slice(SMART_LOCATOR_PREFIX.length)));
  return parsed.success&&encodeSmartLocator(parsed.data)===value?parsed.data:null;
 }catch{return null;}
}
export const isSmartLocator=(value:unknown):value is `wt1:${string}`=>typeof value==='string'&&value.startsWith(SMART_LOCATOR_PREFIX);
type LocatorRoot=Page|FrameLocator|Locator;
function frameCss(item:NonNullable<SmartLocator['frames']>[number]) {
 // Values are validated literal strings with no control chars/backslashes, and
 // JSON double-quote escaping is also valid for this CSS attribute subset.
 const attribute=item.kind==='testId'?'data-testid':item.kind;
 return 'iframe['+attribute+'='+JSON.stringify(item.value)+']';
}
function scopeLocator(root:Page|FrameLocator,entry:NonNullable<SmartLocator['scope']>):Locator {
 if(entry.kind==='role')return root.getByRole(entry.role,{name:entry.name,exact:true});
 if(entry.kind==='testId')return root.getByTestId(entry.value);
 if(entry.kind==='classToken')return root.locator(entry.tag+'[class~='+JSON.stringify(entry.value)+']');
 return root.locator(entry.tag).filter({has:root.getByText(entry.text,{exact:true})});
}
function targetLocator(root:LocatorRoot,entry:SmartLocator['target']):Locator {
 switch(entry.kind){
  case 'role':return root.getByRole(entry.role,{name:entry.name,exact:true});
  case 'testId':return root.getByTestId(entry.value);
  case 'label':return root.getByLabel(entry.value,{exact:true});
  case 'placeholder':return root.getByPlaceholder(entry.value,{exact:true});
  case 'text':return root.getByText(entry.value,{exact:true});
  case 'classToken':return root.locator(entry.tag+'[class~='+JSON.stringify(entry.value)+']');
 }
}
function descriptor(input:string|SmartLocator):SmartLocator {
 const result=typeof input==='string'?parseSmartLocator(input):smartLocatorSchema.safeParse(input).data;
 if(!result)throw new Error('Invalid smart locator descriptor.');
 return result;
}
export function resolveSmartLocator(page:Page,input:string|SmartLocator):Locator {
 const spec=descriptor(input);
 let root:Page|FrameLocator=page;
 for(const frame of spec.frames??[])root=root.frameLocator(frameCss(frame));
 return targetLocator(spec.scope?scopeLocator(root,spec.scope):root,spec.target);
}
/** Check each frame/container independently. A unique leaf nested in multiple
 * matching cards does NOT qualify as a unique smart locator. */
export async function smartLocatorCount(page:Page,input:string|SmartLocator):Promise<number> {
 const spec=descriptor(input);
 let root:Page|FrameLocator=page;
 for(const frame of spec.frames??[]){
  const count=await root.locator(frameCss(frame)).count();
  if(count!==1)return count;
  root=root.frameLocator(frameCss(frame));
 }
 if(spec.scope){
  const parent=scopeLocator(root,spec.scope),count=await parent.count();
  if(count!==1)return count;
  return targetLocator(parent,spec.target).count();
 }
 return targetLocator(root,spec.target).count();
}
/** Recheck the resolved element at execution, not just stored attributes.
 * An otherwise stable testid can be reused by an app for a credential field.
 * Do not read its value, page text or form contents into the worker. */
export async function smartLocatorTargetSafe(page:Page,input:string|SmartLocator):Promise<boolean> {
 if(await smartLocatorCount(page,input)!==1)return false;
 try {
  return await resolveSmartLocator(page,input).evaluate((node)=>{
   const e=node as Element;
   if(e.closest('[contenteditable]')||e.matches('input[type="password"],input[type="hidden"],input[type="email"],input[type="tel"],input[autocomplete*="password"],input[autocomplete*="cc-"],input[autocomplete="one-time-code"]'))return false;
   const identity=['name','id','data-testid','aria-label','placeholder','autocomplete'].map(a=>e.getAttribute(a)??'').join(' ');
   return !/password|passwd|secret|token|credential|authenticat|authorization|cookie|session|api[ _-]?key|otp|email|phone|парол|секрет|токен|телефон|почт[аы]|паспорт/i.test(identity);
  },undefined,{timeout:1000});
 }catch{return false;}
}
