import type {Step} from '../types/step';
import {WorkspaceError} from './ai-workspace-policy';
const deny=()=>new WorkspaceError(403,'SCOPE_DENIED');
const invalid=()=>new WorkspaceError(400,'INVALID_RESPONSE');
// These are human-intent synonyms, not new browser actions. English search
// commands must name a browser input and explicitly supply the value.
// Mask literal text before recognizing English imperative verbs. A search
// term such as "press Enter" or "run a browser test" is not a command.
export function unquotedIntent(prompt:string){
 let quote:string|null=null,escaped=false,out='';
 for(let i=0;i<prompt.length;i++){
  const c=prompt[i];
  if(quote){out+=' ';if(escaped){escaped=false;continue;}if(c==='\\'){escaped=true;continue;}if(c===quote)quote=null;continue;}
  const closing=c==='"'?'"':c==='“'?'”':c==='‘'?'’':c==='«'?'»':c==="'"&&(i===0||/[\s(]/u.test(prompt[i-1]))?"'":null;
  if(closing){quote=closing;out+=' ';}else out+=c;
 }
 return out;
}
export function discoveryContinuationIntent(prompt:string){
 // Preserve the established RU route; EN additions require actual action and
 // an explicit existing/current Check or a current/opened page reference.
 if(/(?:на открывшейся странице|на текущей странице)/iu.test(prompt))return true;
 const text=unquotedIntent(prompt).trim();
 if(/^(?:what|why|how|when|where|which|can|could|would|show|explain|describe|review|summarize|history)\b/iu.test(text)||/\b(?:do not|don't|never)\s+(?:extend|open|click|find|locate|verify)\b/iu.test(text))return false;
 return /\b(?:click|find|locate|open|verify)\b/iu.test(text)&&/\b(?:on|in) (?:the )?(?:opened|current) page\b|\bextend (?:the )?(?:existing|current) (?:check|test)\b/iu.test(text);
}
const classicFillIntent=(prompt:string)=>/(?:введ|напиш|заполн)/iu.test(prompt)||/\b(?:fill|type)\b/iu.test(unquotedIntent(prompt));
function explicitEnglishSearchValues(prompt:string){
 const text=unquotedIntent(prompt);
 if(!/\b(?:search (?:field|box|input|form)|input field|text field|searchbox|textbox)\b/iu.test(text))return [] as string[];
 // A discussion of a quoted command is not an imperative search request.
 if(/^(?:what|why|how|when|where|which|show|explain|describe|review|summarize|history)\b/iu.test(text.trim()))return [];
 const values:string[]=[];
 for(const m of prompt.matchAll(/\b(?:enter|search for)\s+(?:"([^"\n]{1,120})"|“([^”\n]{1,120})”|‘([^’\n]{1,120})’|'([^'\n]{1,120})'|([^,;.\n]{1,120}?)(?=\s+(?:and|then)\b|[,;.\n]|$))/giu)){
  if(!/^(?:enter|search for)\b/iu.test(text.slice(m.index!)))continue;
  const preceding=prompt.slice(Math.max(0,m.index!-36),m.index!);
  if(/(?:press|hit|tap|do not|don't|never|without)\s*$/iu.test(preceding))continue;
  const value=(m[1]??m[2]??m[3]??m[4]??m[5]).trim();
  // Quoted Enter is a valid value. Unquoted Enter/Return is ambiguous.
  if(!value||m[5]!==undefined&&/^(?:and|then|to|the|a|an|enter|return|key|keyboard)\b/iu.test(value))continue;
  values.push(value);
 }
 return [...new Set(values)];
}
export function discoveryFillIntent(prompt:string,value?:string){
 if(classicFillIntent(prompt))return true;
 const explicit=explicitEnglishSearchValues(prompt);
 return value===undefined?explicit.length>0:explicit.some(x=>x.normalize('NFC')===value.normalize('NFC'));
}
export function discoveryPressIntent(prompt:string){
 // A verb to enter a field is not a request to press the Enter key.
 return /(?:\b(?:press|hit|tap)\s+(?:the\s+)?Enter\b|(?:нажм|нажа|нажать)[\p{L}]*\s+(?:клавиш[\p{L}]*\s+)?(?:Enter|ввод)|\bEnter\s+key\b)/iu.test(unquotedIntent(prompt));
}
export const discoveryIntent=(prompt:string)=>(discoveryContinuationIntent(prompt)||/(?:найди|найти|отыщи|определ[иь].{0,30}элемент|find|locate|discover|smart\s+element|обнаруж[иь]|между\s+(?:третьим|3(?:-м)?)\s+и\s+(?:четв[её]ртым|4(?:-м)?))/iu.test(prompt)||/(?:создай|составь|create|build).{0,80}(?:тест|проверк|check).{0,500}(?:нажм|введ|открой|click|fill|go to)/iu.test(prompt))&&!/(?:черновик|без исследования|unverified draft|\bSQL\b|\bAPI\s*(?:check|проверк)|\bPOST\s+https?:|\bSuite\b)/iu.test(prompt);
export function discoveryRunIntent(prompt:string){
 const command=unquotedIntent(prompt);
 return !/(?:не\s+(?:запуска|выполня)|без\s+запуска|without\s+(?:running|executing|execution)|(?:do not|don't|never|no)\s+(?:run|execute))/iu.test(command)&&/(?:запус(?:ти|тить)|выполн(?:и|ить)\s+(?:тест|проверк|check)|\brun\s+(?:it\b|(?:a\s+)?(?:(?:reusable|browser|UI)\s+){0,2}(?:test|check)\b))/iu.test(command);
}
export function discoveryInsertionIntent(prompt:string){const m=/(?:между\s+(\d{1,2})(?:-м)?\s+и\s+(\d{1,2})(?:-м)?|between\s+steps?\s+(\d{1,2})\s+and\s+(\d{1,2}))/iu.exec(prompt);if(m){const a=Number(m[1]??m[3]),b=Number(m[2]??m[4]);return b===a+1?a:null;}return /между\s+третьим\s+и\s+четв[её]ртым/iu.test(prompt)?3:null;}
export function discoveryReplayPrefix(steps:readonly Step[],index:number){
 if(index<0||index>steps.length||index>12)throw invalid();
 const prefix=steps.slice(0,index);
 for(const s of prefix){if(!['goto','click','fill','press','assertVisible','assertText','assertURL','waitForSelector'].includes(s.action)||s.secret||s.options?.nth!==undefined||s.selectorCandidates?.length||/\{\{|password|passwd|secret|token|credential|cookie/i.test((s.value??'')+' '+(s.selector??''))||s.action==='press'&&s.value!=='Enter')throw deny();}
 return prefix;
}
export function coverage(prompt:string,steps:readonly Step[]){
 const actions=new Set(steps.map(s=>s.action));
 if(discoveryFillIntent(prompt)&&!steps.some(s=>s.action==='fill'&&!!s.value&&discoveryFillIntent(prompt,s.value)))return false;
 if(explicitEnglishSearchValues(prompt).some(value=>!steps.some(s=>s.action==='fill'&&s.value?.normalize('NFC')===value.normalize('NFC'))))return false;
 if(discoveryPressIntent(prompt)&&!steps.some(s=>s.action==='press'&&s.value==='Enter'))return false;
 if(/(?:нажм|нажа|клик|click)/iu.test(prompt)&&!actions.has('click')&&!actions.has('press'))return false;
 if(/(?:проверь|проверить|убедись|ожидаем|должн|assert|verify|expect|результат)/iu.test(prompt)&&![...actions].some(a=>a.startsWith('assert')))return false;
 const expected=[...prompt.matchAll(/https?:\/\/[^\s<>"'«»]+/gu)].map(m=>m[0].replace(/[.,;!)]+$/,'')).filter(value=>groundedDiscoveryUrl(prompt,value));
 if(expected.some(value=>!steps.some(s=>s.action==='assertURL'&&s.expected===value)))return false;
 // Preserve ALL explicit expected text literals, not just any assertion.
 const literals=[...prompt.matchAll(/«([^»\n]{1,120})»|"([^"\n]{1,120})"/gu)];
 for(const m of literals){const preceding=prompt.slice(Math.max(0,m.index!-140),m.index);const assertIndex=Math.max(...[...preceding.matchAll(/(?:проверь|проверить|assert|verify|ожидаем)/giu)].map(x=>x.index!),-1);if(assertIndex<0)continue;const clause=preceding.slice(assertIndex);if(/(?:нажм|введ|открой|click|fill|navigate)/iu.test(clause))continue;
  const value=m[1]??m[2];
  // An explicit equality/price/precise-text expectation is stronger than visibility.
  // Adding a visibility synonym must never let a user-supplied exact value be replaced by existence.
  if(/(?:точн[\p{L}]*\s+(?:видим[\p{L}]*\s+)?текст|exact\s+(?:visible\s+)?text|цен[ау]|равн|equals)/iu.test(clause)){if(!steps.some(s=>s.action==='assertText'&&s.expected===value))return false;continue;}
  if(/(?:видим|(?<![\p{L}])(?:виден|видна|видно|видны)(?![\p{L}])|налич|visible|appears|отображ)/iu.test(clause)){if(!steps.some(s=>s.action==='assertVisible'&&(s.elementText===value||s.selector?.includes(JSON.stringify(value).slice(1,-1)))))return false;continue;}
  if(/(?:точн[\p{L}]*\s+текст|текст\s|expected text|assert text|verify text|цен[ау]|равн)/iu.test(clause)&&!steps.some(s=>s.action==='assertText'&&s.expected===value))return false;
 }
 for(const m of prompt.matchAll(/\b\d+(?:[ ]\d{3})*(?:[.,]\d+)?\s*(?:₽|руб(?:лей|ля)?|USD|EUR)/giu)){if(literals.some(q=>m.index!>=q.index!&&m.index!<q.index!+q[0].length))continue;const before=prompt.slice(Math.max(0,m.index!-100),m.index);if(/(?:проверь|проверить|verify|assert|ожидаем).{0,80}(?:цен|price|текст|text)/iu.test(before)&&!steps.some(s=>s.action==='assertText'&&s.expected===m[0]))return false;}
 return true;
}

/** Exact independently supplied final URL is not an element; preserve it without
 * asking the model to infer or copy the browser's observed URL. Only a single
 * explicit navigation assertion can take this deterministic path. */
export function explicitNavigationExpectation(prompt:string){
 const urls=[...prompt.matchAll(/https?:\/\/[^\s<>"'«»]+/gu)].map(m=>m[0].replace(/[.,;!)]+$/,''));
 const intents=[...prompt.matchAll(/(?:проверь|проверить|убедись|assert|verify|expect)/giu)];
 if(urls.length!==2||intents.length!==1)return null;
 const tail=prompt.slice(intents[0].index);if(!/(?:переход|перей|откр[оы]|url|redirect|navigate)/iu.test(tail)||!tail.includes(urls[1])||/(?:текст|цен[ау]|видим|поле|кнопк|count|text|visible|price)/iu.test(tail.replace(urls[1],'')))return null;
 return urls[1];
}

export function groundedDiscoveryUrl(prom:string,value:string){
 for(const m of prom.matchAll(/https?:\/\/[^\s<>"'«»]+/gu)){
  if(m[0].replace(/[.,;!)]+$/,'')!==value)continue;
  const preceding=prom.slice(Math.max(0,m.index!-140),m.index);
  if(/(?:проверь|проверить|убедись|assert|verify|expect|ожидаем|должн|результат).{0,110}(?:переход|перей|откр[оы]|url|redirect|navigate)/iu.test(preceding))return true;
 }
 return false;
}

const mutationLabelPattern=/(?:add[ _-]?(?:to[ _-]?)?cart|cart[ _-]?add|в корзину|добав[\p{L}]*\s+в\s+корзин|checkout|place[ _-]?order|buy now|purchase|купить|заказать|оформ[\p{L}]*\s+заказ|оплат|pay(?:ment)?|удал[\p{L}]*|delete|remove|logout|sign[ _-]?out|выйти|выход|submit|отправ[\p{L}]*|сохран[\p{L}]*|save[ _-]?changes|обновить|update[ _-]?record|отмен[\p{L}]*\s+заказ)/iu;
export const terminalMutationLabel=(text:string)=>mutationLabelPattern.test(text);
/** Methods alone do not prove read-only semantics. Block common state-changing
 * GET actions/paths/parameters, including encoded variants. Unknown servers
 * may implement unsafe GETs: exact owner Scope and bounded approval still apply. */
export function discoveryReadOnlyRequest(raw:string,method:string,resourceType?:string){
 if(!['GET','HEAD','OPTIONS'].includes(method))return false;
 const normalize=(text:string)=>{let x=text;for(let i=0;i<2&&/%[0-9a-f]{2}/i.test(x);i++)x=decodeURIComponent(x);return x.toLocaleLowerCase().replace(/_/g,'-');};
 try{const u=new URL(raw);if(u.username||u.password||!['https:','http:'].includes(u.protocol))return false;
  const path=normalize(u.pathname);
  const staticAsset=['script','stylesheet'].includes(resourceType??'')&&!u.pathname.includes('%')&&!path.includes('..')&&/^\/wp-content\/(?:plugins|themes)\/[a-z0-9-]+\/assets\/(?:js|css)\/(?:[a-z0-9_.-]+\/)*[a-z0-9_.-]+\.(?:js|css)$/i.test(path)&&[...u.searchParams.keys()].length<=1&&[...u.searchParams].every(([k,v])=>k==='ver'&&/^[a-z0-9._-]{1,48}$/i.test(v));
  if(!staticAsset&&/(?:^|[\/-])(?:add-to-cart|cart-add|add-cart|remove-item|empty-cart|logout|log-out|signout|sign-out|delete|remove|destroy|checkout|submit|payment|pay|place-order|order-create|create-order|cancel-order|update|mutate)(?:$|[\/.-])/i.test(path))return false;
  for(const [k,v] of u.searchParams){const key=normalize(k),value=normalize(v);
   if(/nonce|csrf/i.test(key)||/(?:^|[-.])(?:add-to-cart|cart-add|remove-item|empty-cart|logout|delete|remove|submit|order|payment|pay|nonce|wc-ajax|csrf|mutation)(?:$|[-.])/i.test(key))return false;
   if(/^(?:action|op|cmd|do|operation|method|task)$/i.test(key)&&! /^(?:get|read|list|search|view|status|show|fetch|query|details)$/i.test(value))return false;
  }return true;
 }catch{return false;}
}

export function authenticatedDiscoveryIntent(prompt:string){
 prompt=unquotedIntent(prompt);
 return !/(?:без|не\s+использ(?:уй|овать)|do not use|don't use|without|never use)\s+(?:(?:сохран[\p{L}]*|saved)\s+)?(?:авторизац|authentication)/iu.test(prompt)&&/(?:с сохран[её]нн[\p{L}]*\s+авторизац|используй сохран[её]нн[\p{L}]*\s+авторизац|use saved authentication|with saved authentication)/iu.test(prompt);
}

// Workspace private Browser runs are intentionally restricted to read-only navigation and assertions.
export function assertPrivateWorkspaceReadOnly(steps:Step[]){
 const allowed=new Set(['goto','waitForSelector','wait','assertVisible','assertText','assertURL','assertTitle','assertCount','captureValue','accessibilityAudit']);
 if(!steps.length||steps.some(step=>!allowed.has(step.action)||step.action==='goto'&&!discoveryReadOnlyRequest(step.value??'','GET')))throw deny();
}
