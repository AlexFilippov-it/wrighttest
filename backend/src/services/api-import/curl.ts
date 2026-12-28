import {OpBuilder,MAX_SOURCE_BYTES,contentType,method,safeName,opId,validateHeaders} from './common';
import type {ApiImportAuth,ApiImportField} from './types';
import {invalid} from './types';
// Shell-like quoting only. No expansion, evaluation, file reads, or command execution.
export function lexCurl(source:string):string[]{
 if(Buffer.byteLength(source)>MAX_SOURCE_BYTES)invalid('IMPORT_SIZE_LIMIT');
 const out:string[]=[];let word='',quote:'single'|'double'|null=null,started=false;
 for(let i=0;i<source.length;i++){
  const c=source[i];if(c==='\0'||c==='\r')invalid('CURL_UNSAFE_SYNTAX');
  if(quote==='single'){if(c==="'")quote=null;else word+=c;continue;}
  if(c==='\\'){
   const n=source[++i];if(n===undefined)invalid('CURL_UNTERMINATED_QUOTE');if(n==='\n')continue;
   if(quote==='double'&&!['\\','"','$','`'].includes(n))word+='\\';word+=n;started=true;continue;
  }
  if(c==='$'||c==='`')invalid('CURL_EXPANSION_UNSUPPORTED');
  if(quote==='double'){if(c==='"')quote=null;else word+=c;continue;}
  if(c==="'"||c==='"'){quote=c==="'"?'single':'double';started=true;continue;}
  if(/[|;&<>]/.test(c)||c==='('||c===')'||c==='~'||c==='#')invalid('CURL_UNSAFE_SYNTAX');
  if(c==='\n')invalid('CURL_MULTIPLE_COMMANDS');
  if(/\s/.test(c)){if(started){out.push(word);word='';started=false;}continue;}
  word+=c;started=true;
 }
 if(quote)invalid('CURL_UNTERMINATED_QUOTE');if(started)out.push(word);if(out.length>401)invalid('CURL_ARGUMENT_LIMIT');return out;
}
export function parseCurl(source:string){
 // Permit surrounding whitespace and standard backslash continuation, not multiple shell statements.
 const args=lexCurl(source.trim());if(args.shift()!=='curl')invalid('CURL_EXPECTED_COMMAND');
 const b=new OpBuilder(opId(0));let url='',m='',get=false,bodyParts:string[]=[],bodyModes:string[]=[],auth:ApiImportAuth|undefined;const headers:ApiImportField[]=[];
 const take=(i:number,inline:string|undefined)=>{const v=inline??args[i+1];if(v===undefined)invalid('CURL_MISSING_ARGUMENT');return v;};
 for(let i=0;i<args.length;i++){
  const token=args[i];const eq=token.startsWith('--')?token.indexOf('='):-1;
  const flag=eq>=0?token.slice(0,eq):token;const inline=eq>=0?token.slice(eq+1):undefined;
  if(['-G','--get','--silent','-s','--show-error','-S'].includes(flag)){if(inline!==undefined)invalid('CURL_UNSUPPORTED_OPTION');if(flag==='-G'||flag==='--get')get=true;continue;}
  if(!flag.startsWith('-')){if(url)invalid('CURL_MULTIPLE_URLS');url=token;continue;}
  if(!['-X','--request','-H','--header','-d','--data','--data-raw','--data-urlencode','-u','--user','--url'].includes(flag))invalid('CURL_UNSUPPORTED_OPTION');
  const value=take(i,inline);if(inline===undefined)i++;
  if(['-X','--request'].includes(flag)){if(m)invalid('CURL_DUPLICATE_METHOD');m=value;continue;}
  if(flag==='--url'){if(url)invalid('CURL_MULTIPLE_URLS');url=value;continue;}
  if(['-u','--user'].includes(flag)){if(auth||!value.includes(':'))invalid('CURL_AUTH_UNSUPPORTED');auth={type:'basic',username:b.ref('BASIC_USERNAME',true,'CREDENTIAL'),password:b.ref('BASIC_PASSWORD',true,'CREDENTIAL')};continue;}
  if(['-H','--header'].includes(flag)){
   const j=value.indexOf(':');if(j<=0||value.startsWith('@')||/[\r\n]/.test(value))invalid('CURL_HEADER_UNSUPPORTED');
   const k=value.slice(0,j).trim(),v=value.slice(j+1).trim();
   if(k.toLowerCase()==='authorization'&&/^bearer\s+\S+$/i.test(v)){if(auth)invalid('CURL_AUTH_UNSUPPORTED');auth={type:'bearer',token:b.ref('BEARER_TOKEN',true,'CREDENTIAL')};}
   else if(k.toLowerCase()==='authorization'&&/^basic\s+\S+$/i.test(v)){if(auth)invalid('CURL_AUTH_UNSUPPORTED');auth={type:'basic',username:b.ref('BASIC_USERNAME',true,'CREDENTIAL'),password:b.ref('BASIC_PASSWORD',true,'CREDENTIAL')};}
   else headers.push(b.field(k,v,!/^(?:accept|content-type|accept-language|cache-control|pragma|user-agent)$/i.test(k)));
   continue;
  }
  if(value.startsWith('@')||flag==='--data-urlencode'&&/^[^=]*@/.test(value))invalid('CURL_FILE_REFERENCE');
  if(flag==='--data-urlencode'){
   const j=value.indexOf('=');if(j<0)invalid('CURL_URLENCODE_REQUIRES_NAME');let key:string;try{key=decodeURIComponent(value.slice(0,j).replace(/\+/g,' '));}catch{invalid('CURL_INVALID_QUERY_ENCODING');}if(!key!)invalid('CURL_URLENCODE_REQUIRES_NAME');bodyParts.push(new URLSearchParams([[key!,value.slice(j+1)]]).toString());bodyModes.push('form');
  }else{bodyParts.push(value);bodyModes.push('raw');}
 }
 if(!url)invalid('CURL_URL_REQUIRED');if(/[{}\[\]]/.test(url.replace(/\{\{[^{}]+\}\}/g,'')))invalid('CURL_URL_GLOB_UNSUPPORTED');validateHeaders(b,headers,auth);const meth=method(m|| (get?'GET':bodyParts.length?'POST':'GET'));if(get&&meth!=='GET')invalid('CURL_GET_METHOD_CONFLICT');
 const u=b.url(url);let body;
 if(bodyParts.length){
  const ct=contentType(headers),joined=bodyParts.join('&');
  if((get||!ct||ct.includes('application/x-www-form-urlencoded'))&&joined.split('&').some(part=>!part.includes('=')||/%(?![0-9a-f]{2})/i.test(part)))invalid('CURL_FORM_ENCODING_UNSUPPORTED');
  if(get){for(const [k,v] of new URLSearchParams(joined))u.queryParams.push(b.field(k,v));}
  else if(/application\/(?:[^;]+\+)?json\b/.test(ct)){if(bodyParts.length!==1||bodyModes[0]==='form')invalid('CURL_MULTIPLE_JSON_BODY');body=b.body(joined,'json');}
  else if(!ct||ct.includes('application/x-www-form-urlencoded'))body=b.body(joined,'form-urlencoded');
  else if(ct.startsWith('text/'))body=b.body(joined,'text');
  else b.issue('BODY_MEDIA_TYPE_UNSUPPORTED');
 }
 return [b.finish({name:safeName(meth,u.url,0),method:meth,...u,headers,body,auth})];
}
