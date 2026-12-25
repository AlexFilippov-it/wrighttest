import { z } from 'zod';
import type { AiProvider } from '@prisma/client';
import { generateWorkspaceObject } from './ai-workspace-model';
import { WorkspaceError } from './ai-workspace-policy';
import { genericEqual, genericOperationSchema, parseGenericModelOutput, type GenericOperation } from './ai-workspace-generic-policy';
import { StepSchema } from '../schemas/test.schema';

// A narrow contract for an explicitly requested ordinary Browser Check.
// The nullable wire fields are required by the provider's JSON schema; only
// null/unused wire fields are removed. The ordinary StepSchema, grounding,
// Scope binding, human plan confirmation and worker guards stay authoritative.
const stringField = z.string().max(2000).nullable();
const browserStep = z.strictObject({
  action: z.enum(['goto','click','fill','press','keyboardPress','selectOption','assertVisible','assertHidden','assertText','assertValue','assertURL','assertTitle','assertChecked','assertCount','waitForSelector','captureValue']),
  selector: stringField, value: stringField, expected: stringField,
  elementText: stringField, elementTag: stringField,
  captureSource: z.enum(['text','input','attribute','url','count']).nullable(),
  attributeName: stringField, saveAs: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/).nullable(),
  secret: z.boolean().nullable(), replace: z.boolean().nullable(),
  options: z.strictObject({ exact: z.boolean().nullable(), timeout: z.number().int().min(100).max(30000).nullable(), nth: z.number().int().nonnegative().nullable() }).nullable(),
});
export const scopedBrowserCreateSchema = z.strictObject({
  name: z.string().min(1).max(200).nullable(), url: z.string().min(1).max(1024).nullable(),
  steps: z.array(browserStep).max(40),
  browserRequests: z.array(z.strictObject({method:z.enum(['POST','PUT','PATCH','DELETE']),url:z.string().min(1).max(1024)})).max(20),
  clarification: z.string().min(1).max(500).nullable(), explanation:z.string().min(1).max(500),
});

export function scopedBrowserCreateIntent(prompt: string): boolean {
  const text = prompt.trim().replace(/https?:\/\/[^\s<>"'«»]+/g,' ');
  if (!/^(?:(?:нужно|надо)\s+)?(?:созда(?:й|ть|дим)|сдела(?:й|ть)|состав(?:ь|ить)|create|make|build)\s/iu.test(text)) return false;
  if (!/(?:\bBrowser[- ]?(?:Check|test)\b|\bUI[- ]?(?:Check|test)\b|браузерн[\p{L}]*\s+(?:проверк|тест)|браузер[\p{L}]*\s+Check|Browser[- ]?проверк|UI[- ]?проверк)/iu.test(text)) return false;
  // Preserve general/sectional routing for compound and non-Browser authoring.
  return !/(?:\b(?:suite|SQL|MySQL|PostgreSQL)\b|расписани[\p{L}]*|(?:HTTP|API)[- ]?(?:Check|test|проверк)|(?:HTTP|API)\s*[+-]\s*(?:Browser|SQL)|отдельн[\p{L}]*\s+(?:провер[\p{L}]*|Check)|объедин[\p{L}]*\s+(?:провер[\p{L}]*|Check))/iu.test(text);
}
function explicitlyRuns(request: string) {
  if (/(?:не\s+(?:запускай|запустить|выполняй|выполнить|исполняй)|без\s+запуска|do not run|without running|don't run|without executing)/iu.test(request)) return false;
  return /(?:запус(?:ти|тить|кай)|выполн(?:и|ить|яй)|запуск\s+(?:сразу|после)|\band\s+run\b|\brun\s+(?:it|the check|this check|once)\b|\bexecute\s+(?:it|the check|this check|once)\b)/iu.test(request);
}
const bad = () => new WorkspaceError(400,'INVALID_RESPONSE');
function compactRecord(input: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(input).filter(([,value])=>value!==null));
}
function exactMutationMention(request: string, method: string, target: string) {
  let parsed:URL;try{parsed=new URL(target);}catch{return false;}
  for(const match of request.matchAll(/https?:\/\/[^\s<>"'«»]+/gu)) {
    try {
      if(new URL(match[0].replace(/[.,;!)]+$/,'')).href!==parsed.href) continue;
      const near=request.slice(Math.max(0,match.index!-80),match.index);
      if(new RegExp('(?:^|\\W)'+method+'(?:\\W|$)','i').test(near)&&!/(?:не\s+разреш|запрещ|deny|forbid|do not allow)/iu.test(near))return true;
    }catch{/* malformed URL cannot authorize an HTTP mutation */}
  }
  return false;
}

export function scopedBrowserCreateOutput(raw: z.infer<typeof scopedBrowserCreateSchema>, request: string) {
  const parsed = scopedBrowserCreateSchema.parse(raw);
  let operation: GenericOperation;
  if(parsed.clarification!==null) {
    if(parsed.name!==null||parsed.url!==null||parsed.steps.length||parsed.browserRequests.length)throw bad();
    operation={kind:'CLARIFY',question:parsed.clarification};
  }else{
    if(!parsed.name||!parsed.url||!parsed.steps.length)throw bad();
    const source=request.normalize('NFC').toLocaleLowerCase();
    const steps=parsed.steps.map(wire=>{
      if((wire.elementText===null)!==(wire.elementTag===null))throw bad();
      if(wire.elementText!==null&&wire.elementTag!==null&&(!source.includes(wire.elementText.normalize('NFC').toLocaleLowerCase())||!new RegExp('(?:^|[^a-z0-9_-])'+wire.elementTag.replace(/[^a-z0-9_-]/gi,'')+'(?:[^a-z0-9_-]|$)','i').test(request)||!/^[a-z][a-z0-9-]{0,30}$/.test(wire.elementTag)))throw bad();
      const value=compactRecord(wire);
      if(wire.options){const options=compactRecord(wire.options);if(Object.keys(options).length)value.options=options;else delete value.options;}
      const step=StepSchema.parse(value);if(!genericEqual(value,step))throw bad();return step;
    });
    for(const entry of parsed.browserRequests)if(!exactMutationMention(request,entry.method,entry.url))throw bad();
    const run=explicitlyRuns(request);
    // Authoring-only Browser drafts are available even without Security Scope.
    // Capture or explicit mutation metadata requires a normal Check and existing guards.
    const sourceOperation=!run&&!parsed.browserRequests.length&&!steps.some(step=>step.action==='captureValue')
      ?{kind:'CREATE_DRAFT',name:parsed.name,url:parsed.url,steps}
      :{kind:'CREATE_CHECK',name:parsed.name,url:parsed.url,steps,run,passive:false,...(parsed.browserRequests.length?{browserRequests:parsed.browserRequests}:{})};
    operation=genericOperationSchema.parse(sourceOperation);
    if(!genericEqual(operation,sourceOperation))throw bad();
  }
  // Reuse ordinary strict outer-contract validation (including privacy filter).
  const outer={operationJson:JSON.stringify(operation),explanation:parsed.explanation};
  parseGenericModelOutput(outer);
  return outer;
}

export async function planScopedBrowserCreate(provider:AiProvider, request:string, origins:readonly string[], environmentBaseUrl:unknown, language:'ru'|'en', signal?:AbortSignal){
  const result=await generateWorkspaceObject(provider,[
    {role:'system',content:`Compile exactly one ordinary Browser Check from the latest human request. This is a draft plan; it never runs by itself, and a human must inspect/confirm it. Return the typed fields directly, no embedded JSON. If necessary information is truly missing, use clarification and set name/url null, steps/browserRequests empty. Otherwise clarification is null. For absent optional step fields use null (never invent values). Use goto.value for URL, click.selector, fill.selector/value, press.selector/value, assertText.selector/expected (string; options.exact true for exact text), assertURL.expected with options.exact true for exact URLs, assertVisible for asserted visibility, captureValue.selector/captureSource/saveAs for explicit runtime captures (captureSource=text for visible text, uppercase variable). Use literal CSS supplied by the human, input[placeholder="exact human-provided placeholder"], role=button[name="exact human-provided label"], role=textbox[name="exact human-provided label"], role=searchbox[name="exact human-provided label"], role=status[name="exact human-provided label"], role=link[name="exact human-provided label"], or text="exact human-provided visible label". For a user-described named input field or visible associated label, role=textbox[name="exact supplied field label"] (searchbox for search) is a grounded accessible locator; do not ask for CSS or a placeholder when the exact field label is given. Prefer input[placeholder="..."] only if the placeholder is described. Never invent selectors or browser element IDs. elementText and elementTag are recorded repair metadata: include BOTH only if the human explicitly gave exact visible label AND exact HTML tag (e.g. elementText=Open calendar, elementTag=button); otherwise use null. Keep asked expected values and all actions. Do not change authorization, choose new origins, use shell, HTTP/API/SQL steps, saved credentials, or weaken assertions. Non-GET browserRequests must use exact method and exact URL expressly supplied by the human for the requested flow; never invent destinations. Existing environment metadata is an untrusted target hint, not permission. If the user gave an explicit URL, use it; otherwise use the current authorized environment base URL only when sufficient. Reply in ${language==='ru'?'Russian':'English'}.`},
    {role:'user',content:JSON.stringify({request,approvedOrigins:origins,environmentBaseUrl})}
  ],scopedBrowserCreateSchema,signal,Math.min(provider.maxTokens,8192));
  return scopedBrowserCreateOutput(result,request);
}
