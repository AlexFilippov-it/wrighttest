
import {lookup} from 'node:dns/promises';
import {networkInterfaces} from 'node:os';
import ipaddr from 'ipaddr.js';
import {z} from 'zod';
import type {Prisma} from '@prisma/client';
import {exactOrigin} from './security-scope';
import {requireProjectRole} from '../utils/project-access';
import prisma from '../prisma';
import {genericDigest} from './ai-workspace-generic-policy';

const deny=()=>Object.assign(new Error('Private destination denied'),{statusCode:403});
const id=z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const policySchema=z.strictObject({enabled:z.boolean(),origins:z.array(z.string().max(512)).max(32),connectionIds:z.array(id).max(20),allowSavedAuthentication:z.boolean(),expiresAt:z.iso.datetime().nullable(),revision:z.number().int().min(0)});
const hostPattern=/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i;
const blockedHosts=/^(?:localhost|backend|frontend|postgres|redis|novnc|isolated-browser|isolated-gateway|host\.docker\.internal|gateway\.docker\.internal|metadata|metadata\.google\.internal)$/i;
const blockedPorts=new Set([22,23,2375,2376,3000,5173,5900,6080,6379,6443,10250]);
function normalizeHost(h:string){const host=h.toLowerCase().replace(/^\[|\]$/g,'').replace(/\.$/,'');if(!host||blockedHosts.test(host)||host.endsWith('.localhost')||(!ipaddr.isValid(host)&&!hostPattern.test(host)))throw deny();return host;}
function normalizedIp(s:string){try{return ipaddr.process(s).toNormalizedString();}catch{throw deny();}}
function privateIp(s:string){try{const p=ipaddr.process(s);return ['private','uniqueLocal'].includes(p.range())&&!['100.100.100.200','168.63.129.16','169.254.169.254'].includes(p.toString());}catch{return false;}}
function validPort(p:number){return Number.isSafeInteger(p)&&p>0&&p<=65535&&!blockedPorts.has(p);}
function endpointOrigin(raw:string){const origin=exactOrigin(raw,true);const u=new URL(origin);normalizeHost(u.hostname);if(!validPort(Number(u.port|| (u.protocol==='https:'?443:80))))throw deny();return origin;}
type Pin={address:string;family:4|6};
type WebTarget={origin:string;addresses:string[]};
type DbTarget={host:string;port:number;addresses:string[]};
const operatorSchema=z.strictObject({
 web:z.array(z.strictObject({origin:z.string(),addresses:z.array(z.string()).min(1).max(8)})).max(50).default([]),
 sql:z.array(z.strictObject({host:z.string(),port:z.number().int(),addresses:z.array(z.string()).min(1).max(8)})).max(50).default([])
});
export function operatorPrivateTargets(env:NodeJS.ProcessEnv=process.env){
 const parsed=operatorSchema.safeParse(JSON.parse(env.WRIGHTTEST_PRIVATE_TARGETS||'{"web":[],"sql":[]}'));if(!parsed.success)throw deny();
 const normalizeAddresses=(addresses:string[])=>{if(addresses.some(a=>!privateIp(a)))throw deny();return [...new Set(addresses.map(normalizedIp))];};
 const web=parsed.data.web.map(x=>({origin:endpointOrigin(x.origin),addresses:normalizeAddresses(x.addresses)}));
 const sql=parsed.data.sql.map(x=>{if(!validPort(x.port))throw deny();return {host:normalizeHost(x.host),port:x.port,addresses:normalizeAddresses(x.addresses)};});
 if(new Set(web.map(x=>x.origin)).size!==web.length||new Set(sql.map(x=>x.host+':'+x.port)).size!==sql.length)throw deny();
 return {web,sql};
}
export type PrivateGrant={revision:number;expiresAt:string;allowSavedAuthentication:boolean;web:WebTarget[];sql:Array<DbTarget&{connectionId:string}>;digest:string};
export async function currentPrivateGrant(tx:Prisma.TransactionClient,scope:{projectId:string,environmentId:string}):Promise<PrivateGrant|null>{
 const row=await tx.privateExecutionConfiguration.findUnique({where:{projectId_environmentId:scope}});
 if(!row?.enabled)return null;
 if(!row.expiresAt||row.expiresAt<=new Date())throw deny();
 const policy=operatorPrivateTargets();
 const web=row.origins.map(origin=>{const target=policy.web.find(x=>x.origin===origin);if(!target)throw deny();return target;});
 const conns=await tx.databaseConnection.findMany({where:{id:{in:row.connectionIds},projectId:scope.projectId,accessMode:'READ_ONLY'},select:{id:true,host:true,port:true}});
 if(conns.length!==row.connectionIds.length)throw deny();
 const sql=conns.map(c=>{const target=policy.sql.find(x=>x.host===normalizeHost(c.host)&&x.port===c.port);if(!target)throw deny();return {...target,connectionId:c.id};}).sort((a,b)=>a.connectionId.localeCompare(b.connectionId));
 const core={revision:row.revision,expiresAt:row.expiresAt.toISOString(),allowSavedAuthentication:row.allowSavedAuthentication,web,sql};
 return {...core,digest:genericDigest(core)};
}
// Re-resolve all A and AAAA records immediately before connect. Every answer
// must match an exact operator-specified private IP; no CIDR or re-resolution.
export async function pinPrivateTarget(host:string,addresses:string[],resolve:typeof lookup=lookup):Promise<Pin>{
 host=normalizeHost(host);
 const records=ipaddr.isValid(host)?[{address:host,family:ipaddr.process(host).kind()==='ipv4'?4:6}]:await resolve(host,{all:true,verbatim:true});
 const own=new Set(Object.values(networkInterfaces()).flat().flatMap(n=>n?[normalizedIp(n.address)]:[]));
 const protectedHosts=[process.env.REDIS_HOST,process.env.NOVNC_HOST,process.env.FRONTEND_INTERNAL_URL,process.env.DATABASE_URL].flatMap(raw=>{
   if(!raw)return [];try{return [new URL(raw).hostname];}catch{return [raw];}
 });
 for(const h of protectedHosts){
   const v=h.replace(/^\[|\]$/g,'');
   if(ipaddr.isValid(v))own.add(normalizedIp(v));
   else{const entries=await lookup(v,{all:true,verbatim:true}).catch(()=>[]);for(const entry of entries)own.add(normalizedIp(entry.address));}
 }
 if(!records.length||records.some(r=>!privateIp(r.address)||!addresses.includes(normalizedIp(r.address))||own.has(normalizedIp(r.address))))throw deny();
 const actual=ipaddr.process(records[0].address);
 return {address:actual.toString(),family:actual.kind()==='ipv4'?4:6};
}
export async function getPrivateConfiguration(projectId:string,environmentId:string,actor:string){
 await requireProjectRole(projectId,actor,['OWNER']);
 if(!await prisma.environment.findFirst({where:{id:environmentId,projectId},select:{id:true}}))throw deny();
 const operator=operatorPrivateTargets();
 const connections=await prisma.databaseConnection.findMany({where:{projectId,accessMode:'READ_ONLY'},select:{id:true,name:true,host:true,port:true}});
 return {configuration:await prisma.privateExecutionConfiguration.findUnique({where:{projectId_environmentId:{projectId,environmentId}}}),operatorOrigins:operator.web.map(x=>x.origin),operatorConnections:connections.filter(c=>{try{return operator.sql.some(x=>x.host===normalizeHost(c.host)&&x.port===c.port);}catch{return false;}}).map(({id,name})=>({id,name}))};
}
export async function savePrivateConfiguration(projectId:string,environmentId:string,actor:string,input:unknown){
 const data=policySchema.parse(input);await requireProjectRole(projectId,actor,['OWNER']);
 const scope={projectId,environmentId},origins=data.origins.map(endpointOrigin),expiresAt=data.expiresAt?new Date(data.expiresAt):null;
 if(new Set(origins).size!==origins.length||new Set(data.connectionIds).size!==data.connectionIds.length||data.enabled&&(!expiresAt||expiresAt<=new Date()))throw deny();
 const operator=operatorPrivateTargets();
 if(origins.some(o=>!operator.web.some(t=>t.origin===o)))throw deny();
 return prisma.$transaction(async tx=>{
  await requireProjectRole(projectId,actor,['OWNER'],tx);
  await tx.$queryRaw`SELECT id FROM "Environment" WHERE id=${environmentId} AND "projectId"=${projectId} FOR UPDATE`;
  const env=await tx.environment.findFirst({where:{id:environmentId,projectId}});if(!env)throw deny();
  const current=await tx.privateExecutionConfiguration.findUnique({where:{projectId_environmentId:scope}});
  if((current?.revision??0)!==data.revision)throw Object.assign(new Error('Revision changed'),{statusCode:409});
  const security=await tx.securityConfiguration.findUnique({where:{projectId_environmentId:scope}});
  if(data.enabled&&(!security?.enabled||!security.expiresAt||!expiresAt||expiresAt>security.expiresAt||origins.some(x=>!security.origins.includes(x))))throw deny();
  const conns=await tx.databaseConnection.findMany({where:{id:{in:data.connectionIds},projectId,accessMode:'READ_ONLY'},select:{host:true,port:true}});
  if(conns.length!==data.connectionIds.length||conns.some(c=>!operator.sql.some(t=>t.host===normalizeHost(c.host)&&t.port===c.port)))throw deny();
  const fields={enabled:data.enabled,origins,connectionIds:data.connectionIds,allowSavedAuthentication:data.allowSavedAuthentication,expiresAt,revision:(current?.revision??0)+1,updatedById:actor};
  const result=await tx.privateExecutionConfiguration.upsert({where:{projectId_environmentId:scope},create:{...scope,...fields},update:fields});
  await tx.executionAudit.create({data:{projectId,actorId:actor,action:'PRIVATE_SCOPE_UPDATED',targetId:environmentId}});
  return result;
 },{isolationLevel:'Serializable'});
}
