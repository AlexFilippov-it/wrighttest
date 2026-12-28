import {createHash} from 'node:crypto';
import type {BrowserContext,Request,Response} from 'playwright';
import {z} from 'zod';
import {Prisma} from '@prisma/client';
import prisma from '../prisma';
import {exactOrigin} from './security-scope';
import {normalizeObservedEndpoint} from './security-endpoints';
import {discoveryReadOnlyRequest} from './smart-discovery-policy';
import {isCurrentScope,lockedSecurityScope} from './security-observations';

const limit=100;
const maxBytes=64*1024;
const ttl=14*24*60*60*1000;
const media=z.enum(['application/json','application/problem+json','application/x-www-form-urlencoded','application/xml','text/plain','text/html','application/octet-stream']);
const methodSchema=z.enum(['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS']);
// Exact, deliberately small public request field vocabulary. Arbitrary names
// may themselves be private identifiers or instructions, so never persist them.
const safeQueryNames=['q','search','query','page','limit','offset','sort','category','id','product_id','status','filter','lang','locale','access_token','token','api_key','apikey','session_id','session'] as const;
const secretQueryNames=new Set<string>(['access_token','token','api_key','apikey','session_id','session']);
const queryNameSchema=z.strictObject({key:z.enum(safeQueryNames),secret:z.boolean()}).refine(value=>value.secret===secretQueryNames.has(value.key));
const queryLimit=16;

const observationSchema=z.strictObject({
 id:z.string().regex(/^obs-[1-9][0-9]{0,2}$/),endpointId:z.string().regex(/^[a-f0-9]{32}$/),
 method:methodSchema,origin:z.string().max(512),path:z.string().max(1000),
 resourceType:z.enum(['xhr','fetch']),originKind:z.enum(['PRIMARY','SECONDARY','DEPENDENCY']),
 stepIndex:z.number().int().min(0).max(10000),status:z.number().int().min(100).max(599).nullable(),
 contentType:media.nullable(),requestContentType:media.nullable(),observedAt:z.iso.datetime(),durationMs:z.number().int().min(0).max(600000),
 hasQuery:z.boolean(),queryNames:z.array(queryNameSchema).max(queryLimit),queryUnsupported:z.boolean(),bodyRequired:z.boolean(),
});
export type BrowserApiObservation=z.infer<typeof observationSchema>;
export type BrowserObservationState='AVAILABLE'|'PARTIAL'|'UNAVAILABLE';
type Candidate=Omit<BrowserApiObservation,'status'|'contentType'|'requestContentType'|'durationMs'> & {started:number};
const exactSafePath=(origin:string,method:string,path:string)=>normalizeObservedEndpoint({origin,method,path},[]).path;
const safeEndpointId=(origin:string,method:string,path:string)=>createHash('sha256').update(method+' '+origin+' '+path).digest('hex').slice(0,32);
const mediaType=(value:string|null):BrowserApiObservation['contentType']=>{
 const result=media.safeParse(value?.split(';',1)[0].trim().toLowerCase());return result.success?result.data:null;
};
function safeOrigin(raw:string):string|null {
 try {if(raw.includes('{{')||raw.includes('}}'))return null;return exactOrigin(raw);} catch{return null;}
}
export function browserObservationOrigins(urls:readonly string[],dependencies:readonly string[]=[],secondaryUrls:readonly string[]=[]){
 const primary=new Set(urls.flatMap(url=>{const origin=safeOrigin(url);return origin?[origin]:[]}).slice(0,32));
 const dependency=new Set(dependencies.flatMap(url=>{const origin=safeOrigin(url);return origin&&!primary.has(origin)?[origin]:[]}).slice(0,32));
 const secondary=new Set(secondaryUrls.flatMap(url=>{const origin=safeOrigin(url);return origin&&!primary.has(origin)&&!dependency.has(origin)?[origin]:[]}).slice(0,32));
 return {primary,dependency,secondary};
}
export function projectBrowserRequest(input:{url:string;method:string;resourceType:string;stepIndex:number;now:number;ordinal:number},origins:ReturnType<typeof browserObservationOrigins>):Candidate|null {
 const method=methodSchema.safeParse(input.method);
 if(!method.success||!['xhr','fetch'].includes(input.resourceType)||input.ordinal<1||input.ordinal>limit)return null;
 try{
  const origin=exactOrigin(input.url),originKind=origins.primary.has(origin)?'PRIMARY':origins.dependency.has(origin)?'DEPENDENCY':origins.secondary.has(origin)?'SECONDARY':null;
  if(!originKind)return null;
  const url=new URL(input.url);
  // Exclude known telemetry and static resource names before path projection.
  // Never retain raw path, query, header or body strings.
  if(/(?:^|\/)(?:analytics|telemetry|metrics|beacon|collect|tracking|pixel)(?:\/|$)/i.test(url.pathname)||/\.(?:png|jpe?g|gif|webp|svg|ico|css|js|mjs|woff2?|ttf|map|mp4)(?:$)/i.test(url.pathname))return null;
  const path=exactSafePath(origin,method.data,url.pathname);
  const queryNames:Array<z.infer<typeof queryNameSchema>>=[];
  let queryUnsupported=url.search.length>0&&method.data==='GET'&&!discoveryReadOnlyRequest(input.url,'GET',input.resourceType),queryCount=0;
  // Do not iterate or retain values. Preserve ordering/repeated known names.
  for(const key of url.searchParams.keys()){
   if(++queryCount>queryLimit){queryUnsupported=true;break;}
   const name=queryNameSchema.safeParse({key,secret:secretQueryNames.has(key)});
   if(!name.success){queryUnsupported=true;continue;}
   queryNames.push(name.data);
  }
  const endpointId=safeEndpointId(origin,method.data,path);
  return {id:'obs-'+input.ordinal,endpointId,method:method.data,origin,path,resourceType:input.resourceType as 'xhr'|'fetch',originKind,
   stepIndex:Math.max(0,Math.min(10000,input.stepIndex)),observedAt:new Date(input.now).toISOString(),
   hasQuery:url.search.length>0,queryNames,queryUnsupported,bodyRequired:!['GET','HEAD','OPTIONS'].includes(method.data),started:input.now};
 }catch{return null;}
}
export function createBrowserObservationCollector(context:BrowserContext,origins:ReturnType<typeof browserObservationOrigins>,step:()=>number,protectedRuntime=false){
 const pending=new Map<Request,Candidate>();
 const entries:BrowserApiObservation[]=[];
 let accepted=0,partial=protectedRuntime,closed=false;
 const details=new Set<Promise<void>>();
 const onRequest=(request:Request)=>{
  if(closed||!['xhr','fetch'].includes(request.resourceType()))return;
  if(accepted>=limit){partial=true;return;}
  const item=projectBrowserRequest({url:request.url(),method:request.method(),resourceType:request.resourceType(),stepIndex:step(),now:Date.now(),ordinal:accepted+1},origins);
  if(!item){partial=true;return;}
  accepted++;pending.set(request,item);
 };
 const finishEntry=(request:Request,status:number|null,type:BrowserApiObservation['contentType'],requestType:BrowserApiObservation['requestContentType']=null)=>{
  const item=pending.get(request);if(!item)return;
  pending.delete(request);
  const {started,...safe}=item;
  const parsed=observationSchema.safeParse({...safe,status,contentType:type,requestContentType:requestType,durationMs:Math.min(600000,Math.max(0,Date.now()-started))});
  if(!parsed.success){partial=true;return;}
  if(Buffer.byteLength(JSON.stringify([...entries,parsed.data]))>maxBytes){partial=true;return;}
  entries.push(parsed.data);
 };
 const onResponse=(response:Response)=>{
  if(closed||!pending.has(response.request()))return;
  const request=response.request();
  // One existing response metadata field only; never request all headers or body.
  const task=(async()=>{
   let timer:ReturnType<typeof setTimeout>|undefined;
   try{
    const values=await Promise.race([Promise.all([response.headerValue('content-type').catch(()=>null),request.headerValue('content-type').catch(()=>null)]),new Promise<[null,null]>(r=>{timer=setTimeout(()=>{partial=true;r([null,null])},150)})]);
    finishEntry(request,response.status(),mediaType(values[0]),mediaType(values[1]));
   }catch{partial=true;finishEntry(request,null,null);}
   finally{if(timer)clearTimeout(timer);}
  })();
  details.add(task);void task.finally(()=>details.delete(task));
 };
 const onFailed=(request:Request)=>{if(pending.has(request)){partial=true;finishEntry(request,null,null);}};
 const onServiceWorker=()=>{partial=true;};
 const onPage=(page:import('playwright').Page)=>{page.on('websocket',onServiceWorker);};
 context.on('request',onRequest);context.on('response',onResponse);context.on('requestfailed',onFailed);context.on('serviceworker',onServiceWorker);context.on('page',onPage);
 return {async finish(failed:boolean){
   closed=true;context.off('request',onRequest);context.off('response',onResponse);context.off('requestfailed',onFailed);context.off('serviceworker',onServiceWorker);context.off('page',onPage);
   for(const page of context.pages())page.off('websocket',onServiceWorker);
   await Promise.all([...details]);
   if(pending.size)partial=true;
   for(const request of pending.keys())finishEntry(request,null,null);
   return {entries:entries.sort((a,b)=>Number(a.id.slice(4))-Number(b.id.slice(4))),state:(partial||failed?'PARTIAL':'AVAILABLE') as 'PARTIAL'|'AVAILABLE'};
 }};
}
export async function persistBrowserObservations(runId:string,collection:{entries:BrowserApiObservation[];state:'AVAILABLE'|'PARTIAL'}){
 if(!collection.entries.length&&collection.state==='AVAILABLE')return;
 const entries=z.array(observationSchema).max(limit).parse(collection.entries);
 if(Buffer.byteLength(JSON.stringify(entries))>maxBytes)return;
 const capturedAt=new Date();
 await prisma.$transaction(async tx=>{
  const run=await tx.testRun.findUnique({where:{id:runId},select:{status:true,runMode:true}});
  if(run?.status!=='RUNNING'||run.runMode!=='NORMAL')return;
  await tx.browserRunObservation.create({data:{runId,capturedAt,expiresAt:new Date(capturedAt.getTime()+ttl),state:collection.state,entries:entries as Prisma.InputJsonValue}});
 },{maxWait:500,timeout:1200}).catch(()=>undefined); // immutable once per Run; absent is UNAVAILABLE.
}
export async function expireBrowserObservations(){await prisma.browserRunObservation.deleteMany({where:{expiresAt:{lte:new Date()}}});}
export async function readBrowserObservations(runId:string,db:Pick<Prisma.TransactionClient,'browserRunObservation'>=prisma){
 const row=await db.browserRunObservation.findUnique({where:{runId}});
 if(!row||row.expiresAt<=new Date())return {state:'UNAVAILABLE' as const,observations:[],expiresAt:null};
 const parsed=z.array(observationSchema).max(limit).safeParse(row.entries);
 if(!parsed.success||!['AVAILABLE','PARTIAL'].includes(row.state))return {state:'UNAVAILABLE' as const,observations:[],expiresAt:null};
 // Re-validate normalized endpoint identity on read; corrupt or legacy data is never exposed.
 if(new Set(parsed.data.map(x=>x.id)).size!==parsed.data.length||parsed.data.some(x=>{try{return exactOrigin(x.origin,true)!==x.origin||exactSafePath(x.origin,x.method,x.path)!==x.path||safeEndpointId(x.origin,x.method,x.path)!==x.endpointId||x.bodyRequired===['GET','HEAD','OPTIONS'].includes(x.method)||!x.hasQuery&&(x.queryNames.length>0||x.queryUnsupported)||x.hasQuery&&!x.queryNames.length&&!x.queryUnsupported;}catch{return true;}}))return {state:'UNAVAILABLE' as const,observations:[],expiresAt:null};
 return {state:row.state as 'AVAILABLE'|'PARTIAL',observations:parsed.data,expiresAt:row.expiresAt.toISOString()};
}

// Shared preview/apply source guard. Called inside the caller's transaction;
// it cannot contact the target or bypass project/environment binding.
export async function assertApiImportObservationCurrent(tx:Prisma.TransactionClient,projectId:string,environmentId:string,sourceRunId:string,sourceObservationId:string){
 const run=await tx.testRun.findUnique({where:{id:sourceRunId},select:{status:true,runMode:true,environmentId:true,test:{select:{projectId:true}}}});
 if(!run||run.test.projectId!==projectId||run.environmentId!==environmentId||run.runMode!=='NORMAL'||!['PASSED','FAILED'].includes(run.status))throw Object.assign(new Error('Observation source unavailable'),{statusCode:409});
 const projection=await readBrowserObservations(sourceRunId,tx);
 const item=projection.observations.find(row=>row.id===sourceObservationId);
 if(!item)throw Object.assign(new Error('Observation source unavailable or expired'),{statusCode:409});
 if(item.originKind==='SECONDARY'){
  const scope=await lockedSecurityScope(tx,{projectId,environmentId});
  if(!scope||!isCurrentScope(scope)||!scope.origins.includes(item.origin))throw Object.assign(new Error('Observation scope denied'),{statusCode:403});
 }
 return item;
}
