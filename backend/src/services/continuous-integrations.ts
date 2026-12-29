import {createCipheriv,createDecipheriv,randomBytes,hkdfSync,createHmac,createHash} from 'node:crypto';
import {request as httpsRequest} from 'node:https';
import {z} from 'zod';
import {resolveExecutionHttpAddress,createPinnedAddressLookup} from './http-request';

export const safeId=z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const token=z.string().min(12).max(2048).regex(/^[\x21-\x7e]+$/);
const plainName=z.string().trim().min(1).max(100).regex(/^[\p{L}\p{N} ._-]+$/u);
export const integrationName=plainName;
const simpleMail=z.string().max(254).regex(/^[A-Za-z0-9_+%-]+(?:\.[A-Za-z0-9_+%-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/);
const hostname=z.string().max(253).regex(/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/);
export const TelegramConfig=z.strictObject({botToken:z.string().regex(/^\d{5,20}:[A-Za-z0-9_-]{20,128}$/),chatId:z.string().regex(/^(?:-?\d{1,20}|@[A-Za-z0-9_]{5,64})$/)});
export const SlackConfig=z.strictObject({webhookUrl:z.string().max(300).regex(/^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/)});
export const WebhookConfig=z.strictObject({url:z.string().max(512).url().refine(v=>{try{const u=new URL(v);return u.protocol==='https:'&&u.href===v&&!u.username&&!u.password&&!u.search&&!u.hash;}catch{return false;}}),signingSecret:z.string().min(32).max(256)});
export const SmtpConfig=z.strictObject({host:hostname,port:z.number().int().min(1).max(65535),username:z.string().min(1).max(254).regex(/^[\x21-\x7e]+$/),password:z.string().min(1).max(1024),from:simpleMail,to:simpleMail});
const jsonField=z.union([z.string().max(500),z.number().finite(),z.boolean(),z.strictObject({id:z.string().regex(/^\d{1,32}$/)}),z.strictObject({value:z.string().max(100)}),z.array(z.strictObject({id:z.string().regex(/^\d{1,32}$/)})).max(8)]);
export const JiraConfig=z.strictObject({siteUrl:z.string().max(253).regex(/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?\.atlassian\.net$/),email:simpleMail,apiToken:token,projectKey:z.string().regex(/^[A-Z][A-Z0-9_]{1,20}$/),issueTypeId:z.string().regex(/^\d{1,32}$/),requiredFields:z.record(z.string().regex(/^customfield_\d{1,15}$|^priority$|^components$|^labels$/),jsonField).optional()});
export const LinearConfig=z.strictObject({apiKey:token,teamId:z.uuid(),projectId:z.uuid().optional()});
export type ChannelType='slack'|'telegram'|'webhook'|'smtp';
export type IssueProvider='jira'|'linear';
export type IntegrationType=ChannelType|IssueProvider;
const parsers={telegram:TelegramConfig,slack:SlackConfig,webhook:WebhookConfig,smtp:SmtpConfig,jira:JiraConfig,linear:LinearConfig};
export class IntegrationError extends Error{constructor(public code:string,public statusCode=400){super(code);}}
export function parseIntegrationConfig(type:IntegrationType,value:unknown){const result=parsers[type]?.safeParse(value);if(!result?.success)throw new IntegrationError('INTEGRATION_CONFIG_INVALID');return result.data;}
export function configMask(type:IntegrationType,value:unknown){const obj=value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};return Object.fromEntries(Object.keys(obj).map(k=>[k,'••••••••']));}
const secretAad=(projectId:string,id:string,type:string,revision:number)=>JSON.stringify(['wrighttest:continuous-integration:v1',projectId,id,type,revision]);
function key(){const s=process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY;if(!s||!/^[a-f0-9]{64}$/i.test(s))throw new IntegrationError('INTEGRATION_ENCRYPTION_REQUIRED',409);return Buffer.from(hkdfSync('sha256',Buffer.from(s,'hex'),Buffer.alloc(0),'wrighttest:continuous-integration:v1',32));}
export function sealIntegrationConfig(projectId:string,id:string,type:string,revision:number,value:unknown){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(),iv);cipher.setAAD(Buffer.from(secretAad(projectId,id,type,revision)));return 'v1.'+[iv,cipher.update(JSON.stringify(value),'utf8'),cipher.final(),cipher.getAuthTag()].map(v=>v.toString('base64url')).join('.');}
export function openIntegrationConfig(projectId:string,id:string,type:IntegrationType,revision:number,envelope:string){
 try{const [ver,iv,ct,tail,tag]=envelope.split('.');if(ver!=='v1'||!tag)throw Error();const d=createDecipheriv('aes-256-gcm',key(),Buffer.from(iv,'base64url'));d.setAAD(Buffer.from(secretAad(projectId,id,type,revision)));d.setAuthTag(Buffer.from(tag,'base64url'));const raw=Buffer.concat([d.update(Buffer.concat([Buffer.from(ct,'base64url'),Buffer.from(tail,'base64url')])),d.final()]);return parseIntegrationConfig(type,JSON.parse(raw.toString('utf8')));}
 catch{throw new IntegrationError('INTEGRATION_CREDENTIAL_UNAVAILABLE',409);}
}
function jsonEnv(name:string):unknown[]{try{const v=JSON.parse(process.env[name]??'[]');return Array.isArray(v)?v:[];}catch{return [];}}
export function assertIntegrationTarget(type:IntegrationType,config:unknown){
 const c=parseIntegrationConfig(type,config) as any;
 if(type==='webhook'&&!jsonEnv('WRIGHTTEST_INTEGRATION_WEBHOOK_URLS').includes(c.url))throw new IntegrationError('INTEGRATION_DESTINATION_DENIED',403);
 if(type==='smtp'&&!jsonEnv('WRIGHTTEST_INTEGRATION_SMTP_TARGETS').some((x:any)=>x&&x.host===c.host&&x.port===c.port&&x.recipient===c.to))throw new IntegrationError('INTEGRATION_DESTINATION_DENIED',403);
 return c;
}
export type WireRequest={url:string;method:'POST'|'GET';headers:Record<string,string>;body?:string};
export type WireReply={status:number;body:string;headers:Record<string,string|undefined>};
export type IntegrationWire=(request:WireRequest)=>Promise<WireReply>;
const MAX_BODY=64*1024;
async function pinnedIntegrationAddress(u:URL){
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{return await Promise.race([resolveExecutionHttpAddress(u),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new IntegrationError('INTEGRATION_DESTINATION_DENIED',403)),3000);})]);}
 finally{if(timer)clearTimeout(timer);}
}
export const integrationWire:IntegrationWire=async(r)=>{
 let u:URL,address;try{u=new URL(r.url);if(u.protocol!=='https:'||u.username||u.password||u.hash)throw Error();address=await pinnedIntegrationAddress(u);}catch{throw new IntegrationError('INTEGRATION_DESTINATION_DENIED',403);}
 if(Buffer.byteLength(r.body??'')>MAX_BODY)throw new IntegrationError('INTEGRATION_PAYLOAD_TOO_LARGE');
 return new Promise((resolve,reject)=>{
  const req=httpsRequest(u,{method:r.method,headers:{...r.headers,...(r.body===undefined?{}:{'content-length':String(Buffer.byteLength(r.body))})},lookup:createPinnedAddressLookup(address),agent:false,rejectUnauthorized:true},res=>{
   const chunks:Buffer[]=[];let size=0;
   res.on('data',chunk=>{const b=Buffer.from(chunk);size+=b.length;if(size>MAX_BODY){res.destroy();reject(new IntegrationError('DELIVERY_UNKNOWN',409));}else chunks.push(b);});
   res.on('error',()=>reject(new IntegrationError('DELIVERY_UNKNOWN',409)));
   res.on('end',()=>{const headers:Record<string,string|undefined>={};for(const [k,v] of Object.entries(res.headers))if(typeof v==='string'&&['retry-after','x-ratelimit-reset','x-ratelimit-endpoint-requests-reset','x-ratelimit-complexity-reset'].includes(k))headers[k]=v;resolve({status:res.statusCode??0,body:Buffer.concat(chunks).toString('utf8'),headers});});
  });
  const timer=setTimeout(()=>{req.destroy();reject(new IntegrationError('DELIVERY_UNKNOWN',409));},10000);timer.unref();req.on('close',()=>clearTimeout(timer));req.on('error',()=>reject(new IntegrationError('DELIVERY_UNKNOWN',409)));req.end(r.body);
 });
};
export function retryAfter(reply:WireReply,extra?:unknown){
 const raw=reply.headers['retry-after'];let ms=0;
 if(raw&&/^\d{1,8}$/.test(raw))ms=Number(raw)*1000;
 else if(raw){const date=Date.parse(raw);if(Number.isFinite(date))ms=Math.max(0,date-Date.now());}
 if(typeof extra==='number'&&Number.isFinite(extra)&&extra>=0)ms=Math.max(ms,extra*1000);
 // Linear's reset headers are milliseconds since UTC epoch.
 for(const k of ['x-ratelimit-endpoint-requests-reset','x-ratelimit-complexity-reset','x-ratelimit-reset']){const v=reply.headers[k];if(v&&/^\d{13}$/.test(v))ms=Math.max(ms,Number(v)-Date.now());}
 return Math.max(1000,Math.ceil(ms)||2000);
}
export type DeliveryOutcome={status:'DELIVERED'|'FAILED'|'UNKNOWN'|'RETRY';code:string;retryMs?:number};
const delivered:DeliveryOutcome={status:'DELIVERED',code:'DELIVERED'};
const failed=(code='PROVIDER_REJECTED'):DeliveryOutcome=>({status:'FAILED',code});
const unknown:DeliveryOutcome={status:'UNKNOWN',code:'DELIVERY_UNKNOWN'};
function bodyJson(reply:WireReply){try{return JSON.parse(reply.body);}catch{return null;}}
function baseOutcome(reply:WireReply,extra?:unknown):DeliveryOutcome|null{
 if(reply.status===429)return {status:'RETRY',code:'RATE_LIMITED',retryMs:retryAfter(reply,extra)};
 if(reply.status===401||reply.status===403)return failed('PROVIDER_AUTH_DENIED');
 if(reply.status>=400&&reply.status<500)return failed();
 if(reply.status>=300&&reply.status<400)return failed('INTEGRATION_REDIRECT_DENIED');
 if(reply.status<200||reply.status>=300)return unknown;
 return null;
}
export type SafeDeliveryPayload={eventId:string;kind:string;projectId:string;monitorId?:string;incidentId?:string;checkId?:string;runId?:string;occurredAt:string;occurrence?:number;verdict:string};
export function deliveryText(payload:SafeDeliveryPayload){return ['WrightTest '+payload.kind,'Project: '+payload.projectId,...(payload.monitorId?['Monitor: '+payload.monitorId]:[]),...(payload.checkId?['Check: '+payload.checkId]:[]),...(payload.incidentId?['Incident: '+payload.incidentId]:[]),...(payload.runId?['Run: '+payload.runId]:[]),'Outcome: '+payload.verdict,'Observed: '+payload.occurredAt,...(payload.occurrence!==undefined?['Occurrence: '+payload.occurrence]:[]),'Event: '+payload.eventId].join('\n');}
export function signedWebhook(payload:SafeDeliveryPayload,secret:string){const body=JSON.stringify(payload);const timestamp=payload.occurredAt;const signature=createHmac('sha256',secret).update(timestamp+'.'+body).digest('hex');return {body,headers:{'content-type':'application/json','x-wrighttest-event-id':payload.eventId,'x-wrighttest-timestamp':timestamp,'x-wrighttest-signature':'sha256='+signature}};}
async function smtpDeliver(c:z.infer<typeof SmtpConfig>,payload:SafeDeliveryPayload):Promise<DeliveryOutcome>{
 try{
  let address;try{address=await pinnedIntegrationAddress(new URL('https://'+c.host));}catch{return failed('INTEGRATION_DESTINATION_DENIED');}
  // IP-pinned SMTP with original DNS TLS identity, never URL, proxy, service,
  // user-controlled transport options, attachment or network file fetch.
  const nm=require('nodemailer') as {createTransport:(opts:any)=>{sendMail:(mail:any)=>Promise<any>;close:()=>void}};
  const transport=nm.createTransport({host:address.address,port:c.port,secure:true,requireTLS:true,tls:{servername:c.host,rejectUnauthorized:true,minVersion:'TLSv1.2'},auth:{user:c.username,pass:c.password},authMethod:'PLAIN',disableFileAccess:true,disableUrlAccess:true,maxRecipients:1,connectionTimeout:5000,greetingTimeout:5000,socketTimeout:10000,logger:false,debug:false});
  try{const info=await transport.sendMail({envelope:{from:c.from,to:[c.to]},from:c.from,to:c.to,subject:'WrightTest '+payload.kind,text:deliveryText(payload),messageId:'<'+createHash('sha256').update(payload.eventId).digest('hex')+'@wrighttest.invalid>',disableFileAccess:true,disableUrlAccess:true});return Array.isArray(info.accepted)&&info.accepted.length===1&&info.accepted[0]===c.to?delivered:unknown;}
  finally{transport.close();}
 }catch(e){if(e instanceof IntegrationError)return failed(e.code);const err=e as {responseCode?:number;command?:string};if(err.responseCode&&err.responseCode>=500&&err.responseCode<600)return failed('SMTP_REJECTED');if(err.responseCode&&err.responseCode>=400&&err.responseCode<500)return {status:'RETRY',code:'SMTP_TEMPORARY_REJECTED',retryMs:60000};return unknown;}
}
export async function deliverNotification(type:ChannelType,config:unknown,payload:SafeDeliveryPayload,wire:IntegrationWire=integrationWire):Promise<DeliveryOutcome>{
 try{
  const c=assertIntegrationTarget(type,config) as any;
  if(type==='smtp')return smtpDeliver(c,payload);
  let request:WireRequest;
  const text=deliveryText(payload);
  if(type==='slack')request={url:c.webhookUrl,method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text,unfurl_links:false,unfurl_media:false,mrkdwn:false})};
  else if(type==='telegram')request={url:'https://api.telegram.org/bot'+c.botToken+'/sendMessage',method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({chat_id:c.chatId,text,link_preview_options:{is_disabled:true}})};
  else {const signed=signedWebhook(payload,c.signingSecret);request={url:c.url,method:'POST',...signed};}
  const response=await wire(request),json=type==='telegram'?bodyJson(response):null;
  const base=baseOutcome(response,json?.parameters?.retry_after);if(base)return base;
  if(type==='slack')return response.status===200&&response.body.trim()==='ok'?delivered:unknown;
  if(type==='telegram'){if(json?.ok===true&&Number.isSafeInteger(json?.result?.message_id))return delivered;if(json?.ok===false){if(json.error_code===429)return {status:'RETRY',code:'RATE_LIMITED',retryMs:retryAfter(response,json?.parameters?.retry_after)};return failed('PROVIDER_REJECTED');}return unknown;}
  return delivered;
 }catch(e){return e instanceof IntegrationError&&e.code!=='DELIVERY_UNKNOWN'?failed(e.code):unknown;}
}
