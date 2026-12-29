/** Human-intent validation for one explicitly named mutation. This does not
 * grant scope, replace approval or send any request. Methods mentioned in a
 * denial or a discussion cannot silently become model-generated permission. */
const denial=/(?:\b(?:do not|don't|never|without|deny|forbid|prohibit|disallow|not allowed|not authorize|not approve)\b|(?:не\s+(?:разреш[\p{L}]*|одобр[\p{L}]*|выполня[\p{L}]*|отправ[\p{L}]*|дела[\p{L}]*|запуска[\p{L}]*)|запрещ[\p{L}]*|без\s+(?:запрос[\p{L}]*|мутац[\p{L}]*|изменени[\p{L}]*)))/iu;
const hypothetical=/(?:\b(?:what if|how to|example|for example|hypothetical|could we|would we)\b|(?:что если|как выполнить|например|пример))/iu;
function positivelyNamed(request:string,at:number,method:string){
 // The method must label this exact destination, not a prior unrelated URL.
 const before=request.slice(Math.max(0,at-160),at).split(/[;.!?\n]/u).at(-1)??'';
 const relation=new RegExp('(?:^|[^A-Za-z0-9_])'+method+'(?:\\s+(?:to|on|at|на|по адресу|запрос|request)){0,3}\\s*[:=]?\\s*$','iu');
 return relation.test(before)&&!denial.test(before)&&!hypothetical.test(before);
}
export function exactBrowserMutationMention(request:string,method:string,target:string){
 if(!['POST','PUT','PATCH','DELETE'].includes(method))return false;
 let parsed:URL;try{parsed=new URL(target);}catch{return false;}
 if(parsed.username||parsed.password||!['https:','http:'].includes(parsed.protocol))return false;
 for(const match of request.matchAll(/https?:\/\/[^\s<>"'«»]+/gu)) {
  try{if(new URL(match[0].replace(/[.,;!)]+$/,'')).href===parsed.href&&positivelyNamed(request,match.index!,method))return true;}catch{/* malformed URL */}
 }
 return false;
}
/** An already-authorized existing synthetic Suite may explicitly name an
 * HTTP mutation by method + exact saved path. Its independent native approval
 * binds the full saved URL, body, origin and selected data case. */
export function exactSyntheticMutationMention(request:string,method:string,target:string){
 if(exactBrowserMutationMention(request,method,target))return true;
 if(!['POST','PUT','PATCH','DELETE'].includes(method))return false;
 let path:string;try{path=new URL(target).pathname;}catch{return false;}
 if(!path||path==='/')return false;
 for(const match of request.matchAll(/(?:^|[\s"'«])\/(?!\/)[^\s<>"'«»,;!?)]*/gu)){
  const literal=match[0].trim().replace(/^["'«]/u,'').replace(/[.,]+$/,'');
  const at=match.index!+match[0].indexOf('/');if(literal===path&&positivelyNamed(request,at,method))return true;
 }
 return false;
}
