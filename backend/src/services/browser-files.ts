import {createHash} from 'node:crypto';
import {lookup} from 'node:dns/promises';
import ipaddr from 'ipaddr.js';
import {operatorPrivateTargets,pinPrivateTarget} from './private-execution';
import {resolveExecutionHttpAddress} from './http-request';
import {z} from 'zod';
import {Prisma} from '@prisma/client';
import type {Step} from '../types/step';
import prisma from '../prisma';
import {requireProjectRole} from '../utils/project-access';
import {isCurrentScope,lockedSecurityScope} from './security-observations';

export const MAX_FIXTURE_BYTES=256*1024;
export const MAX_DOWNLOAD_BYTES=1024*1024;
const MAX_FIXTURES=32,MAX_PROJECT_BYTES=4*1024*1024,MAX_HISTORY=256,DAY=86400000;
export const fileFixtureMediaTypes=['text/plain','text/csv','application/json'] as const;
export type FileNamespace={projectId:string;environmentId:string};
export type FileStepResult={kind:'UPLOAD'|'DOWNLOAD';verdict:'PASS'|'FAIL'|'ERROR';code:string;assetId?:string;sizeBytes?:number;filenameMatched?:boolean;hashMatched?:boolean;mime:'NOT_VERIFIED'};
export class BrowserFileError extends Error {
 readonly wrighttestAssertion:boolean;
 constructor(public code:string,public statusCode=400,public file?:FileStepResult){super(code);this.wrighttestAssertion=file?.verdict==='FAIL';}
}
function deny(code='FILE_SCOPE_DENIED',status=403):never{throw new BrowserFileError(code,status);}
const id=z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export function safeFileName(value:unknown):value is string {
 return typeof value==='string'&&value.length<=100&&/^[A-Za-z0-9][A-Za-z0-9._ -]*[A-Za-z0-9]$|^[A-Za-z0-9]$/.test(value)&&
 !value.includes('..')&&!/[. ]$/.test(value)&&!(/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(value))&&
 !/(?:password|passwd|secret|credential|api[-_]?key|bearer[-_]?token)/i.test(value);
}
const nameSchema=z.string().refine(safeFileName,'Safe exact basename required');
export const browserUploadSchema=z.strictObject({assetId:id,mutationUrl:z.string().url().max(512).refine(v=>{try{const u=new URL(v);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&!u.hash&&!u.search&&u.href===v;}catch{return false;}}).optional()});
export const browserDownloadSchema=z.strictObject({filename:nameSchema,sha256:z.string().regex(/^[0-9a-f]{64}$/).optional(),minBytes:z.number().int().min(1).max(MAX_DOWNLOAD_BYTES).optional(),maxBytes:z.number().int().min(1).max(MAX_DOWNLOAD_BYTES).optional()}).refine(v=>(v.minBytes??1)<=(v.maxBytes??MAX_DOWNLOAD_BYTES),'Invalid file size range');
const fixtureInput=z.strictObject({name:nameSchema,mediaType:z.enum(fileFixtureMediaTypes),contentBase64:z.string().min(4).max(Math.ceil(MAX_FIXTURE_BYTES/3)*4),synthetic:z.literal(true),expiresInDays:z.number().int().min(1).max(30).default(7)});
export function parseFileFixture(input:unknown) {
 const result=fixtureInput.safeParse(input);if(!result.success)deny('FILE_FIXTURE_INVALID',400);
 const v=result.data; const content=Buffer.from(v.contentBase64,'base64');
 if(content.toString('base64')!==v.contentBase64||content.length<1||content.length>MAX_FIXTURE_BYTES)deny('FILE_FIXTURE_INVALID',400);
 const types={'text/plain':'.txt','text/csv':'.csv','application/json':'.json'};
 if(!v.name.toLowerCase().endsWith(types[v.mediaType]))deny('FILE_FIXTURE_TYPE_MISMATCH',400);
 try{const t=new TextDecoder('utf-8',{fatal:true}).decode(content);if(t.includes('\u0000'))throw Error();if(v.mediaType==='application/json')JSON.parse(t);}catch{deny('FILE_FIXTURE_INVALID',400);}
 return {name:v.name,mediaType:v.mediaType,sizeBytes:content.length,sha256:hash(content),content,expiresInDays:v.expiresInDays};
}
const hash=(v:Buffer|string|Uint8Array)=>createHash('sha256').update(v).digest('hex');
const metadataSelect={id:true,name:true,mediaType:true,sizeBytes:true,sha256:true,createdAt:true,expiresAt:true} as const;
function active(ns:FileNamespace,now=new Date()){return {...ns,expiresAt:{gt:now},revokedAt:null,content:{not:null}};}
async function scopeFor(tx:Prisma.TransactionClient,ns:FileNamespace,lock=false){
 const scope=lock?await lockedSecurityScope(tx,ns):await tx.securityConfiguration.findUnique({where:{projectId_environmentId:ns}});
 if(!scope||!isCurrentScope(scope))deny();
 return scope;
}
export async function listBrowserFileFixtures(ns:FileNamespace,tx:Pick<Prisma.TransactionClient,'browserFileFixture'>=prisma){
 return tx.browserFileFixture.findMany({where:active(ns),select:metadataSelect,orderBy:{createdAt:'desc'},take:MAX_FIXTURES});
}
export async function registerBrowserFileFixture(ns:FileNamespace,userId:string,input:unknown){
 const parsed=parseFileFixture(input);
 return prisma.$transaction(async tx=>{
  // Lock the parent to serialize project-wide quota and membership/environment changes.
  await tx.$queryRaw`SELECT "id" FROM "Project" WHERE "id" = ${ns.projectId} FOR UPDATE`;
  await requireProjectRole(ns.projectId,userId,['OWNER','EDITOR'],tx);await scopeFor(tx,ns,true);
  const now=new Date();
  const where={projectId:ns.projectId,expiresAt:{gt:now},revokedAt:null,content:{not:null}};
  const [existing,history]=await Promise.all([tx.browserFileFixture.aggregate({where,_sum:{sizeBytes:true},_count:true}),tx.browserFileFixture.count({where:{projectId:ns.projectId}})]);
  if(existing._count>=MAX_FIXTURES||(existing._sum.sizeBytes??0)+parsed.sizeBytes>MAX_PROJECT_BYTES||history>=MAX_HISTORY)deny('FILE_FIXTURE_QUOTA',409);
  const {expiresInDays,...asset}=parsed;
  return tx.browserFileFixture.create({data:{...ns,...asset,createdById:userId,expiresAt:new Date(now.getTime()+expiresInDays*DAY)},select:metadataSelect});
 });
}
export async function revokeBrowserFileFixture(ns:FileNamespace,userId:string,assetId:string){
 return prisma.$transaction(async tx=>{
  await requireProjectRole(ns.projectId,userId,['OWNER'],tx);
  const row=await tx.browserFileFixture.updateMany({where:{...ns,id:assetId,revokedAt:null},data:{content:null,revokedAt:new Date(),revokedById:userId}});
  if(row.count!==1)deny('FILE_FIXTURE_UNAVAILABLE',404);
 });
}
export async function expireBrowserFileFixtures(){
 const now=new Date();
 await prisma.browserFileFixture.updateMany({where:{expiresAt:{lte:now},content:{not:null}},data:{content:null}});
 await prisma.browserFileFixture.deleteMany({where:{OR:[{expiresAt:{lt:new Date(now.getTime()-90*DAY)}},{revokedAt:{lt:new Date(now.getTime()-90*DAY)}}],content:null}});
}
export type BrowserUploadApproval={version:1;scopeRevision:number;digest:string};
export type BrowserFileRunPolicy=FileNamespace&{scopeRevision:number;origins:string[];expiresAt:Date;deadlineAt:Date;upload?:{assetId:string;mutationUrl?:string;sha256:string};requestBudget:number;timeoutMs:number};
type RunInput={projectId:string;environmentId:string|null;steps:readonly Step[]};
export function hasBrowserFileSteps(steps:readonly Step[]){return steps.some(s=>s.action==='uploadFile'||s.action==='downloadAssert');}
function canonical(value:any):any{if(Array.isArray(value))return value.map(canonical);if(value!==null&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().filter(k=>value[k]!==undefined).map(k=>[k,canonical(value[k])]));return value;}
async function makePolicy(input:RunInput,transaction?:Prisma.TransactionClient):Promise<BrowserFileRunPolicy|null>{
 if(!hasBrowserFileSteps(input.steps))return null;
 if(!input.environmentId)deny('FILE_ENVIRONMENT_REQUIRED',409);
 const ns={projectId:input.projectId,environmentId:input.environmentId};
 const fileSteps=input.steps.filter(s=>s.action==='uploadFile'||s.action==='downloadAssert');
 if(input.steps.some(s=>['httpRequest','executeSql','assertDatabaseResult','captureValue'].includes(s.action)))deny('FILE_NON_BROWSER_STEP_UNSUPPORTED',409);
 if(input.steps.some(s=>[s.selector,...(s.selectorCandidates??[])].some(selector=>selector?.trim().startsWith('page.'))))deny('FILE_LOCATOR_UNSUPPORTED',409);
 // MVP one upload and one download per run; no hidden file operations in shared steps.
 if(fileSteps.filter(s=>s.action==='uploadFile').length>1||fileSteps.filter(s=>s.action==='downloadAssert').length>1)deny('FILE_ACTION_LIMIT',409);
 const read=async (tx:Prisma.TransactionClient)=>{
  const scope=await scopeFor(tx,ns,!!transaction);
  const blockedOrigins=await protectedFileOrigins(tx,ns);
  const allowedOrigins=scope.origins.filter(o=>!blockedOrigins.has(o));
  if(!allowedOrigins.length)deny('FILE_PROTECTED_UNSUPPORTED',409);
  const policy:BrowserFileRunPolicy={...ns,scopeRevision:scope.revision,origins:allowedOrigins,expiresAt:scope.expiresAt!,deadlineAt:new Date(Math.min(scope.expiresAt!.getTime(),Date.now()+scope.runTimeoutMs)),requestBudget:Math.min(scope.requestBudget,100),timeoutMs:Math.min(scope.requestTimeoutMs,15000)};
  for(const s of fileSteps){
   if(s.action==='uploadFile'){
    const parsed=browserUploadSchema.safeParse(s.upload);
    if(!parsed.success)deny('FILE_FIXTURE_INVALID',400);
    const u=parsed.data;
    if(u.mutationUrl&&!policy.origins.includes(new URL(u.mutationUrl).origin))deny();
    const row=await tx.browserFileFixture.findFirst({where:{...active(ns),id:u.assetId},select:{id:true,sha256:true}});
    if(!row)deny('FILE_FIXTURE_UNAVAILABLE',409);
    policy.upload={...u,sha256:row.sha256};
   } else if(!browserDownloadSchema.safeParse(s.download).success)deny('FILE_ASSERTION_INVALID',400);
  }
  return policy;
 };
 return transaction?read(transaction):prisma.$transaction(read);
}
function approvalFor(policy:BrowserFileRunPolicy,steps:readonly Step[]):BrowserUploadApproval{
 return {version:1,scopeRevision:policy.scopeRevision,digest:hash(JSON.stringify(canonical({projectId:policy.projectId,environmentId:policy.environmentId,scopeRevision:policy.scopeRevision,upload:policy.upload,steps})))};
}
export async function createBrowserUploadApproval(input:RunInput,tx?:Prisma.TransactionClient):Promise<BrowserUploadApproval>{
 const policy=await makePolicy(input,tx);if(!policy?.upload)deny('FILE_UPLOAD_NOT_PRESENT',400);return approvalFor(policy,input.steps);
}
export async function assertBrowserFileRunPolicy(input:RunInput&{protectedRuntime:boolean;approval?:unknown}):Promise<BrowserFileRunPolicy|null>{
 if(!hasBrowserFileSteps(input.steps))return null;
 if(input.protectedRuntime)deny('FILE_PROTECTED_UNSUPPORTED',409);
 const policy=await makePolicy(input);if(!policy)deny();
 if(policy.upload){
  const approved=input.approval as Partial<BrowserUploadApproval>|null;
  const expected=approvalFor(policy,input.steps);
  if(!approved||approved.version!==1||approved.scopeRevision!==expected.scopeRevision||approved.digest!==expected.digest)deny('FILE_UPLOAD_APPROVAL_REQUIRED',409);
 }
 return policy;
}
async function protectedFileOrigins(db:Pick<Prisma.TransactionClient,'privateExecutionConfiguration'|'browserIsolationConfiguration'>,ns:FileNamespace){
 const where={projectId_environmentId:ns};
 const [privateConfig,isolation]=await Promise.all([db.privateExecutionConfiguration.findUnique({where,select:{origins:true}}),db.browserIsolationConfiguration.findUnique({where,select:{origins:true,dependencyOrigins:true}})]);
 return new Set([...(privateConfig?.origins??[]),...(isolation?.origins??[]),...(isolation?.dependencyOrigins??[])]);
}
// Pin the ordinary file browser before launch. The existing per-request guard
// still enforces the precise project origins, scope revision and mutation budget.
// This is not an OS-level isolation boundary; protected runs remain unsupported.
export async function browserFileNetworkLaunchArgs(origins:readonly string[],resolve:typeof lookup=lookup,env:NodeJS.ProcessEnv=process.env):Promise<string[]> {
 const pins=new Map<string,string>();
 const plan=async()=>{
  if(!origins.length||origins.length>32)throw Error();
  const targets=operatorPrivateTargets(env);
  for(const origin of origins){
   const url=new URL(origin),host=url.hostname.replace(/^\[|\]$/g,'').toLowerCase();
   if(url.origin!==origin||!['http:','https:'].includes(url.protocol)||!host||host.endsWith('.')||
      (!ipaddr.isValid(host)&&! /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(host)))throw Error();
   const target=targets.web.find(t=>t.origin===origin);
   // Test-only loopback is literal, never a DNS alias. Public resolution
   // rejects all mixed private/local answers before a pin is chosen.
   const publicResolve=(async (hostname:string)=>{
    const records=await resolve(hostname,{all:true,verbatim:true});
    if(records.some(r=>ipaddr.process(r.address).range()!=='unicast'))throw Error();
    return records;
   }) as unknown as typeof lookup; // only the all:true overload is used by resolveExecutionHttpAddress
   const pin=target?await pinPrivateTarget(host,target.addresses,resolve):
    await resolveExecutionHttpAddress(url,null,publicResolve);
   const ip=ipaddr.process(pin.address);
   if(!target&&ip.range()!=='unicast'&&!(host==='127.0.0.1'&&ip.toString()===host&&env.NODE_ENV==='test'&&env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK==='1'))throw Error();
   const address=ip.toString();
   if(pins.has(host)&&pins.get(host)!==address)throw Error();
   pins.set(host,address);
  }
  const rules=[...pins].map(([host,address])=>ipaddr.isValid(host)?'EXCLUDE '+(host.includes(':')?'['+host+']':host):'MAP '+host+' '+(ipaddr.parse(address).kind()==='ipv6'?'['+address+']':address));
  return ['--no-proxy-server','--disable-quic','--disable-background-networking','--force-webrtc-ip-handling-policy=disable_non_proxied_udp','--host-resolver-rules='+[...rules,'MAP * ~NOTFOUND'].join(', ')];
 };
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{return await Promise.race([plan(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error()),5000);})]);}
 catch{return deny('FILE_NETWORK_DESTINATION_DENIED',403);}
 finally{clearTimeout(timer);}
}
export async function assertBrowserFileScope(policy:BrowserFileRunPolicy,url?:string){
 if(policy.deadlineAt.getTime()<=Date.now())deny('FILE_RUN_TIMEOUT',409);
 const ns={projectId:policy.projectId,environmentId:policy.environmentId};
 const [scope,blockedOrigins]=await Promise.all([prisma.securityConfiguration.findUnique({where:{projectId_environmentId:ns}}),protectedFileOrigins(prisma,ns)]);
 if(!scope||!isCurrentScope(scope)||scope.revision!==policy.scopeRevision||scope.expiresAt!.getTime()!==policy.expiresAt.getTime()||policy.origins.some(o=>blockedOrigins.has(o)))deny();
 if(url){let u:URL;try{u=new URL(url);}catch{return deny();}if(!['http:','https:'].includes(u.protocol)||u.username||u.password||!policy.origins.includes(u.origin)||blockedOrigins.has(u.origin))deny();}
}
export async function loadBrowserFileFixture(policy:BrowserFileRunPolicy,assetId:string){
 await assertBrowserFileScope(policy);
 if(policy.upload?.assetId!==assetId)deny();
 const row=await prisma.browserFileFixture.findFirst({where:{...active({projectId:policy.projectId,environmentId:policy.environmentId}),id:assetId},select:{...metadataSelect,content:true}});
 if(!row?.content||row.sha256!==policy.upload.sha256||row.sizeBytes!==row.content.length||row.sizeBytes>MAX_FIXTURE_BYTES||hash(row.content)!==row.sha256||!safeFileName(row.name)||!fileFixtureMediaTypes.includes(row.mediaType as typeof fileFixtureMediaTypes[number]))deny('FILE_FIXTURE_UNAVAILABLE',409);
 return {name:row.name,mimeType:row.mediaType,buffer:Buffer.from(row.content),sha256:row.sha256,sizeBytes:row.sizeBytes};
}

export {BrowserFileRequestGuard,attachBrowserFileRequestGuard,createBrowserFileDirectory,removeBrowserFileDirectory,runBrowserUpload,runBrowserDownload} from './browser-files-runtime';
