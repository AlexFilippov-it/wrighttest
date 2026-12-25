import {z} from 'zod';
import type {Prisma} from '@prisma/client';
import {normalizeBrowserIsolationOrigin,browserIsolationWithinScope,validStoredBrowserIsolation} from './browser-isolation-settings';
import {isCurrentScope} from './security-observations';
import {createHash} from 'node:crypto';
const fail=()=>new Error('BROWSER_ONBOARDING_CONFLICT');
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const identifier=z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const int=z.number().int().positive();
const scope=z.strictObject({origins:z.array(z.string()).min(1).max(32),expiresAt:z.iso.datetime(),requestBudget:int.max(200),requestTimeoutMs:int.max(30000),runTimeoutMs:int.max(300000),projectRequestsPerMinute:int.max(120),originRequestsPerMinute:int.max(60),projectConcurrency:int.max(4),originConcurrency:int.max(2)});
const iso=z.strictObject({origins:z.array(z.string()).min(1).max(16),dependencyOrigins:z.array(z.string()).max(16),expiresAt:z.iso.datetime(),requestBudget:int.max(200),requestTimeoutMs:int.max(30000),runTimeoutMs:int.max(300000),maxConcurrency:z.literal(1),allowSavedAuthentication:z.literal(false)});
export const browserApprovalSchema=z.strictObject({version:z.literal(2),readOnly:z.literal(true),automaticDiscovery:z.literal(true),environmentId:identifier.nullable(),environmentUpdatedAt:z.string().nullable(),scopeFingerprint:z.string().regex(/^[a-f0-9]{64}$/),isolationFingerprint:z.string().regex(/^[a-f0-9]{64}$/),requestedDependencies:z.array(z.string()).max(8),scopeWrite:z.boolean(),isolationWrite:z.boolean(),scopeRevision:int,isolationRevision:int,scope,isolation:iso});
export type BrowserApproval=z.infer<typeof browserApprovalSchema>;
const defaults={requestBudget:180,requestTimeoutMs:12000,runTimeoutMs:180000,projectRequestsPerMinute:120,originRequestsPerMinute:60,projectConcurrency:1 as const,originConcurrency:1 as const};
function publicScope(c:any){return {origins:c.origins,expiresAt:c.expiresAt.toISOString(),requestBudget:c.requestBudget,requestTimeoutMs:c.requestTimeoutMs,runTimeoutMs:c.runTimeoutMs,projectRequestsPerMinute:c.projectRequestsPerMinute,originRequestsPerMinute:c.originRequestsPerMinute,projectConcurrency:c.projectConcurrency,originConcurrency:c.originConcurrency};}
function publicIsolation(c:any){return {origins:c.origins,dependencyOrigins:c.dependencyOrigins,expiresAt:c.expiresAt.toISOString(),requestBudget:c.requestBudget,requestTimeoutMs:c.requestTimeoutMs,runTimeoutMs:c.runTimeoutMs,maxConcurrency:1 as const,allowSavedAuthentication:false as const};}
/** An explicit immutable preview, never resolving or contacting a requested URL. */
export async function buildBrowserApproval(tx:Prisma.TransactionClient,projectId:string|null,url:string,requestedDependencies:string[],now=new Date()):Promise<BrowserApproval>{
 const primary=normalizeBrowserIsolationOrigin(new URL(url).origin),deps=requestedDependencies.map(normalize=>normalizeBrowserIsolationOrigin(normalize));
 if(new Set([primary,...deps]).size!==1+deps.length)throw fail();
 const envs=projectId?await tx.environment.findMany({where:{projectId},select:{id:true,baseUrl:true,updatedAt:true},take:200}):[];
 const matching=envs.filter(e=>{try{return !!e.baseUrl&&new URL(e.baseUrl).origin===primary;}catch{return false;}});if(matching.length>1)throw fail();const e=matching[0];
 const ns=e&&projectId?{projectId,environmentId:e.id}:null;
 const [oldScope,oldIso]=ns?await Promise.all([tx.securityConfiguration.findUnique({where:{projectId_environmentId:ns}}),tx.browserIsolationConfiguration.findUnique({where:{projectId_environmentId:ns}})]):[null,null];
 const currentScope=!!oldScope&&isCurrentScope(oldScope,now)&&oldScope.collectTraffic;
 // Preserve active permissions/limits. Only requested explicit dependencies
 // can appear in the new exact preview; actual write needs owner approval.
 const scopeWrite=!currentScope||[primary,...deps].some(o=>!oldScope!.origins.includes(o));
 const sc=currentScope?{...publicScope(oldScope),origins:[...new Set([...oldScope!.origins,primary,...deps])]}:{origins:[primary,...deps],expiresAt:new Date(now.getTime()+2*3600000).toISOString(),...defaults};
 const currentIso=!!oldIso&&validStoredBrowserIsolation(oldIso,now)&&browserIsolationWithinScope(oldIso,oldScope,now)&&oldIso.enabled&&!oldIso.allowSavedAuthentication;
 if(oldIso?.enabled&&oldIso.expiresAt&&oldIso.expiresAt>now&&oldIso.allowSavedAuthentication)throw fail();
 const isoPrimary=currentIso?[...new Set([...oldIso!.origins,primary])]:[primary];
 const isoDeps=currentIso?[...new Set([...oldIso!.dependencyOrigins,...deps])].filter(o=>!isoPrimary.includes(o)):deps;
 const isolationWrite=!currentIso||!oldIso!.origins.includes(primary)||deps.some(o=>!oldIso!.dependencyOrigins.includes(o)&&!oldIso!.origins.includes(o));
 const isolation=currentIso?{...publicIsolation(oldIso),origins:isoPrimary,dependencyOrigins:isoDeps}:{origins:isoPrimary,dependencyOrigins:isoDeps,expiresAt:sc.expiresAt,requestBudget:sc.requestBudget,requestTimeoutMs:sc.requestTimeoutMs,runTimeoutMs:sc.runTimeoutMs,maxConcurrency:1 as const,allowSavedAuthentication:false as const};
 return browserApprovalSchema.parse({version:2,readOnly:true,automaticDiscovery:true,environmentId:e?.id??null,environmentUpdatedAt:e?.updatedAt.toISOString()??null,scopeFingerprint:digest(oldScope),isolationFingerprint:digest(oldIso),requestedDependencies:deps,scopeWrite,isolationWrite,scopeRevision:(oldScope?.revision??0)+(scopeWrite?1:0),isolationRevision:(oldIso?.revision??0)+(isolationWrite?1:0),scope:sc,isolation});
}
export async function applyBrowserApproval(tx:Prisma.TransactionClient,projectId:string,actorId:string,name:string,url:string,raw:unknown){
 const p=browserApprovalSchema.parse(raw),primary=normalizeBrowserIsolationOrigin(new URL(url).origin);if(Date.parse(p.scope.expiresAt)<=Date.now()||Date.parse(p.isolation.expiresAt)<=Date.now()||!p.isolation.origins.includes(primary))throw fail();
 await tx.$queryRaw`SELECT id FROM "Project" WHERE id=${projectId} FOR UPDATE`;
 const envs=await tx.environment.findMany({where:{projectId},select:{id:true,baseUrl:true,updatedAt:true},take:200});const matches=envs.filter(e=>{try{return !!e.baseUrl&&new URL(e.baseUrl).origin===primary;}catch{return false;}});
 if(p.environmentId?(matches.length!==1||matches[0].id!==p.environmentId||matches[0].updatedAt.toISOString()!==p.environmentUpdatedAt):matches.length!==0)throw fail();
 const e=p.environmentId?await tx.environment.findUniqueOrThrow({where:{id:p.environmentId}}):await tx.environment.create({data:{projectId,name,baseUrl:url,variables:{}}});const ns={projectId,environmentId:e.id};
 if(p.environmentId)await tx.$queryRaw`SELECT id FROM "Environment" WHERE id=${e.id} FOR UPDATE`;
 const oldScope=await tx.securityConfiguration.findUnique({where:{projectId_environmentId:ns}}),oldIso=await tx.browserIsolationConfiguration.findUnique({where:{projectId_environmentId:ns}});
 if(digest(oldScope)!==p.scopeFingerprint||digest(oldIso)!==p.isolationFingerprint)throw fail();
 const values={...p.scope,expiresAt:new Date(p.scope.expiresAt),enabled:true,collectTraffic:true,sessionCookieNames:oldScope?.sessionCookieNames??[],updatedById:actorId};
 const saved=p.scopeWrite?await tx.securityConfiguration.upsert({where:{projectId_environmentId:ns},create:{...ns,...values,revision:p.scopeRevision},update:{...values,revision:p.scopeRevision}}):oldScope;
 const iv={...p.isolation,expiresAt:new Date(p.isolation.expiresAt),enabled:true,updatedById:actorId};
 if(!saved||saved.revision!==p.scopeRevision||!browserIsolationWithinScope(iv,saved))throw fail();
 const stored=p.isolationWrite?await tx.browserIsolationConfiguration.upsert({where:{projectId_environmentId:ns},create:{...ns,...iv,revision:p.isolationRevision},update:{...iv,revision:p.isolationRevision}}):oldIso;
 if(!stored||stored.revision!==p.isolationRevision)throw fail();
 const existing=await tx.aiWorkspaceSession.findFirst({where:{...ns,ownerId:actorId},orderBy:{updatedAt:'desc'},select:{id:true}});
 const session=existing??await tx.aiWorkspaceSession.create({data:{...ns,ownerId:actorId,title:'AI Workspace',providerId:null},select:{id:true}});return {environmentId:e.id,sessionId:session.id};
}
