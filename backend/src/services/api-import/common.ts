import {createHash} from 'node:crypto';
import type {ApiImportAuth,ApiImportBody,ApiImportField,ApiImportMethod,ApiImportOperation,ApiImportVariable} from './types';
import {invalid} from './types';
export const MAX_SOURCE_BYTES=524288, MAX_OPERATIONS=100;
export const METHODS=['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'] as const;
export const BLOCKED_HEADER_NAMES=new Set(['host','content-length','transfer-encoding','connection','proxy-authorization','proxy-connection','te','trailer','upgrade','expect']);
export const SENSITIVE=/password|passwd|secret|token|api[-_]?key|credential|authorization|cookie|(?:private|access|refresh)[-_]?key|session[-_]?id|auth[-_]?code|verification[-_]?code|\botp\b/i;
const TOKEN=/\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{16,}|(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{12,}|AKIA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/i;
export const REFERENCE=/^\{\{([A-Z][A-Z0-9_]{0,99})\}\}$/;
export const record=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
export const list=(v:unknown):unknown[]=>Array.isArray(v)?v:[];
export const str=(v:unknown):string=>typeof v==='string'?v:'';
export function inspect(value:unknown,depth=0,count={n:0}):void{
 if(depth>32||++count.n>20000)invalid('IMPORT_COMPLEXITY_LIMIT');
 if(value&&typeof value==='object')for(const [k,v] of Object.entries(value)){
  if(['__proto__','constructor','prototype'].includes(k))invalid('IMPORT_UNSAFE_KEY');inspect(v,depth+1,count);
 }
}
export function parseJson(source:string){if(Buffer.byteLength(source)>MAX_SOURCE_BYTES)invalid('IMPORT_SIZE_LIMIT');let value:unknown;try{value=JSON.parse(source);}catch{invalid('IMPORT_INVALID_JSON');}inspect(value);return value;}
export function method(v:unknown):ApiImportMethod{const m=str(v).toUpperCase();if(!(METHODS as readonly string[]).includes(m))invalid('IMPORT_UNSUPPORTED_METHOD');return m as ApiImportMethod;}
export function safeSourceLabel(value:string){return /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,59}$/.test(value)&&!TOKEN.test(value)&&!/[A-Za-z0-9_-]{40,}/.test(value)?value:undefined;}
export function varName(value:string){let n=value.toUpperCase().replace(/[^A-Z0-9_]/g,'_').replace(/_+/g,'_').replace(/^_+|_+$/g,'');if(!/^[A-Z]/.test(n))n='IMPORT_'+n;return n.slice(0,100)||'IMPORT_VALUE';}
export function hash(value:string){return createHash('sha256').update(value).digest('hex');}
export function opId(index:number){return 'op-'+String(index+1);}
export class OpBuilder {
 variables=new Map<string,ApiImportVariable>(); diagnostics:string[]=[]; unsupported=false;
 constructor(public id:string){}
 issue(code:string,block=true){if(!this.diagnostics.includes(code))this.diagnostics.push(code);this.unsupported ||= block;}
 ref(name:string,secret:boolean,reason:string){const n=varName(name);const old=this.variables.get(n);this.variables.set(n,{name:n,secret:secret||Boolean(old?.secret),reason:old?.reason??reason});return '{{'+n+'}}';}
 template(value:string,key='',forceSecret=false){
  if(value.length>10000){this.issue('FIELD_LIMIT');return '';}
  const secret=forceSecret||SENSITIVE.test(key)||TOKEN.test(value);
  if(/\{\{\s*\$/.test(value)){this.issue('DYNAMIC_VARIABLE_UNSUPPORTED');return this.ref(key||'IMPORT_DYNAMIC',true,'DYNAMIC_VARIABLE');}
  if(secret){const exact=value.match(/^\{\{\s*([^{}]+?)\s*\}\}$/);return this.ref(exact?.[1]||key||'IMPORT_SECRET',true,'CREDENTIAL');}
  return value.replace(/\{\{\s*([^{}]+?)\s*\}\}/g,(_,n:string)=>this.ref(n,SENSITIVE.test(n),'VARIABLE'));
 }
 field(key:string,value:string,forceSecret=false):ApiImportField{
  if(!key||key.length>256||/[\r\n\x00]/.test(key)||TOKEN.test(key)||key.includes('{{')){this.issue('INVALID_FIELD_NAME');return {key:'invalid',value:'',enabled:false};}
  const secret=forceSecret||SENSITIVE.test(key)||TOKEN.test(value);return {key,value:this.template(value,key,secret),enabled:true,...(secret?{secret:true}:{})};
 }
 path(value:string){
  return value.split('/').map((part,i)=>TOKEN.test(part)||/^[A-Za-z0-9_-]{40,}$/.test(part)?this.ref('PATH_SECRET_'+i,true,'SENSITIVE_PATH'):part).join('/');
 }
 url(value:string):{url:string;queryParams:ApiImportField[]}{
  if(!value||value.length>8192||/[\r\n\x00]/.test(value)  ){this.issue('INVALID_OR_SENSITIVE_URL');return {url:'{{BASE_URL}}',queryParams:[]};}
  if(value.includes('#')){this.issue('URL_FRAGMENT_IGNORED',false);value=value.split('#')[0];}
  const first=value.indexOf('?');const rawBase=first===-1?value:value.slice(0,first);const base=this.template(rawBase);const q=first===-1?'':value.slice(first+1);
  const parsedBase=base.replace(/\{\{[^{}]+\}\}/g,'wt-variable');
  if(!/^\{\{[A-Z][A-Z0-9_]*\}\}(?:\/|$)/.test(base))try{const u=new URL(parsedBase);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||!u.hostname){this.issue('URL_SCHEME_OR_CREDENTIALS');return {url:'{{BASE_URL}}',queryParams:[]};}}catch{this.issue('INVALID_URL');return {url:'{{BASE_URL}}',queryParams:[]};}
  if(/[{}]/.test(base.replace(/\{\{[A-Z][A-Z0-9_]*\}\}/g,'')))this.issue('UNRESOLVED_URL_TEMPLATE');
  const parts=base.split('/');for(let i=3;i<parts.length;i++){if(TOKEN.test(parts[i])||/^[A-Za-z0-9_-]{40,}$/.test(parts[i]))parts[i]=this.ref('PATH_SECRET_'+i,true,'SENSITIVE_PATH');}
  const queryParams=Array.from(new URLSearchParams(q),([key,raw])=>this.field(key,raw));if(queryParams.length>100)this.issue('FIELD_LIMIT');
  return {url:parts.join('/'),queryParams};
 }
 json(value:unknown,key='',depth=0):unknown{
  if(depth>24){this.issue('BODY_COMPLEXITY_LIMIT');return null;}
  if(SENSITIVE.test(key)||(typeof value==='string'&&TOKEN.test(value)))return this.ref(key||'IMPORT_BODY_SECRET',true,'SENSITIVE_BODY');
  if(typeof value==='string')return this.template(value,key);
  if(Array.isArray(value))return value.map(v=>this.json(v,key,depth+1));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,this.json(v,k,depth+1)]));
  return value;
 }
 body(value:string,type:ApiImportBody['type']):ApiImportBody{
  if(value.length>128000){this.issue('BODY_LIMIT');return {type:'none'};}
  if(type==='json'){try{return {type,value:JSON.stringify(this.json(parseJson(value)))};}catch{this.issue('INVALID_JSON_BODY');return {type:'none'};}}
  if(type==='form-urlencoded')return {type,fields:Array.from(new URLSearchParams(value),([k,v])=>this.field(k,v))};
  if(type==='text'){return {type,value:this.ref('REQUEST_BODY_'+this.id,true,'UNSTRUCTURED_BODY')};}
  return {type:'none'};
 }
 authHeader(header:ApiImportField):ApiImportAuth|undefined{
  if(header.key.toLowerCase()!=='authorization')return;
  // Caller should parse literal scheme before sanitization. Unknown schemes remain header references.
  return;
 }
 finish(input:Omit<ApiImportOperation,'id'|'status'|'variables'|'diagnostics'|'declaredResponses'> & {declaredResponses?:ApiImportOperation['declaredResponses']}):ApiImportOperation{
  return {...input,id:this.id,status:this.unsupported?'UNSUPPORTED':this.variables.size?'NEEDS_CONFIGURATION':'READY',variables:[...this.variables.values()],diagnostics:this.diagnostics,declaredResponses:input.declaredResponses??[]};
 }
}
export function safeName(m:ApiImportMethod,url:string,index:number){const path=url.replace(/^https?:\/\/[^/]+/,'').replace(/^\{\{[^}]+\}\}/,'').slice(0,148);return `${m} ${path||'/'} (${index+1})`;}
export function validateHeaders(b:OpBuilder,headers:ApiImportField[],auth?:ApiImportAuth){
 const keys=headers.map(h=>h.key.toLowerCase());if(new Set(keys).size!==keys.length)b.issue('DUPLICATE_HEADER_UNSUPPORTED');
 if(keys.some(k=>BLOCKED_HEADER_NAMES.has(k)))b.issue('HTTP_HEADER_FORBIDDEN');
 if(auth&&auth.type!=='none'&&keys.includes('authorization'))b.issue('AUTH_HEADER_CONFLICT');
 if(auth?.type==='apiKey'&&(BLOCKED_HEADER_NAMES.has(auth.apiKeyName.toLowerCase())||keys.includes(auth.apiKeyName.toLowerCase())))b.issue('AUTH_HEADER_CONFLICT');
}
export function contentType(headers:ApiImportField[]){return (headers.find(h=>h.key.toLowerCase()==='content-type')?.value??'').toLowerCase();}
