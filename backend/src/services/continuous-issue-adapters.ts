import {z} from 'zod';
import {IntegrationError,assertIntegrationTarget,integrationWire,retryAfter,JiraConfig,LinearConfig,type IntegrationWire,type WireRequest,type WireReply,type IssueProvider} from './continuous-integrations';

export type IssueFields={title:string;description:string};
export type IssueResult={status:'CREATED'|'LINKED'|'FAILED'|'RATE_LIMITED'|'UNKNOWN';code:string;externalId?:string;externalKey?:string;externalUrl?:string;retryAfterAt?:Date};
export function safeIssueText(value:unknown,max:number):value is string{
 return typeof value==='string'&&value.trim().length>0&&value.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f<>@]/.test(value)&&!/https?:\/\/|(?:password|passwd|secret|api[-_]?key|token|cookie|authorization)\s*[:=]\s*\S+|\b(?:sk-|wt[msc]_)[A-Za-z0-9_-]+|\b[A-Fa-f0-9]{40,}\b/i.test(value);
}
export function adf(description:string){return {type:'doc',version:1,content:description.split(/\r?\n/).map(line=>({type:'paragraph',content:line?[{type:'text',text:line}]:[]}))};}
const fail=(code='ISSUE_PROVIDER_REJECTED'):IssueResult=>({status:'FAILED',code});
const unknown:IssueResult={status:'UNKNOWN',code:'ISSUE_DELIVERY_UNKNOWN'};
function classify(reply:WireReply,write:boolean):IssueResult|null{
 if(reply.status===429)return {status:'RATE_LIMITED',code:'RATE_LIMITED',retryAfterAt:new Date(Date.now()+retryAfter(reply))};
 if(reply.status===401||reply.status===403)return fail('ISSUE_PROVIDER_AUTH_DENIED');
 if(reply.status>=400&&reply.status<500)return fail();
 if(reply.status>=300&&reply.status<400)return fail('INTEGRATION_REDIRECT_DENIED');
 if(reply.status<200||reply.status>=300)return write?unknown:fail('ISSUE_METADATA_UNAVAILABLE');
 return null;
}
function json(reply:WireReply){try{return JSON.parse(reply.body);}catch{return null;}}
const id=z.string().regex(/^\d{1,32}$/),key=z.string().regex(/^[A-Z][A-Z0-9_]{1,20}-[1-9]\d{0,15}$/);
const linearKey=z.string().regex(/^[A-Z][A-Z0-9_-]{0,40}-[1-9]\d{0,15}$/);
function jiraHeaders(c:z.infer<typeof JiraConfig>){return {'content-type':'application/json','accept':'application/json',authorization:'Basic '+Buffer.from(c.email+':'+c.apiToken).toString('base64')};}
function linearHeaders(c:z.infer<typeof LinearConfig>){return {'content-type':'application/json','accept':'application/json',authorization:c.apiKey};}
export function providerIssuePayload(provider:IssueProvider,config:unknown,fields:IssueFields){
 if(!safeIssueText(fields.title,180)||!safeIssueText(fields.description,4000))throw new IntegrationError('ISSUE_PAYLOAD_UNSAFE');
 if(provider==='jira'){
  const c=JiraConfig.parse(config);
  for(const value of Object.values(c.requiredFields??{}))if(typeof value==='string'&&!safeIssueText(value,500)||value&&typeof value==='object'&&!Array.isArray(value)&&'value'in value&&!safeIssueText(value.value,100))throw new IntegrationError('ISSUE_PAYLOAD_UNSAFE');
  return {fields:{project:{key:c.projectKey},issuetype:{id:c.issueTypeId},summary:fields.title,description:adf(fields.description),...c.requiredFields}};
 }
 const c=LinearConfig.parse(config);return {query:'mutation WrightTestIssueCreate($input:IssueCreateInput!){issueCreate(input:$input){success issue{id identifier url team{id} project{id}}}}',variables:{input:{title:fields.title,description:fields.description,teamId:c.teamId,...(c.projectId?{projectId:c.projectId}:{})}}};
}
async function jiraMetadata(c:z.infer<typeof JiraConfig>,fields:Record<string,unknown>,wire:IntegrationWire):Promise<IssueResult|null>{
 const map=new Map<string,any>();let startAt=0,total=1;
 for(let page=0;page<5&&startAt<total;page++){
  let reply:WireReply;try{reply=await wire({url:c.siteUrl+'/rest/api/3/issue/createmeta/'+c.projectKey+'/issuetypes/'+c.issueTypeId+'?startAt='+startAt+'&maxResults=50',method:'GET',headers:jiraHeaders(c)});}catch{return fail('ISSUE_METADATA_UNAVAILABLE');}
  const bad=classify(reply,false);if(bad)return bad;const value=json(reply);
  if(!value||!Array.isArray(value.fields)||value.fields.length>50||!Number.isInteger(value.total)||value.total<0||value.total>250||value.startAt!==startAt)return fail('ISSUE_METADATA_INVALID');
  total=value.total;for(const f of value.fields){if(!f||typeof f.fieldId!=='string'||typeof f.required!=='boolean'||map.has(f.fieldId))return fail('ISSUE_METADATA_INVALID');map.set(f.fieldId,f);}
  if(!value.fields.length&&startAt<total)return fail('ISSUE_METADATA_INVALID');startAt+=value.fields.length;
 }
 if(startAt!==total)return fail('ISSUE_METADATA_INVALID');
 for(const [field,f] of map)if(f.required&&!f.hasDefaultValue&&!Object.prototype.hasOwnProperty.call(fields,field))return fail('ISSUE_REQUIRED_FIELD_MISSING');
 for(const [field,value] of Object.entries(fields)){
  const meta=map.get(field);if(!meta&&['project','issuetype'].includes(field))continue;if(!meta||!Array.isArray(meta.operations)||!meta.operations.includes('set'))return fail('ISSUE_FIELD_NOT_ALLOWED');
  // Explicit allowed values where returned by Jira. For the project and issue
  // type keys, the metadata endpoint already identifies the exact destination.
  if(!['project','issuetype'].includes(field)&&Array.isArray(meta.allowedValues)&&meta.allowedValues.length){
   const same=(actual:any,candidate:any)=>actual===candidate||actual&&candidate&&typeof actual==='object'&&typeof candidate==='object'&&(['id','value'].some(k=>typeof actual[k]==='string'&&actual[k]===candidate[k]));
   if(!(Array.isArray(value)?value.every(item=>meta.allowedValues.some((a:any)=>same(item,a))):meta.allowedValues.some((a:any)=>same(value,a))))return fail('ISSUE_FIELD_VALUE_INVALID');
  }
 }
 return null;
}
function linearResult(reply:WireReply,c:z.infer<typeof LinearConfig>,lookup=false):IssueResult{
 const data=json(reply);
 // A non-null mutation result, even if success is false or the issue fields
 // are missing, is partial execution evidence. Never classify that as safe
 // to retry on a GraphQL error or a contradictory HTTP status.
 const partialMutation=!lookup&&data?.data?.issueCreate!=null;
 if(partialMutation&&(reply.status!==200||Array.isArray(data.errors)&&data.errors.length))return unknown;
 const bad=classify(reply,!lookup);if(bad)return bad;
 if(reply.status!==200||!data)return lookup?fail('ISSUE_LOOKUP_INVALID'):unknown;
 if(Array.isArray(data.errors)&&data.errors.length){
  if(data.errors.every((e:any)=>e?.extensions?.code==='RATELIMITED')&&(lookup||!partialMutation))return {status:'RATE_LIMITED',code:'RATE_LIMITED',retryAfterAt:new Date(Date.now()+retryAfter(reply))};
  // Partial GraphQL data + errors can conceal a successful mutation.
  return lookup?fail('ISSUE_LOOKUP_REJECTED'):unknown;
 }
 const result=lookup?data.data?.issue:data.data?.issueCreate?.issue;
 if(!result||!lookup&&data.data?.issueCreate?.success!==true||!z.uuid().safeParse(result.id).success||!linearKey.safeParse(result.identifier).success||result.team?.id!==c.teamId||(c.projectId!==undefined&&result.project?.id!==c.projectId))return lookup?fail('ISSUE_LOOKUP_DESTINATION_DENIED'):unknown;
 let url:URL;try{url=new URL(result.url);if(url.origin!=='https://linear.app'||url.username||url.password||url.search||url.hash||!/^\/[A-Za-z0-9_-]+\/issue\/[A-Z0-9_-]+(?:\/[A-Za-z0-9_-]+)?$/.test(url.pathname)||url.pathname.split('/')[3]!==result.identifier)throw Error();}catch{return lookup?fail('ISSUE_LOOKUP_INVALID'):unknown;}
 return {status:lookup?'LINKED':'CREATED',code:lookup?'ISSUE_LINKED':'ISSUE_CREATED',externalId:result.id,externalKey:result.identifier,externalUrl:url.href};
}
export async function createExternalIssue(provider:IssueProvider,config:unknown,fields:IssueFields,wire:IntegrationWire=integrationWire,beforeWrite:()=>Promise<void>=async()=>{}):Promise<IssueResult>{
 try{
  const c=assertIntegrationTarget(provider,config);
  const payload=providerIssuePayload(provider,c,fields);
  if(provider==='jira'){
   const jira=JiraConfig.parse(c),fields=(payload as {fields:Record<string,unknown>}).fields;
   const invalid=await jiraMetadata(jira,fields,wire);if(invalid)return invalid;
   await beforeWrite();
   const reply=await wire({url:jira.siteUrl+'/rest/api/3/issue',method:'POST',headers:jiraHeaders(jira),body:JSON.stringify(payload)});
   const bad=classify(reply,true);if(bad)return bad;const result=json(reply);
   if(reply.status!==201||!id.safeParse(result?.id).success||!key.safeParse(result?.key).success||!result.key.startsWith(jira.projectKey+'-'))return unknown;
   return {status:'CREATED',code:'ISSUE_CREATED',externalId:result.id,externalKey:result.key,externalUrl:jira.siteUrl+'/browse/'+result.key};
  }
  const linear=LinearConfig.parse(c);await beforeWrite();
  const reply=await wire({url:'https://api.linear.app/graphql',method:'POST',headers:linearHeaders(linear),body:JSON.stringify(payload)});
  return linearResult(reply,linear);
 }catch(e){return e instanceof IntegrationError&&e.code!=='DELIVERY_UNKNOWN'?fail(e.code):unknown;}
}
export async function lookupExternalIssue(provider:IssueProvider,config:unknown,externalId:string,wire:IntegrationWire=integrationWire):Promise<IssueResult>{
 try{
  const c=assertIntegrationTarget(provider,config);
  if(provider==='jira'){
   const jira=JiraConfig.parse(c);if(externalId.startsWith('https://')){try{const u=new URL(externalId);const match=/^\/browse\/([A-Z][A-Z0-9_]{1,20}-[1-9]\d{0,15})$/.exec(u.pathname);if(u.origin!==jira.siteUrl||u.username||u.password||u.search||u.hash||!match)throw Error();externalId=match[1];}catch{return fail('ISSUE_ID_INVALID');}}if(!id.safeParse(externalId).success&&!key.safeParse(externalId).success)return fail('ISSUE_ID_INVALID');
   const reply=await wire({url:jira.siteUrl+'/rest/api/3/issue/'+externalId+'?fields=project',method:'GET',headers:jiraHeaders(jira)});const bad=classify(reply,false);if(bad)return bad;const row=json(reply);
   if(reply.status!==200||!id.safeParse(row?.id).success||!key.safeParse(row?.key).success||row.fields?.project?.key!==jira.projectKey||!row.key.startsWith(jira.projectKey+'-'))return fail('ISSUE_LOOKUP_DESTINATION_DENIED');
   return {status:'LINKED',code:'ISSUE_LINKED',externalId:row.id,externalKey:row.key,externalUrl:jira.siteUrl+'/browse/'+row.key};
  }
  const linear=LinearConfig.parse(c);if(externalId.startsWith('https://')){try{const u=new URL(externalId);const match=/^\/[A-Za-z0-9_-]+\/issue\/([A-Z0-9_-]+)(?:\/[A-Za-z0-9_-]+)?$/.exec(u.pathname);if(u.origin!=='https://linear.app'||u.username||u.password||u.search||u.hash||!match)throw Error();externalId=match[1];}catch{return fail('ISSUE_ID_INVALID');}}if(!z.uuid().safeParse(externalId).success&&!linearKey.safeParse(externalId).success)return fail('ISSUE_ID_INVALID');
  const req:WireRequest={url:'https://api.linear.app/graphql',method:'POST',headers:linearHeaders(linear),body:JSON.stringify({query:'query WrightTestIssueLookup($id:String!){issue(id:$id){id identifier url team{id} project{id}}}',variables:{id:externalId}})};
  return linearResult(await wire(req),linear,true);
 }catch(e){return fail(e instanceof IntegrationError?e.code:'ISSUE_LOOKUP_UNAVAILABLE');}
}
