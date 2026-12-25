import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { z } from 'zod';
import type { AiProvider } from '@prisma/client';

export const providerPresets = ['OLLAMA', 'LM_STUDIO', 'CUSTOM'] as const;
export const providerInputSchema = z.strictObject({
  name:z.string().trim().min(1).max(80), preset:z.enum(providerPresets), baseUrl:z.string().trim().min(1).max(512),
  model:z.string().trim().min(1).max(160).regex(/^[A-Za-z0-9._:/@+\-]+$/),
  apiKey:z.string().min(1).max(4096).regex(/^[\x21-\x7e]+$/).nullable().optional(),
  timeoutMs:z.number().int().min(1000).max(120000), maxTokens:z.number().int().min(128).max(8192),
});
export type ProviderInput = z.infer<typeof providerInputSchema>;
export class ProviderError extends Error {
  constructor(public readonly code: 'INVALID_URL'|'DESTINATION_DENIED'|'KEY_UNAVAILABLE'|'TIMEOUT'|'CANCELLED'|'UNREACHABLE'|'HTTP_ERROR'|'RESPONSE_LIMIT'|'INVALID_RESPONSE'|'RESPONSE_TRUNCATED'|'RESPONSE_REFUSED'|'RESPONSE_EMPTY'|'MODEL_NOT_AVAILABLE', public readonly providerStatus?:number,public readonly providerCode?:string,public readonly providerParam?:string) { super(code); }
}
const SAFE_PROVIDER_CODES=new Set(['unsupported_parameter','unsupported_value','invalid_request_error','model_not_found','invalid_api_key','insufficient_quota','rate_limit_exceeded','context_length_exceeded','invalid_parameter','unsupported_model','permission_denied','server_error']);
const SAFE_PROVIDER_PARAMS=new Set(['max_tokens','max_completion_tokens','max_output_tokens','model','messages','input','stream','temperature','reasoning_effort','reasoning','response_format','text']);
/** Only transport-classified, allowlisted values may outlive a provider call. */
export function safeProviderErrorDetails(error:unknown):{providerStatus?:number;providerCode?:string;providerParam?:string}{
  if(!(error instanceof ProviderError)||error.code!=='HTTP_ERROR')return {};
  return {
    ...(Number.isInteger(error.providerStatus)&&error.providerStatus!>=300&&error.providerStatus!<=599?{providerStatus:error.providerStatus}:{}),
    ...(error.providerCode&&SAFE_PROVIDER_CODES.has(error.providerCode)?{providerCode:error.providerCode}:{}),
    ...(error.providerParam&&SAFE_PROVIDER_PARAMS.has(error.providerParam)?{providerParam:error.providerParam}:{}),
  };
}
function safeProviderHttpError(status:number,body:Buffer){
  let code:string|undefined,param:string|undefined;
  try{const parsed=JSON.parse(body.toString('utf8'));const err=parsed?.error;if(typeof err?.code==='string'&&SAFE_PROVIDER_CODES.has(err.code))code=err.code;
    if(typeof err?.param==='string'&&SAFE_PROVIDER_PARAMS.has(err.param))param=err.param;
    if(!code&&typeof err?.type==='string'&&SAFE_PROVIDER_CODES.has(err.type))code=err.type;
  }catch{/* never expose arbitrary upstream body */}
  return new ProviderError('HTTP_ERROR',status,code,param);
}
const MAX_RESPONSE_BYTES=256*1024;
const MAX_REQUEST_BYTES=256*1024;
function containsCredential(value:unknown,credential:string,depth=0):boolean {
  if(depth>32)return true;
  if(typeof value==='string'){if(value===credential||(credential.length>=8&&value.includes(credential)))return true;
    if(depth<3&&value.trim().startsWith('{')){try{return containsCredential(JSON.parse(value),credential,depth+1);}catch{}}return false;}
  if(Array.isArray(value))return value.some(item=>containsCredential(item,credential,depth+1));
  if(value&&typeof value==='object')return Object.entries(value).some(([k,v])=>containsCredential(k,credential,depth+1)||containsCredential(v,credential,depth+1));return false;
}
function key() {
  const source=process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY ?? '';
  if(!/^[a-f\d]{64}$/i.test(source))throw new ProviderError('KEY_UNAVAILABLE');
  return Buffer.from(hkdfSync('sha256',Buffer.from(source,'hex'),Buffer.alloc(0),'wrighttest:ai-provider:v1',32));
}
export function encryptAiKey(value:string,providerId:string,baseUrl:string) {
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(),iv);
  cipher.setAAD(Buffer.from(JSON.stringify([providerId,baseUrl])));
  const data=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
  return ['v1',iv.toString('base64url'),cipher.getAuthTag().toString('base64url'),data.toString('base64url')].join('.');
}
function decryptAiKey(value:string,providerId:string,baseUrl:string) {
  try {const [version,iv,tag,data]=value.split('.');if(version!=='v1')throw Error();
    const decipher=createDecipheriv('aes-256-gcm',key(),Buffer.from(iv,'base64url'));
    decipher.setAAD(Buffer.from(JSON.stringify([providerId,baseUrl])));decipher.setAuthTag(Buffer.from(tag,'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(data,'base64url')),decipher.final()]).toString('utf8');
  }catch{throw new ProviderError('KEY_UNAVAILABLE');}
}
function v4Parts(ip:string){return ip.split('.').map(Number);}
function isLocalV4(ip:string){if(isIP(ip)!==4)return false;const [a,b]=v4Parts(ip);return a===127||a===10||(a===172&&b>=16&&b<=31)||(a===192&&b===168);}
function isPublicV4(ip:string){if(isIP(ip)!==4||isLocalV4(ip))return false;const [a,b,c]=v4Parts(ip);
  return a>0&&a<224&&!(a===100&&b>=64&&b<=127)&&!(a===169&&b===254)&&!(a===192&&b===0)&&(a!==192||b!==88||c!==99)&&!(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113)&&!(a===192&&b===0&&c===2);
}
function hostname(url:URL){return url.hostname.replace(/^\[|\]$/g,'');}
export function normalizeProviderUrl(value:string) {
  let url:URL;try{url=new URL(value);}catch{throw new ProviderError('INVALID_URL');}
  const host=hostname(url);const ip=isIP(host);const local=host==='localhost'||host==='::1'||isLocalV4(host);
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||!host||
    !/^\/[A-Za-z0-9._~/-]*$/.test(url.pathname)||url.pathname.includes('//'))throw new ProviderError('INVALID_URL');
  if(url.protocol==='http:'&&!local)throw new ProviderError('DESTINATION_DENIED');
  if(ip&&!local&&!isPublicV4(host))throw new ProviderError('DESTINATION_DENIED');
  if(!ip&&host!=='localhost'&&(!host.includes('.')||host.endsWith('.local')||host.endsWith('.internal')||host.endsWith('.localhost')))throw new ProviderError('DESTINATION_DENIED');
  url.pathname=url.pathname.replace(/\/+$/,'')||'/';return url.toString().replace(/\/$/,'');
}
export function publicProvider(row:AiProvider){return {id:row.id,name:row.name,preset:row.preset,baseUrl:row.baseUrl,model:row.model,timeoutMs:row.timeoutMs,maxTokens:row.maxTokens,revision:row.revision,hasApiKey:Boolean(row.encryptedApiKey),updatedAt:row.updatedAt.toISOString()};}
export function providerDestination(row:AiProvider){return {id:row.id,name:row.name,baseUrl:row.baseUrl,model:row.model,revision:row.revision,timeoutMs:row.timeoutMs,maxTokens:row.maxTokens};}
async function resolveDestination(url:URL,signal:AbortSignal){const host=hostname(url);if(host==='localhost')return {address:'127.0.0.1',family:4};if(isIP(host))return {address:host,family:isIP(host)};
  // Public DNS names are HTTPS-only and all resolved IPv4 addresses must be public.
  // Connecting with an explicitly pinned result prevents DNS rebinding between resolution and connection.
  const found=await new Promise<Awaited<ReturnType<typeof lookup>>|{address:string;family:number}[]>((resolve,reject)=>{
    const onAbort=()=>reject(new ProviderError('TIMEOUT'));signal.addEventListener('abort',onAbort,{once:true});
    if(signal.aborted){onAbort();return;}
    lookup(host,{all:true,family:4}).then(resolve,()=>reject(new ProviderError('UNREACHABLE'))).finally(()=>signal.removeEventListener('abort',onAbort));
  });
  if(!Array.isArray(found)||!found.length||found.some(item=>!isPublicV4(item.address)))throw new ProviderError('DESTINATION_DENIED');
  return found[0];
}
export async function callProvider(row:AiProvider,suffix:'/models'|'/chat/completions',payload?:unknown,externalSignal?:AbortSignal):Promise<unknown>{
  const base=normalizeProviderUrl(row.baseUrl);const url=new URL(base+suffix);const auth=row.encryptedApiKey?decryptAiKey(row.encryptedApiKey,row.id,base):undefined;
  const body=payload===undefined?undefined:JSON.stringify(payload);if(body&&Buffer.byteLength(body)>MAX_REQUEST_BYTES)throw new ProviderError('RESPONSE_LIMIT');
  const controller=new AbortController();let timedOut=false;const timer=setTimeout(()=>{timedOut=true;controller.abort();},row.timeoutMs);
  const abort=()=>controller.abort();externalSignal?.addEventListener('abort',abort,{once:true});if(externalSignal?.aborted)abort();
  try {
    if(controller.signal.aborted)throw new ProviderError('CANCELLED');
    const chosen=await resolveDestination(url,controller.signal);if(controller.signal.aborted)throw new ProviderError('CANCELLED');
    return await new Promise((resolve,reject)=>{
      const client=url.protocol==='https:'?https:http;
      const req=client.request({protocol:url.protocol,hostname:hostname(url),port:url.port||undefined,path:url.pathname,method:body?'POST':'GET',agent:false,
        family:chosen.family,lookup:(_host,_options,cb)=>cb(null,chosen.address,chosen.family),
        signal:controller.signal,headers:{accept:'application/json',...(body?{'content-type':'application/json','content-length':Buffer.byteLength(body)}:{}),...(auth?{authorization:`Bearer ${auth}`}:{})}},res=>{
        if(!res.statusCode||res.statusCode<200||res.statusCode>=300){
          const status=res.statusCode??502;const parts:Buffer[]=[];let size=0;
          if(status>=300&&status<400){reject(new ProviderError('HTTP_ERROR',status));res.destroy();return;}
          res.on('data',(b:Buffer)=>{size+=b.length;if(size>16384){reject(new ProviderError('HTTP_ERROR',status));res.destroy();}else parts.push(b);});
          res.on('end',()=>reject(safeProviderHttpError(status,Buffer.concat(parts))));
          res.on('error',()=>reject(new ProviderError('HTTP_ERROR',status)));res.on('aborted',()=>reject(new ProviderError('HTTP_ERROR',status)));return;
        }
        const chunks:Buffer[]=[];let total=0;
        res.on('data',(b:Buffer)=>{total+=b.length;if(total>MAX_RESPONSE_BYTES){reject(new ProviderError('RESPONSE_LIMIT'));res.destroy();}else chunks.push(b);});
        res.on('error',()=>reject(new ProviderError('UNREACHABLE')));res.on('aborted',()=>reject(new ProviderError('UNREACHABLE')));
        res.on('end',()=>{try{const raw=Buffer.concat(chunks).toString('utf8');const json=JSON.parse(raw);if(auth&&containsCredential(json,auth))throw new ProviderError('INVALID_RESPONSE');resolve(json);}catch{reject(new ProviderError('INVALID_RESPONSE'));}});
      });
      req.on('error',()=>reject(new ProviderError('UNREACHABLE')));req.end(body);
    });
  }catch(error){if(timedOut)throw new ProviderError('TIMEOUT');if(externalSignal?.aborted)throw new ProviderError('CANCELLED');if(error instanceof ProviderError)throw error;throw new ProviderError('UNREACHABLE');}
  finally{clearTimeout(timer);externalSignal?.removeEventListener('abort',abort);}
}
const modelsSchema=z.object({data:z.array(z.object({id:z.string().min(1).max(160).regex(/^[A-Za-z0-9._:/@+\-]+$/)})).max(1000)});
export async function listProviderModels(row:AiProvider){const parsed=modelsSchema.safeParse(await callProvider(row,'/models'));if(!parsed.success)throw new ProviderError('INVALID_RESPONSE');return [...new Set(parsed.data.data.map(x=>x.id))].slice(0,200);}
const completionSchema=z.object({choices:z.array(z.object({message:z.object({content:z.string().max(MAX_RESPONSE_BYTES).nullable().optional(),refusal:z.string().nullable().optional()}),finish_reason:z.string().nullable().optional()})).min(1).max(10)});
const probeSchema=z.object({choices:z.array(z.object({message:z.object({content:z.string().max(MAX_RESPONSE_BYTES).nullable().optional()}),finish_reason:z.string().nullable().optional()})).min(1).max(10)});
const isOfficialOpenAi=(row:AiProvider)=>normalizeProviderUrl(row.baseUrl)==='https://api.openai.com/v1';
export function completionPayload(row:AiProvider,messages:{role:'system'|'user';content:string}[],maxTokens:number,responseSchema?:Record<string,unknown>){
  const limit=Math.min(maxTokens,row.maxTokens);
  // The official OpenAI Chat Completions API uses max_completion_tokens for
  // newer reasoning models; compatible local servers still use max_tokens.
  const tokenLimit=isOfficialOpenAi(row)?{max_completion_tokens:limit}:{max_tokens:limit};
  // Enable the documented structured-output format for Luna; do not assume custom
  // or other configured models support it. Never send tools or change providers.
  const format=responseSchema&&isOfficialOpenAi(row)&&row.model==='gpt-6-luna'?{response_format:{type:'json_schema',json_schema:{name:'security_analysis',strict:true,schema:responseSchema}}}:{};
  return {model:row.model,messages,...tokenLimit,stream:false,...format};
}
export async function testProviderConnection(row:AiProvider){
  // A bounded successful completion response proves access even if a reasoning
  // model exhausted the tiny probe's token limit. No raw reply is exposed.
  const messages=[{role:'user' as const,content:'Reply with OK. This is a connection test; no project data is included.'}];
  const parsed=probeSchema.safeParse(await callProvider(row,'/chat/completions',completionPayload(row,messages,isOfficialOpenAi(row)?128:16)));
  if(!parsed.success)throw new ProviderError('INVALID_RESPONSE');
}
export type ProviderTokenUsage={promptTokens:number;completionTokens:number;totalTokens:number};
/** Provider-reported numeric telemetry only. Invalid or missing usage must not
 * change successful completion semantics or manufacture an estimate. */
export function providerTokenUsage(response:unknown):ProviderTokenUsage|undefined{
  if(!response||typeof response!=='object'||!('usage' in response))return;
  const usage=(response as {usage?:unknown}).usage;if(!usage||typeof usage!=='object')return;
  const value=usage as Record<string,unknown>,p=value.prompt_tokens,c=value.completion_tokens,t=value.total_tokens;
  const bounded=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&x<=10000000;
  if(!bounded(p)||!bounded(c)||!bounded(t)||p+c!==t)return;
  return {promptTokens:p,completionTokens:c,totalTokens:t};
}
export async function completeWithProvider(row:AiProvider,messages:{role:'system'|'user';content:string}[],signal?:AbortSignal,maxTokens=row.maxTokens,responseSchema?:Record<string,unknown>,onUsage?:(usage:ProviderTokenUsage)=>void){
  const response=await callProvider(row,'/chat/completions',completionPayload(row,messages,maxTokens,responseSchema),signal);
  const parsed=completionSchema.safeParse(response);
  const usage=providerTokenUsage(response);if(usage&&onUsage)onUsage(usage);
  if(!parsed.success)throw new ProviderError('INVALID_RESPONSE');
  const choice=parsed.data.choices[0];
  if(choice.finish_reason==='length')throw new ProviderError('RESPONSE_TRUNCATED');
  if(choice.message.refusal||choice.finish_reason==='content_filter')throw new ProviderError('RESPONSE_REFUSED');
  if(!choice.message.content?.trim())throw new ProviderError('RESPONSE_EMPTY');
  return choice.message.content;
}
