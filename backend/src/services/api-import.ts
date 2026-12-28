import {Prisma} from '@prisma/client';
import type {ApiImportPreview} from '@prisma/client';
import prisma from '../prisma';
import {requireProjectRole} from '../utils/project-access';
import {CreateTestSchema,StepSchema} from '../schemas/test.schema';
import {parseCurl} from './api-import/curl';
import {parsePostman} from './api-import/postman';
import {parseOpenApi} from './api-import/openapi';
import {hash,MAX_OPERATIONS,MAX_SOURCE_BYTES,record} from './api-import/common';
import {ApiImportError,type ApiImportFormat,type ApiImportOperation,type ApiImportSelection} from './api-import/types';
import {assertApiImportObservationCurrent} from './browser-api-observations';
import {observationOperations} from './browser-api-observation-import';
export * from './api-import/types';
export {parseCurl,parsePostman,parseOpenApi};
const TTL=30*60*1000;
type Tx=Prisma.TransactionClient;
type Actor={userId:string};type Scope={projectId:string;environmentId:string|null};
const fail=(status:number,code:string):never=>{throw new ApiImportError(status,code);};
const json=(value:unknown)=>JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const stable=(value:unknown):unknown=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,stable(v)])):value;
const digest=(value:unknown)=>hash(JSON.stringify(stable(value)));
function operations(row:ApiImportPreview){return row.operations as unknown as ApiImportOperation[];}
export function parseApiImport(format:Exclude<ApiImportFormat,'observation'>,source:string){
 if(typeof source!=='string'||!source.trim()||Buffer.byteLength(source)>MAX_SOURCE_BYTES)fail(400,'IMPORT_SIZE_OR_EMPTY');
 switch(format){case 'curl':return parseCurl(source);case 'postman':return parsePostman(source);case 'openapi':return parseOpenApi(source);default:return fail(400,'IMPORT_FORMAT_UNSUPPORTED');}
}
async function context(tx:Tx,actor:Actor,scope:Scope){
 await requireProjectRole(scope.projectId,actor.userId,['OWNER','EDITOR'],tx);
 const env=scope.environmentId?await tx.environment.findFirst({where:{id:scope.environmentId,projectId:scope.projectId},select:{variables:true,baseUrl:true}}):null;
 if(scope.environmentId&&!env)fail(404,'IMPORT_ENVIRONMENT_NOT_FOUND');
 const vars=await tx.projectVariable.findMany({where:{projectId:scope.projectId},select:{name:true,secret:true}});
 const available=new Map(vars.map(v=>[v.name,v.secret]));for(const name of Object.keys(record(env?.variables)))available.set(name,false);
 let baseUrl:string|undefined;
 if(env?.baseUrl){try{const u=new URL(env.baseUrl);if(['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&!u.search&&!u.hash&&!/(?:sk-[A-Za-z0-9_-]{16,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/.test(u.href)&&u.href.length<=4096)baseUrl=u.toString().replace(/\/$/,'');}catch{/* invalid base remains unbound */}}
 return {available,baseUrl};
}
function variableBound(v:ApiImportOperation['variables'][number],ctx:Awaited<ReturnType<typeof context>>){
 if(v.name==='BASE_URL'&&v.reason==='OPENAPI_SERVER_SELECTION'&&ctx.baseUrl)return true;
 return ctx.available.has(v.name)&&(!v.secret||ctx.available.get(v.name)===true);
}
function decorate(op:ApiImportOperation,ctx:Awaited<ReturnType<typeof context>>):ApiImportOperation{
 const vars=op.variables.map(v=>({...v,bound:variableBound(v,ctx)}));return {...op,variables:vars,status:op.status==='UNSUPPORTED'?'UNSUPPORTED':vars.every(v=>v.bound)?'READY':'NEEDS_CONFIGURATION'};
}
function view(row:ApiImportPreview,ctx:Awaited<ReturnType<typeof context>>){return {id:row.id,version:row.version,format:row.format as ApiImportFormat,environmentId:row.environmentId,operations:operations(row).map(o=>decorate(o,ctx)),expiresAt:row.expiresAt.toISOString(),applied:Boolean(row.appliedAt)};}
function asStep(op:ApiImportOperation,url:string,selection?:ApiImportSelection){
 const response=selection&&op.declaredResponses.find(r=>r.status===selection.expectedStatus);
 const assertions:unknown[]=[];if(selection){assertions.push({type:'statusEquals',expected:selection.expectedStatus});if(selection.assertSchema){if(!response?.schema||!response.dialect||!response.supported)fail(400,'IMPORT_SCHEMA_UNAVAILABLE');assertions.push({type:'jsonSchema',schema:response!.schema,dialect:response!.dialect});}}
 const http={method:op.method,url,headers:op.headers??[],queryParams:op.queryParams??[],body:op.body,auth:op.auth??{type:'none'},followRedirects:false,assertions};
 const checked=StepSchema.safeParse({action:'httpRequest',http});if(!checked.success)fail(400,'IMPORT_INVALID_NATIVE_STEP');return checked.data!;
}
async function validateObservation(tx:Tx,scope:Scope,op:ApiImportOperation){
 if(!scope.environmentId||!op.sourceRunId||!op.sourceObservationId)fail(409,'IMPORT_OBSERVATION_STALE');
 let item;try{item=await assertApiImportObservationCurrent(tx,scope.projectId,scope.environmentId!,op.sourceRunId!,op.sourceObservationId!);}catch{fail(409,'IMPORT_OBSERVATION_STALE');}
 // SECONDARY is accepted only after source guard locked and revalidated the current exact Security Scope; dependencies remain blocked.
 if(!item||item.queryUnsupported||item.originKind==='DEPENDENCY')fail(409,'IMPORT_OBSERVATION_STALE');
 const expected=observationOperations(op.sourceRunId!,[item!])[0];
 const contract=(o:ApiImportOperation)=>({id:o.id,method:o.method,url:o.url,headers:o.headers??[],queryParams:o.queryParams??[],body:o.body,auth:o.auth,variables:o.variables.map(({name,secret,reason})=>({name,secret,reason})),declaredResponses:o.declaredResponses,observedStatus:o.observedStatus});
 if(expected.status==='UNSUPPORTED'||digest(contract(expected))!==digest(contract(op)))fail(409,'IMPORT_OBSERVATION_STALE');
}
export async function createApiImportPreviewFromOperations(input:Actor&Scope&{format:ApiImportFormat;operations:ApiImportOperation[]}){
 return prisma.$transaction(async tx=>{
  const ctx=await context(tx,input,input);const now=new Date();
  if(!input.operations.length||input.operations.length>MAX_OPERATIONS||new Set(input.operations.map(o=>o.id)).size!==input.operations.length)fail(400,'IMPORT_OPERATION_LIMIT');
  if(Buffer.byteLength(JSON.stringify(input.operations))>MAX_SOURCE_BYTES)fail(400,'IMPORT_NORMALIZED_LIMIT');
  for(const op of input.operations){
   if(input.format==='openapi'){op.environmentBaseBinding=digest(ctx.baseUrl??null);if(ctx.baseUrl&&op.openApiPath){op.url=ctx.baseUrl+op.openApiPath;op.variables=op.variables.filter(v=>!(v.name==='BASE_URL'&&v.reason==='OPENAPI_SERVER_SELECTION'));op.diagnostics=[...op.diagnostics,'OPENAPI_ENVIRONMENT_BASE_SELECTED'];}}
   if(op.status!=='UNSUPPORTED'){try{asStep(op,op.url);}catch{op.status='UNSUPPORTED';op.diagnostics=[...op.diagnostics,'IMPORT_INVALID_NATIVE_STEP'];}}
  }
  // Cap outstanding previews, discard only expired, unapplied plans belonging to actor.
  await tx.apiImportPreview.deleteMany({where:{projectId:input.projectId,userId:input.userId,appliedAt:null,expiresAt:{lte:now}}});
  if(await tx.apiImportPreview.count({where:{projectId:input.projectId,userId:input.userId,appliedAt:null}})>=50)fail(409,'IMPORT_PREVIEW_LIMIT');
  const safeOps=input.operations.map(o=>({...o,variables:o.variables.map(({name,secret,reason})=>({name,secret,reason}))}));
  const version=digest({projectId:input.projectId,userId:input.userId,environmentId:input.environmentId,format:input.format,operations:safeOps});
  const row=await tx.apiImportPreview.create({data:{projectId:input.projectId,userId:input.userId,environmentId:input.environmentId,format:input.format,version,operations:json(safeOps),expiresAt:new Date(now.getTime()+TTL)}});
  return view(row,ctx);
 });
}
export async function createApiImportPreview(input:Actor&Scope&{format:Exclude<ApiImportFormat,'observation'>;source:string}){
 // Authenticate before parsing a potentially expensive untrusted document.
 await requireProjectRole(input.projectId,input.userId,['OWNER','EDITOR']);
 const ops=parseApiImport(input.format,input.source);
 return createApiImportPreviewFromOperations({projectId:input.projectId,userId:input.userId,environmentId:input.environmentId,format:input.format,operations:ops});
}
async function getRow(tx:Tx,actor:Actor,scope:Scope,previewId:string){const row=await tx.apiImportPreview.findFirst({where:{id:previewId,projectId:scope.projectId,userId:actor.userId,environmentId:scope.environmentId}});if(!row)fail(404,'IMPORT_PREVIEW_NOT_FOUND');return row!;}
export async function getApiImportPreview(projectId:string,userId:string,id:string){
 return prisma.$transaction(async tx=>{
  await requireProjectRole(projectId,userId,['OWNER','EDITOR'],tx);
  const row=await tx.apiImportPreview.findFirst({where:{id,projectId,userId}});if(!row)fail(404,'IMPORT_PREVIEW_NOT_FOUND');
  if(!row!.appliedAt&&row!.expiresAt<=new Date())fail(409,'IMPORT_PREVIEW_EXPIRED');return view(row!,await context(tx,{userId},{projectId,environmentId:row!.environmentId}));
 });
}
export async function compileApiImportSelection(tx:Tx,actor:Actor,scope:Scope,input:{previewId:string;version:string;selections:ApiImportSelection[]}){
 const ctx=await context(tx,actor,scope);const row=await getRow(tx,actor,scope,input.previewId);
 if(row.version!==input.version||row.expiresAt<=new Date())fail(409,'IMPORT_PREVIEW_STALE');
 if(row.appliedAt)fail(409,'IMPORT_PREVIEW_ALREADY_APPLIED');
 if(!input.selections.length||input.selections.length>MAX_OPERATIONS||new Set(input.selections.map(s=>s.operationId)).size!==input.selections.length)fail(400,'IMPORT_SELECTION_INVALID');
 const ops=operations(row);const checks=[];
 for(const selection of input.selections){
  const op=ops.find(o=>o.id===selection.operationId);if(!op||op.status==='UNSUPPORTED')fail(400,'IMPORT_OPERATION_UNSUPPORTED');
  if(!Number.isInteger(selection.expectedStatus)||selection.expectedStatus<100||selection.expectedStatus>599)fail(400,'IMPORT_EXPECTED_STATUS_REQUIRED');
  if(row.format==='openapi'&&op!.environmentBaseBinding!==digest(ctx.baseUrl??null))fail(409,'IMPORT_ENVIRONMENT_CHANGED');
  if(op!.variables.some(v=>!variableBound(v,ctx)))fail(409,'IMPORT_VARIABLES_UNBOUND');
  if(row.format==='observation')await validateObservation(tx,scope,op!);
  if(op!.declaredResponses.length){const declared=op!.declaredResponses.find(r=>r.status===selection.expectedStatus);if(!declared)fail(400,'IMPORT_STATUS_NOT_DECLARED');if(!declared!.supported&&selection.assertSchema!==false)fail(400,'IMPORT_SCHEMA_UNAVAILABLE');}
  const url=op!.url;
  const name=selection.name?.trim()||op!.name;const step=asStep(op!,url,selection);
  const valid=CreateTestSchema.safeParse({name,url,steps:[step],environmentId:scope.environmentId,useProjectAuthentication:false});if(!valid.success)fail(400,'IMPORT_INVALID_NATIVE_CHECK');
  checks.push({operationId:op!.id,...valid.data!});
 }
 if(new Set(checks.map(c=>c.name)).size!==checks.length)fail(409,'IMPORT_CHECK_NAME_CONFLICT');
 return {checks,binding:digest({previewId:row.id,version:row.version,projectId:scope.projectId,environmentId:scope.environmentId,userId:actor.userId,checks})};
}
export async function applyApiImport(input:Actor&{projectId:string;previewId:string;version:string;operationIds:string[];checks:ApiImportSelection[];suiteName?:string}){
 const attempt=()=>prisma.$transaction(async tx=>{
  await requireProjectRole(input.projectId,input.userId,['OWNER','EDITOR'],tx);
  // One project-scoped row lock serializes exact approval replays.
  await tx.$queryRaw`SELECT "id" FROM "ApiImportPreview" WHERE "id"=${input.previewId} AND "projectId"=${input.projectId} AND "userId"=${input.userId} FOR UPDATE`;
  const row=await tx.apiImportPreview.findFirst({where:{id:input.previewId,projectId:input.projectId,userId:input.userId}});if(!row)fail(404,'IMPORT_PREVIEW_NOT_FOUND');
  const receiptDigest=digest({version:input.version,operationIds:input.operationIds,checks:input.checks,suiteName:input.suiteName??null});
  if(row!.appliedAt){if(row!.applyDigest!==receiptDigest)fail(409,'IMPORT_APPROVAL_CONFLICT');return row!.applyResult;}
  if(input.operationIds.length!==input.checks.length||input.operationIds.some((id,i)=>input.checks[i]?.operationId!==id))fail(400,'IMPORT_SELECTION_MISMATCH');
  const scope={projectId:input.projectId,environmentId:row!.environmentId};
  const compiled=await compileApiImportSelection(tx,input,scope,{previewId:input.previewId,version:input.version,selections:input.checks});
  if(await tx.test.count({where:{projectId:input.projectId,name:{in:compiled.checks.map(c=>c.name)}}}))fail(409,'IMPORT_CHECK_NAME_CONFLICT');
  const suiteName=input.suiteName?.trim();if(suiteName&&await tx.suite.count({where:{projectId:input.projectId,name:suiteName}}))fail(409,'IMPORT_SUITE_NAME_CONFLICT');
  const checks=[];
  for(const check of compiled.checks){const c=await tx.test.create({data:{projectId:input.projectId,environmentId:scope.environmentId,name:check.name,url:check.url,steps:json(check.steps),testData:json([]),useProjectAuthentication:false}});checks.push({operationId:check.operationId,checkId:c.id,name:c.name});}
  const ids=checks.map(c=>c.checkId);
  const suite=suiteName?await tx.suite.create({data:{name:suiteName,projectId:input.projectId,testIds:json(ids),executionMode:'SEQUENTIAL',executionConfig:json({orderedTestIds:ids,mappings:[],dataCaseIndexes:{}})}}):null;
  const result={previewId:row!.id,version:row!.version,checks,suiteId:suite?.id??null};
  await tx.apiImportPreview.update({where:{id:row!.id},data:{appliedAt:new Date(),applyDigest:receiptDigest,applyResult:json(result)}});return result;
 },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
 // A serializable race can abort one duplicate approval. Retry only the local transaction, never a run.
 try{return await attempt();}catch(e){if(e instanceof Prisma.PrismaClientKnownRequestError&&e.code==='P2034')return attempt();throw e;}
}
export async function getApiImportInventory(tx:Tx,actor:Actor,scope:Scope){
 const ctx=await context(tx,actor,scope);const rows=await tx.apiImportPreview.findMany({where:{projectId:scope.projectId,userId:actor.userId,environmentId:scope.environmentId,OR:[{appliedAt:{not:null}},{expiresAt:{gt:new Date()}}]},orderBy:{createdAt:'desc'},take:20});
 return rows.map(row=>({previewId:row.id,version:row.version,format:row.format,environmentId:row.environmentId,applied:Boolean(row.appliedAt),operations:operations(row).map(o=>{
  const status=decorate(o,ctx).status;const receipt=record(row.applyResult);const checks=Array.isArray(receipt.checks)?receipt.checks.map(record):[];const check=checks.find(c=>c.operationId===o.id);
  return {id:o.id,name:o.name,method:o.method,url:o.url,status,declaredResponses:o.declaredResponses.map(r=>({status:r.status,supported:r.supported,hasSchema:Boolean(r.schema)})),...(o.observedStatus!==undefined?{observedStatus:o.observedStatus,sourceRunId:o.sourceRunId,sourceObservationId:o.sourceObservationId}:{}),...(typeof check?.checkId==='string'?{checkId:check.checkId}:{})};
 })}));
}
