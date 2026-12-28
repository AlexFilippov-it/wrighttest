export type ManagementIntent = {kind:'PROJECT_NEW';name:string;baseUrl?:string;dependencyOrigins?:string[]}|{kind:'BROWSER_ACCESS';baseUrl:string;dependencyOrigins?:string[];resumePrompt?:string}|{kind:'PROJECT_SELECT'|'PROJECT_NAME'|'PROJECT_DESCRIPTION'|'ENVIRONMENT_SELECT'|'ENVIRONMENT_NAME';name:string}|{kind:'ENVIRONMENT_NEW';name:string;baseUrl?:string;runAfter?:boolean}|{kind:'ENVIRONMENT_URL';baseUrl:string};
const clean=(value:string)=>value.trim().replace(/^[«"']|[»"']$/g,'');
export function managementUrl(value:string):string|null{try{const u=new URL(value);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&!u.search&&!u.hash?u.href:null;}catch{return null;}}
/** Exact management commands are deliberately local; no project inventory, credentials or model calls. */
export function managementIntent(text:string):ManagementIntent|null{
 const s=text.trim();let m:RegExpExecArray|null;
 const urls=[...s.matchAll(/https?:\/\/[^\s<>"'«»]+/gu)].map(x=>managementUrl(x[0].replace(/[.,;!)]+$/,''))).filter((x):x is string=>x!==null);
 m=/^(?:создай(?: новый)? проект|create(?: a new)? project)\s*(.*?)\s*(?:с базовым URL|с URL|на сайте|сайт|URL|with base URL|with URL)?\s*(https?:\/\/[^\s<>"'«»]+)(?:\s.*)?$/iu.exec(s);if(m&&urls[0]){const n=clean(m[1]).replace(/\s+(?:с базовым URL|с URL|на сайте|сайт|URL|with base URL|with URL)$/iu,'').trim();return {kind:'PROJECT_NEW',name:n||new URL(urls[0]).hostname,baseUrl:urls[0],dependencyOrigins:urls.slice(1).map(u=>new URL(u).origin)};}
 if(/^https?:\/\/[^\s]+$/iu.test(s)&&urls[0])return {kind:'BROWSER_ACCESS',baseUrl:urls[0],dependencyOrigins:[]};
 if(/^(?:настрой|разреши|configure|allow)\s+(?:браузерный доступ|браузерное исследование|browser access|browser discovery)/iu.test(s)&&urls[0])return {kind:'BROWSER_ACCESS',baseUrl:urls[0],dependencyOrigins:urls.slice(1).map(u=>new URL(u).origin)};
 for(const [kind,re] of [
 ['PROJECT_NEW',/^(?:создай(?: новый)? проект|create(?: a new)? project)\s+(.+)$/iu],
 ['PROJECT_SELECT',/^(?:выбери|открой|переключись на)\s+проект\s+(.+)$/iu],
 ['PROJECT_SELECT',/^(?:select|open|switch to) project\s+(.+)$/iu],
 ['PROJECT_NAME',/^(?:переименуй проект(?: в)?|rename project(?: to)?)\s+(.+)$/iu],
 ['PROJECT_DESCRIPTION',/^(?:описание проекта|измени описание проекта(?: на)?|project description|set project description(?: to)?)\s*[:—-]?\s*(.+)$/iu],
 ['ENVIRONMENT_SELECT',/^(?:выбери окружение|select environment)\s+(.+)$/iu],
 ['ENVIRONMENT_NAME',/^(?:переименуй окружение(?: в)?|rename environment(?: to)?)\s+(.+)$/iu],
 ] as const){m=re.exec(s);if(m){const name=clean(m[1]);if(!name||name.length>(kind==='PROJECT_DESCRIPTION'?1000:100)||/[\n\r]/.test(name))return null;return {kind,name};}}
 m=/^(?:создай|добавь|create|add)\s+(?:новое |new )?(?:окружение|environment)\s+(.+)$/iu.exec(s);if(m){const runSuffix=/\s+(?:и\s+(?:запусти|выполни)(?:\s+(?:его|её|ее|проверку|созданную проверку|тест))?|and\s+(?:run|execute)(?:\s+(?:it|the check))?)\s*[.!]?$/iu.exec(m[1]);const envText=runSuffix?m[1].slice(0,runSuffix.index):m[1];const urlMatch=/\s+(?:с базовым URL|с URL|with base URL|with URL)\s+(https?:\/\/\S+)$/iu.exec(envText);const name=clean(urlMatch?envText.slice(0,urlMatch.index):envText);const baseUrl=urlMatch?managementUrl(urlMatch[1]):undefined;if(!name||name.length>50||(urlMatch&&!baseUrl))return null;return {kind:'ENVIRONMENT_NEW',name,...(baseUrl?{baseUrl}:{}),...(runSuffix?{runAfter:true}:{})};}
 m=/^(?:укажи|задай|установи|измени|set|change)\s+(?:базовый URL|base URL)\s*[:—-]?\s*(https?:\/\/\S+)$/iu.exec(s);if(m){const baseUrl=managementUrl(m[1]);if(baseUrl)return {kind:'ENVIRONMENT_URL',baseUrl};}
 return null;
}

/** UI routing hint only. Backend still enforces the exact current grant, runtime and Scope. */
export function workspacePrivateBrowserOrigins(value:unknown,now=Date.now()):string[]{
 if(!value||typeof value!=='object')return [];
 const result=value as {configuration?:{enabled?:boolean;expiresAt?:string;origins?:unknown[]};operatorOrigins?:unknown[]};
 const config=result.configuration;if(!config?.enabled||typeof config.expiresAt!=='string'||!Number.isFinite(Date.parse(config.expiresAt))||Date.parse(config.expiresAt)<=now||!Array.isArray(config.origins)||!Array.isArray(result.operatorOrigins))return [];
 return [...new Set(config.origins.filter((x):x is string=>typeof x==='string'&&result.operatorOrigins!.includes(x)&&x.startsWith('https://')&&managementUrl(x)===x+'/'))];
}
