import { Prisma } from '@prisma/client';
import prisma from '../prisma';
import { exactOrigin, sessionCookieNamesSchema } from './security-scope';
import { MAX_ENDPOINTS, normalizeObservedEndpoint, type SecurityEndpointKey } from './security-endpoints';
import { securityObservationSchema, type SecurityObservationMetadata } from './security-observation-schema';
export type { SecurityObservationMetadata } from './security-observation-schema';

type Namespace = {projectId:string; environmentId:string};
export type SecurityCollectionScope = {origins:string[]; revision:number; sessionCookieNames:string[]};
type CollectionInput = Namespace & SecurityEndpointKey & {
  runId:string; checkId:string; revision:number; metadata:SecurityObservationMetadata;
  /** Trusted worker receipt time only; no request route accepts this field. */
  observedAt?:Date|string;
};
export function isCurrentScope(scope: {enabled:boolean; expiresAt:Date|null; origins:string[]}|null, now = new Date()) {
  return Boolean(scope?.enabled && scope.expiresAt && scope.expiresAt > now && scope.origins.length);
}
export async function lockedSecurityScope(tx: Prisma.TransactionClient, namespace: Namespace) {
  await tx.$queryRaw`SELECT "projectId" FROM "SecurityConfiguration"
    WHERE "projectId" = ${namespace.projectId} AND "environmentId" = ${namespace.environmentId} FOR UPDATE`;
  return tx.securityConfiguration.findUnique({where:{projectId_environmentId:namespace}});
}
export async function getSecurityCollectionScope(projectId: string, environmentId: string): Promise<SecurityCollectionScope|null> {
  const scope = await prisma.securityConfiguration.findUnique({where:{projectId_environmentId:{projectId,environmentId}}});
  if(!scope?.collectTraffic||!isCurrentScope(scope))return null;
  const names=sessionCookieNamesSchema.safeParse(scope.sessionCookieNames);
  return names.success?{origins:scope.origins,revision:scope.revision,sessionCookieNames:names.data}:null;
}

type Source = 'manual'|'openapi'|'traffic';
export async function mergeSecurityEndpoint(tx: Prisma.TransactionClient, namespace: Namespace, key: SecurityEndpointKey, source: Source, checkId?: string, observedAt = new Date()) {
  const existing = await tx.securityEndpoint.findUnique({where:{projectId_environmentId_origin_method_path:{...namespace,...key}}});
  const observations = source === 'traffic' && checkId;
  if (existing) {
    return tx.securityEndpoint.update({where:{id:existing.id},data:{
      sources:[...new Set([...existing.sources,source])],
      ...(observations ? {lastObservedAt:existing.lastObservedAt && existing.lastObservedAt >= observedAt ? existing.lastObservedAt : observedAt,checkIds:[...new Set([...existing.checkIds,checkId])].slice(-100)} : {}),
    }});
  }
  if (await tx.securityEndpoint.count({where:namespace}) >= MAX_ENDPOINTS) throw new Error('Endpoint catalog capacity reached');
  return tx.securityEndpoint.create({data:{...namespace,...key,sources:[source],...(observations ? {lastObservedAt:observedAt,checkIds:[checkId]}:{})}});
}

/** Internal passive collector only. Raw path is consumed in memory, never
 * used as a DB lookup, stored or logged. Exact scope and revision are locked
 * and rechecked for each observed response. No target is contacted. */
export async function recordSecurityObservation(input: CollectionInput): Promise<void> {
  // Capture receipt time once, before any asynchronous DB or formatting work.
  // Omitted timestamps remain compatible with historical synthetic fixtures.
  const observedAt=input.observedAt===undefined ? new Date() : new Date(input.observedAt);
  if(!Number.isFinite(observedAt.getTime())||observedAt.getTime()>Date.now())return;
  const metadata = securityObservationSchema.safeParse(input.metadata);
  if (!metadata.success) return;
  let origin: string;
  try { origin = exactOrigin(input.origin,true); } catch { return; }
  if (metadata.data.scheme !== new URL(origin).protocol.slice(0,-1)) return;
  const namespace = {projectId:input.projectId,environmentId:input.environmentId};
  await prisma.$transaction(async tx => {
    const scope = await lockedSecurityScope(tx, namespace);
    if (!scope?.collectTraffic || !isCurrentScope(scope) || scope.revision !== input.revision || !scope.origins.includes(origin)) return;
    const sessionNames=sessionCookieNamesSchema.safeParse(scope.sessionCookieNames);
    if (!sessionNames.success || (metadata.data.sessionCookies && sessionNames.data.length === 0)) return;
    const run = await tx.testRun.findUnique({where:{id:input.runId},select:{
      environmentId:true,testId:true,runMode:true,status:true,test:{select:{projectId:true}},
    }});
    if (!run || run.runMode !== 'NORMAL' || run.environmentId !== input.environmentId ||
        run.test.projectId !== input.projectId || run.testId !== input.checkId ||
        run.status !== 'RUNNING') return;
    const templates = await tx.securityEndpoint.findMany({where:{...namespace,origin,method:input.method,sources:{hasSome:['manual','openapi']}},select:{path:true}});
    let key: SecurityEndpointKey;
    try { key = normalizeObservedEndpoint({origin,method:input.method,path:input.path},templates.map(t=>t.path)); } catch { return; }
    const previousEndpoint=await tx.securityEndpoint.findUnique({where:{projectId_environmentId_origin_method_path:{...namespace,...key}},select:{id:true}});
    if(previousEndpoint) {
      const previous=await tx.securityObservation.findUnique({where:{endpointId_runId:{endpointId:previousEndpoint.id,runId:input.runId}},select:{observedAt:true}});
      if(previous&&previous.observedAt>=observedAt)return; // same timestamp is not provably newer
    }
    const endpoint = await mergeSecurityEndpoint(tx,namespace,key,'traffic',input.checkId,observedAt);
    await tx.securityObservation.upsert({where:{endpointId_runId:{endpointId:endpoint.id,runId:input.runId}},create:{
      endpointId:endpoint.id,runId:input.runId,checkId:input.checkId,metadata:metadata.data,observedAt,
    },update:{metadata:metadata.data,observedAt}});
  // All catalog/collector writes for an environment acquire the same scope
  // row lock. ReadCommitted sees the previous holder's committed observation
  // after waiting, rather than evaluating an older serializable snapshot.
  },{isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted});
}
