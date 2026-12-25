import type { AuthStorageState } from './auth-state-storage';
import { WorkspaceError } from './ai-workspace-policy';

export type BrowserIsolationPermission = {
  enabled:boolean; revision:number; origins:string[]; dependencyOrigins:string[]; expiresAt:Date|null;
  requestBudget:number; requestTimeoutMs:number; runTimeoutMs:number; maxConcurrency:number; allowSavedAuthentication:boolean;
};
export type BrowserExecutionPolicy = {
  revision:number; primaryOrigins:string[]; dependencyOrigins:string[]; expiresAt:string; requestBudget:number;
  requestTimeoutMs:number; runTimeoutMs:number; maxConcurrency:1; allowSavedAuthentication:boolean;
};
const denied=()=>new WorkspaceError(403,'SCOPE_DENIED');

/** Do not widen a check's navigation origins. Exact read-only dependencies
 * are separately owner-approved, intersect the current Security Scope,
 * and never authorize a mutation or a top-level navigation. */
export function selectBrowserExecutionPolicy(input:{
  permission:BrowserIsolationPermission|null; navigationOrigins:string[]; scopeOrigins:string[];
  runtimeAvailable:boolean; execute:boolean; legacyLoopback:boolean; savedAuthentication:boolean; configuredButUnavailable?:boolean; now?:Date;
}):BrowserExecutionPolicy|null{
  const {permission:p,navigationOrigins:nav,scopeOrigins,execute}=input;
  if(!nav.length){if(execute&&input.savedAuthentication)throw denied();return null;}
  if(p){
    const now=input.now??new Date();
    const allowed=p.enabled&&p.expiresAt&&p.expiresAt>now&&p.maxConcurrency===1&&
      nav.every(o=>p.origins.includes(o)&&scopeOrigins.includes(o))&&
      p.dependencyOrigins.every(o=>scopeOrigins.includes(o)&&!p.origins.includes(o))&&
      p.origins.every(o=>scopeOrigins.includes(o));
    if(!allowed||!input.runtimeAvailable||input.savedAuthentication&&!p.allowSavedAuthentication){
      if(execute)throw denied();return null;
    }
    return {revision:p.revision,primaryOrigins:[...nav],dependencyOrigins:[...p.dependencyOrigins],
      expiresAt:p.expiresAt!.toISOString(),requestBudget:p.requestBudget,requestTimeoutMs:p.requestTimeoutMs,
      runTimeoutMs:p.runTimeoutMs,maxConcurrency:1,allowSavedAuthentication:p.allowSavedAuthentication};
  }
  if(execute&&input.configuredButUnavailable)throw denied();
  // Existing isolated literal-loopback harness only. A real network target
  // has no legacy execution path, regardless of operator availability.
  if(execute&&(!input.legacyLoopback||input.savedAuthentication))throw new WorkspaceError(400,'UNSUPPORTED_TASK');
  return null;
}
export function assertBrowserRequestPolicy(policy:BrowserExecutionPolicy,url:string,method:string,resourceType?:string){
  let origin:string;try{origin=new URL(url).origin;}catch{throw denied();}
  if(policy.primaryOrigins.includes(origin))return;
  if(!policy.dependencyOrigins.includes(origin)||!['GET','HEAD','OPTIONS'].includes(method)||resourceType==='document')throw denied();
}
/** Only the existing environment's saved state is loaded by the trusted
 * worker. Never hand off sibling origins or broad domain cookies. Narrow
 * exact matching domains to host-only; a dependency on the same host
 * cannot be isolated by cookie port, so fail closed. Values remain in memory. */
export function scopeBrowserAuthentication(state:AuthStorageState,policy:BrowserExecutionPolicy):AuthStorageState{
  if(!policy.allowSavedAuthentication)throw denied();
  const hosts=new Set(policy.primaryOrigins.map(o=>new URL(o).hostname));
  const dependencies=new Set(policy.dependencyOrigins.map(o=>new URL(o).hostname));
  const cookies=state.cookies.flatMap(c=>{
    const host=c.domain.toLowerCase().replace(/^\./,'');
    if(!hosts.has(host))return [];
    if(dependencies.has(host))throw denied();
    if((c as {partitionKey?:unknown}).partitionKey!==undefined)throw denied();
    return [{...c,domain:host}];
  });
  const origins=state.origins.filter(o=>policy.primaryOrigins.includes(o.origin));
  if(!cookies.length&&!origins.length)throw denied();
  return {cookies,origins};
}

/** Block unapproved optional third-party assets without contacting them; the
 * actual DOM/assertion remains authoritative. Never ignore navigation, write
 * methods, redirects, or primary-origin denial. Unknown cross-origin API
 * requests are not silently treated as optional. */
export function blockedOptionalBrowserAsset(policy:BrowserExecutionPolicy,url:string,method:string,resourceType:string){
 if(!['GET','HEAD','OPTIONS'].includes(method)||resourceType==='document')return false;
 try{const u=new URL(url);if([...policy.primaryOrigins,...policy.dependencyOrigins].includes(u.origin))return false;
  if(['image','font','media','stylesheet','script','other','ping'].includes(resourceType))return true;
  return ['xhr','fetch','beacon'].includes(resourceType)&&['www.google-analytics.com','analytics.google.com','mc.yandex.ru','metrika.yandex.ru','www.googletagmanager.com','stats.g.doubleclick.net'].includes(u.hostname);
 }catch{return false;}
}

/** V2 semantic-only discovery/checks may omit nonessential heavy assets;
 * never omit script, stylesheet, XHR, document or media requested by a test. */
export function semanticBrowserAssetsOptional(prompt:string,steps?:unknown){
 const visual=/(?:изображ|фотограф|фото|картинк|скриншот|галере|image|photo|visual|font|шрифт|видео|audio|media|(?:^|[^a-z])img(?:[^a-z]|$)|(?:^|[^a-z])src(?:[^a-z]|$))/iu;return !visual.test(prompt)&&(!steps||!visual.test(JSON.stringify(steps)));
}
export function skipSemanticHeavyAsset(enabled:boolean|undefined,method:string,resourceType:string){return enabled===true&&['GET','HEAD','OPTIONS'].includes(method)&&['image','font','media'].includes(resourceType);}

/** Known optional analytics from the explicitly approved All Laminate product
 * UI. This is a deny-before-transport exception, NEVER an authorization to
 * send a POST. No body access; all other writes remain hard denials. */
export function blockedKnownOptionalTelemetry(nonvisualV2:boolean|undefined,policy:BrowserExecutionPolicy,url:string,method:string,resourceType:string){
 if(!nonvisualV2||method!=='POST'||!['fetch','xhr','beacon'].includes(resourceType))return false;
 try{const u=new URL(url);return u.origin==='https://all-laminate.com'&&policy.primaryOrigins.includes(u.origin)&&!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname==='/wp-json/seller-platform/v1/analytics/events';}catch{return false;}
}
