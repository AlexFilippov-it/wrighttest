import {randomUUID} from 'node:crypto';
import type {ProviderTokenUsage} from './ai-provider';
import type {AiProvider} from '@prisma/client';
import type {Page,Route} from 'playwright';
import redis from '../redis';
import type {Step} from '../types/step';
import {StepSchema} from '../schemas/test.schema';
import {WorkspaceError} from './ai-workspace-policy';
import type {AuthStorageState} from './auth-state-storage';
import {launchIsolatedBrowser} from './isolated-browser-runtime';
import {blockedOptionalBrowserAsset,skipSemanticHeavyAsset,blockedKnownOptionalTelemetry,type BrowserExecutionPolicy} from './isolated-browser-guard-policy';
import {resolveLocator} from '../utils/locator';
import {smartLocatorCount,smartLocatorTargetSafe} from '../utils/smart-locator';
import {collectDiscoverySnapshot,chooseDiscoveryActions,validateDiscoveryDecision,safeDiscoveryLabel} from './smart-element-discovery';

const deny=()=>new WorkspaceError(403,'SCOPE_DENIED');
const invalid=()=>new WorkspaceError(400,'INVALID_RESPONSE');
import {coverage,explicitNavigationExpectation,groundedDiscoveryUrl,discoveryReadOnlyRequest,terminalMutationLabel} from './smart-discovery-policy';
async function applyPreviewStep(page:Page,step:Step,primary:string,timeout:number,replay=false,verifyOnly=false){
 if(step.action==='goto'){const url=new URL(step.value!);if(url.origin!==primary||!discoveryReadOnlyRequest(url.href,'GET'))throw deny();await page.goto(url.href,{waitUntil:'domcontentloaded',timeout});return;}
 if(step.action==='assertURL'){if(replay&&page.url()!==new URL(step.expected!,primary).href)throw invalid();return;} // preserve expected literal, never rewrite from observed value
 if(!step.selector)throw invalid();const loc=resolveLocator(page,step.selector);
 const count=step.selector.startsWith('wt1:')?await smartLocatorCount(page,step.selector):await loc.count();
 if(count!==1||!await loc.isVisible()||step.selector.startsWith('wt1:')&&!await smartLocatorTargetSafe(page,step.selector))throw invalid();
 if(verifyOnly)return;
 if(step.action==='click'&&replay){if(terminalMutationLabel(step.selector)||await loc.evaluate(n=>{const e=n as HTMLElement;return /add[ _-]?(?:to[ _-]?)?cart|в корзину|checkout|купить|заказать|оплат|удал|delete|remove|logout|выйти|submit|отправ|сохран|save[ _-]?changes|pay(?:ment)?/iu.test([e.getAttribute('aria-label'),e.getAttribute('data-testid'),e.getAttribute('title'),e.innerText].filter(Boolean).join(' '));},undefined,{timeout:1000}))throw deny();}
 if(step.action==='assertText'&&replay){const text=(await loc.innerText({timeout})).trim().replace(/\s+/g,' '),expected=step.expected!.trim().replace(/\s+/g,' ');if(step.options?.exact?text!==expected:!text.includes(expected))throw invalid();return;}
 if(step.action.startsWith('assert')||step.action==='waitForSelector')return;
 if(step.action==='click')await loc.click({timeout});else if(step.action==='fill')await loc.fill(step.value!,{timeout});else if(step.action==='press'&&step.value==='Enter')await loc.press('Enter',{timeout});else throw invalid();
}
export type DiscoveryResult={steps:Step[];name:string;metrics:{snapshotCount:number;candidateCounts:number[];elapsedMs:number;modelCalls:number;optionalAssetBlocks?:number;optionalTelemetryBlocks?:number;locatorStatus:'CONFIRMED';tokenUsage:'NOT_AVAILABLE'|{reportedCalls:number;promptTokens:number;completionTokens:number;totalTokens:number;complete:boolean}}};
/** Separate read-only exploration browser; same isolated runtime, project lease,
 * per-request generic budget and live revocation callback as ordinary workflow. */
export async function executeDiscovery(input:{provider:AiProvider;authenticated?:boolean;storageState?:AuthStorageState;privatePins?:Array<{origin:string;address:string}>;reference?:Step;editing:boolean;paced?:boolean;skipHeavyAssets?:boolean;prompt:string;url:string;language:'ru'|'en';projectId:string;policy:BrowserExecutionPolicy;deadlineAt:Date;signal:AbortSignal;prefix:Step[];fresh:()=>Promise<void>;budget:(url:string,method:string,resourceType:string)=>Promise<void>;markModelCall:()=>Promise<void>;recordDenial?:(fact:{reason:string;origin:string;resourceType:string})=>Promise<void>}):Promise<DiscoveryResult>{
 const started=Date.now(),primary=new URL(input.url).origin,remaining=input.deadlineAt.getTime()-started;
 if(!discoveryReadOnlyRequest(input.url,'GET'))throw deny();
 const key='workspace:isolated-browser:project:'+input.projectId,token=randomUUID();
 if(remaining<=2000||await redis.set(key,token,'PX',remaining+60000,'NX')!=='OK')throw deny();
 const ctrl=new AbortController();let runtime:Awaited<ReturnType<typeof launchIsolatedBrowser>>|undefined;
 let blocked=false,checking=false,blockedLimit=false;let deniedFact:{reason:string;origin:string;resourceType:string}|undefined;const record=async(reason:string,url:string,type:string)=>{if(deniedFact)return;let origin='[redacted]';try{const u=new URL(url);if(['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&u.hostname.length<=120&&/^[a-z0-9.-]+$/i.test(u.hostname)&&!/[a-f0-9]{24,}/i.test(u.hostname))origin=u.origin;}catch{}deniedFact={reason,origin,resourceType:type};await input.recordDenial?.(deniedFact);};const abort=()=>{ctrl.abort();};input.signal.addEventListener('abort',abort,{once:true});
 const poll=setInterval(()=>{if(checking||ctrl.signal.aborted)return;checking=true;void input.fresh().catch(abort).finally(()=>{checking=false;});},750);poll.unref();
 const timer=setTimeout(abort,remaining);timer.unref();
 try{
  await input.fresh();runtime=await launchIsolatedBrowser({origins:[primary,...input.policy.dependencyOrigins],deadlineAt:input.deadlineAt,requestBudget:input.policy.requestBudget,signal:ctrl.signal,privatePins:input.privatePins});
  const context=await runtime.browser.newContext({serviceWorkers:'block',acceptDownloads:false,ignoreHTTPSErrors:false,...(input.storageState?{storageState:input.storageState}:{})});
  let chain=Promise.resolve(),optionalAssetBlocks=0,optionalTelemetryBlocks=0;await context.routeWebSocket('**/*',ws=>{blocked=true;void ws.close();});
  await context.route('**/*',(route:Route)=>{const job=chain.then(async()=>{const req=route.request(),url=req.url(),type=req.resourceType();let reason='REVOKED_OR_EXPIRED';try{
    if(ctrl.signal.aborted)throw deny();if(req.redirectedFrom()){reason='REDIRECT_CHAIN';throw deny();}
    if(blockedKnownOptionalTelemetry(input.skipHeavyAssets,input.policy,url,req.method(),type)){await input.fresh();optionalTelemetryBlocks++;await route.abort();return;}
    if(!['GET','HEAD','OPTIONS'].includes(req.method())){reason='WRITE_METHOD';throw deny();}
    if(!discoveryReadOnlyRequest(url,req.method(),type)){reason='MUTATION_LIKE_GET';throw deny();}
    await input.fresh();if(blockedOptionalBrowserAsset(input.policy,url,req.method(),type)||skipSemanticHeavyAsset(input.skipHeavyAssets,req.method(),type)){optionalAssetBlocks++;await route.abort();return;}
    reason='UNAPPROVED_ORIGIN_OR_BUDGET';await input.budget(url,req.method(),type);reason='TRANSPORT_FAILED';
    const response=await route.fetch({maxRedirects:0,maxRetries:0,timeout:Math.min(input.policy.requestTimeoutMs,Math.max(1,input.deadlineAt.getTime()-Date.now()))});
    if(response.status()>=300&&response.status()<400&&response.status()!==304){reason='REDIRECT_RESPONSE_'+response.status();throw deny();}
    if(type==='document'&&response.status()>=400){reason='DOCUMENT_HTTP_'+response.status();throw deny();}await route.fulfill({response});
   }catch(error){if(error instanceof WorkspaceError&&error.code==='LIMIT'){reason='REQUEST_BUDGET_LIMIT';blockedLimit=true;}blocked=true;await record(reason,url,type).catch(()=>{});await route.abort().catch(()=>{});}});chain=job.then(()=>{},()=>{});return job;});
  const page=await context.newPage();const actionTimeout=()=>Math.max(1,input.paced?Math.min(input.policy.runTimeoutMs,input.deadlineAt.getTime()-Date.now()):input.policy.requestTimeoutMs);context.on('page',p=>{if(p!==page){blocked=true;void p.close().catch(()=>{});}});
  const ensure=async()=>{await chain;await input.fresh();if(blockedLimit)throw new WorkspaceError(409,'LIMIT');if(blocked||ctrl.signal.aborted||new URL(page.url()).origin!==primary)throw deny();};
  const initial:Step={action:'goto',value:input.url};const steps:Step[]=input.editing?[]:[initial];
  if(input.prefix[0]?.action!=='goto')await applyPreviewStep(page,initial,primary,actionTimeout());
  for(const s of input.prefix)await applyPreviewStep(page,s,primary,actionTimeout(),true);
  await ensure();
  if(input.reference){const snapshot=await collectDiscoverySnapshot(page,primary,1,input.prompt,!!input.authenticated);if(input.reference.selector&&!snapshot.candidates.some(c=>c.selector===input.reference!.selector))throw new WorkspaceError(409,'DISCOVERY_UNRESOLVED');await applyPreviewStep(page,input.reference,primary,actionTimeout());await ensure();return {steps:[input.reference],name:'Referenced assertion',metrics:{snapshotCount:1,candidateCounts:[snapshot.candidates.length],elapsedMs:Date.now()-started,optionalAssetBlocks,optionalTelemetryBlocks,modelCalls:0,locatorStatus:'CONFIRMED',tokenUsage:'NOT_AVAILABLE'}};}
  const prior:Array<{action:string;description:string}>=[],candidateCounts:number[]=[];const exactNavigation=explicitNavigationExpectation(input.prompt);let calls=0,name='Smart Discovery',revision=0,deferredMutation=false;const usage:ProviderTokenUsage[]=[];const usageMetrics=()=>usage.length?{reportedCalls:usage.length,promptTokens:usage.reduce((n,x)=>n+x.promptTokens,0),completionTokens:usage.reduce((n,x)=>n+x.completionTokens,0),totalTokens:usage.reduce((n,x)=>n+x.totalTokens,0),complete:usage.length===calls}:'NOT_AVAILABLE' as const;
  for(let turn=0;turn<4;turn++){
   await ensure();const snapshot=await collectDiscoverySnapshot(page,primary,++revision,input.prompt,!!input.authenticated);candidateCounts.push(snapshot.candidates.length);
   if(!snapshot.candidates.length)throw invalid();const urlBefore=page.url();
   await input.markModelCall();calls++;const decision=await chooseDiscoveryActions(input.provider,snapshot,input.prompt,prior,input.language,ctrl.signal,u=>usage.push(u));await ensure();
   if(decision.clarification)throw new WorkspaceError(409,'DISCOVERY_UNRESOLVED');if(decision.name&&safeDiscoveryLabel(decision.name))name=decision.name;
   // Drop only an invented assertion of the initial navigation URL (never a
   // human-expected URL). It has no user evidence and is not part of the task.
   const filtered={...decision,actions:decision.actions.filter(a=>!(a.action==='assertURL'&&a.value===input.url&&!groundedDiscoveryUrl(input.prompt,a.value)))};
   const selected=validateDiscoveryDecision(snapshot,filtered,input.prompt);if(page.url()!==urlBefore)throw invalid();
   let needsFresh=false;
   for(const [index,{action,candidate}] of selected.entries()){
    await ensure();
    if(candidate){const fresh=await collectDiscoverySnapshot(page,primary,++revision,input.prompt,!!input.authenticated);const same=fresh.candidates.find(c=>c.selector===candidate.selector&&c.name===candidate.name&&c.context===candidate.context&&c.role===candidate.role&&c.placeholder===candidate.placeholder);if(!same)throw invalid();}
    const semantic=candidate&&(candidate.name??candidate.label??candidate.placeholder);const step:Step=StepSchema.parse(action.action==='assertURL'?{action:'assertURL',expected:action.value,options:{exact:true}}:action.action==='assertText'?{action:'assertText',selector:candidate!.selector,expected:action.value,options:{exact:true},...(semantic?{elementText:semantic,elementTag:'smart-role:'+candidate!.role}:{})}:action.action==='assertVisible'?{action:'assertVisible',selector:candidate!.selector,...(semantic?{elementText:semantic,elementTag:'smart-role:'+candidate!.role}:{})}:{action:action.action,selector:candidate!.selector,...(semantic?{elementText:semantic,elementTag:'smart-role:'+candidate!.role}:{}),...(action.value!==null?{value:action.value}:{})});
    const interactive=['click','fill','press'].includes(action.action);if(deferredMutation&&interactive)throw new WorkspaceError(409,'DISCOVERY_UNRESOLVED');
    const terminalClick=(action.action==='click'||action.action==='press'&&candidate?.role==='button')&&!!candidate&&terminalMutationLabel([candidate.name,candidate.label,candidate.testId,candidate.placeholder].filter(Boolean).join(' '));
    if(terminalClick){await applyPreviewStep(page,step,primary,actionTimeout(),false,true);deferredMutation=true;}else{await applyPreviewStep(page,step,primary,actionTimeout());if(action.action==='click'||action.action==='press')await page.waitForTimeout(300);}
    await ensure();steps.push(step);prior.push({action:step.action,description:(candidate?.name??candidate?.placeholder??candidate?.context??'requested URL assertion')+(terminalClick?' (TERMINAL ACTION RECORDED ONLY; not executed in discovery)':'')});
    // Never use stale IDs after state-changing action. Only a scoped fill->Enter
    // sequence against exactly the same still-current input can share a snapshot.
    if(!terminalClick&&(action.action==='click'||action.action==='press')&&selected.slice(index+1).some(x=>x.candidate)){needsFresh=true;break;}
    if(steps.length>12)throw invalid();
   }
   if(exactNavigation&&!steps.some(s=>s.action.startsWith('assert'))&&steps.some(s=>s.action==='press'||s.action==='click')){const expected:Step={action:'assertURL',expected:exactNavigation,options:{exact:true}};if(coverage(input.prompt,[...steps,expected])){steps.push(expected);return {steps,name,metrics:{snapshotCount:revision,candidateCounts,elapsedMs:Date.now()-started,optionalAssetBlocks,optionalTelemetryBlocks,modelCalls:calls,locatorStatus:'CONFIRMED',tokenUsage:usageMetrics()}};}}
   if(decision.complete&&!needsFresh){if(!coverage(input.prompt,steps)||!steps.length)throw invalid();return {steps,name,metrics:{snapshotCount:revision,candidateCounts,elapsedMs:Date.now()-started,optionalAssetBlocks,optionalTelemetryBlocks,modelCalls:calls,locatorStatus:'CONFIRMED',tokenUsage:usageMetrics()}};}
  }
  throw invalid();
 }finally{clearInterval(poll);clearTimeout(timer);input.signal.removeEventListener('abort',abort);if(runtime)await runtime.close();await redis.eval("if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",1,key,token);}
}
