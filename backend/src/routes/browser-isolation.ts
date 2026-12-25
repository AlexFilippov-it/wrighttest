import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { Prisma, type BrowserIsolationConfiguration, type SecurityConfiguration } from '@prisma/client';
import prisma from '../prisma';
import { getAuthUser, getProjectAccessStatusCode, isApiTokenRequest, requireProjectRole } from '../utils/project-access';
import { isVerifiedHumanSession } from '../utils/human-session';
import { assertScopeOwner } from '../services/security-scope';
import { lockedSecurityScope } from '../services/security-observations';
import { browserIsolationFixtureMode, browserIsolationWithinScope, currentBrowserIsolation, DEFAULT_BROWSER_ISOLATION_LIMITS,
  normalizeBrowserIsolation, validStoredBrowserIsolation, type BrowserIsolationNamespace } from '../services/browser-isolation-settings';

const URL = '/projects/:projectId/security/environments/:environmentId/browser-isolation';
function render(params: BrowserIsolationNamespace, row: BrowserIsolationConfiguration | null, scope: SecurityConfiguration | null) {
  return {
    ...params, enabled: row?.enabled ?? false, origins: row?.origins ?? [], dependencyOrigins: row?.dependencyOrigins ?? [],
    expiresAt: row?.expiresAt?.toISOString() ?? null,
    requestBudget: row?.requestBudget ?? DEFAULT_BROWSER_ISOLATION_LIMITS.requestBudget,
    requestTimeoutMs: row?.requestTimeoutMs ?? DEFAULT_BROWSER_ISOLATION_LIMITS.requestTimeoutMs,
    runTimeoutMs: row?.runTimeoutMs ?? DEFAULT_BROWSER_ISOLATION_LIMITS.runTimeoutMs,
    maxConcurrency: row?.maxConcurrency ?? DEFAULT_BROWSER_ISOLATION_LIMITS.maxConcurrency,
    allowSavedAuthentication: row?.allowSavedAuthentication ?? false, revision: row?.revision ?? 0,
    updatedAt: row?.updatedAt.toISOString() ?? null,
    permissionCurrent: Boolean(row && currentBrowserIsolation(row) && validStoredBrowserIsolation(row) && browserIsolationWithinScope(row, scope)),
    fixtureOriginsAllowed: browserIsolationFixtureMode()
  };
}
function prepare(req: FastifyRequest, reply: FastifyReply) {
  reply.header('Cache-Control', 'private, no-store');
  if (isApiTokenRequest(req) || !isVerifiedHumanSession(req)) {
    reply.status(403).send({ error: 'Browser isolation settings require an authenticated human session.' });
    return;
  }
  return getAuthUser(req);
}
function sendError(reply: FastifyReply, error: unknown) {
  const code = getProjectAccessStatusCode(error);
  if (code === 403 || code === 404) return reply.status(code).send({ error: code === 403 ? 'Forbidden' : 'Not found' });
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2034' || error.code === 'P2002') return reply.status(409).send({ code: 'BROWSER_CONFIGURATION_STALE', error: 'Configuration changed concurrently. Reload and retry.' });
    if (error.code === 'P2003' || error.code === 'P2025') return reply.status(404).send({ error: 'Not found' });
  }
  return reply.status(500).send({ error: 'Browser isolation settings are unavailable.' });
}
async function lockedOwnerEnvironment(tx: Prisma.TransactionClient, params: BrowserIsolationNamespace, actorId: string) {
  const access = await requireProjectRole(params.projectId, actorId, ['OWNER'], tx);
  await tx.$queryRaw`SELECT "id" FROM "ProjectMember" WHERE "id" = ${access.member.id} FOR UPDATE`;
  const currentAccess = await requireProjectRole(params.projectId, actorId, ['OWNER'], tx);
  assertScopeOwner({source:'human-session', userId:actorId}, currentAccess, params.projectId);
  return tx.environment.findUnique({ where: { projectId_id: { projectId:params.projectId,id:params.environmentId } }, select:{ id:true } });
}
async function lockBrowserRow(tx: Prisma.TransactionClient, params: BrowserIsolationNamespace) {
  await tx.$queryRaw`SELECT "projectId" FROM "BrowserIsolationConfiguration"
      WHERE "projectId" = ${params.projectId} AND "environmentId" = ${params.environmentId} FOR UPDATE`;
  return tx.browserIsolationConfiguration.findUnique({where:{projectId_environmentId:params}});
}

export async function browserIsolationRoutes(app: FastifyInstance) {
  app.get<{Params:BrowserIsolationNamespace}>(URL, async (req,reply) => {
    const actor = prepare(req,reply); if (!actor) return;
    try {
      const row = await prisma.$transaction(async tx => {
        await requireProjectRole(req.params.projectId, actor.userId, ['OWNER','EDITOR','VIEWER'], tx);
        return tx.environment.findUnique({ where:{projectId_id:{projectId:req.params.projectId, id:req.params.environmentId}},
          select:{browserIsolationConfiguration:true,securityConfiguration:true} });
      }, {isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
      if (!row) return reply.status(404).send({error:'Not found'});
      return render(req.params,row.browserIsolationConfiguration,row.securityConfiguration);
    } catch (error) { return sendError(reply,error); }
  });

  app.put<{Params:BrowserIsolationNamespace}>(URL, async (req,reply) => {
    const actor = prepare(req,reply); if (!actor) return;
    try {
      const outcome = await prisma.$transaction(async tx => {
        if (!await lockedOwnerEnvironment(tx,req.params,actor.userId)) return {status:404 as const};
        // Lock order matches approved scope consumption. Scope is never widened by this route.
        const scope = await lockedSecurityScope(tx,req.params);
        const row = await lockBrowserRow(tx,req.params);
        let input;
        try { input = normalizeBrowserIsolation(req.body); } catch { return {status:400 as const}; }
        if (input.revision !== (row?.revision ?? 0)) return {status:409 as const};
        const {revision,...values} = input;
        const data = {...values,expiresAt:values.expiresAt ? new Date(values.expiresAt) : null};
        if (data.enabled && !browserIsolationWithinScope(data,scope)) return {status:422 as const};
        const saved = await tx.browserIsolationConfiguration.upsert({
          where:{projectId_environmentId:req.params},
          create:{...req.params,...data,updatedById:actor.userId},
          update:{...data,revision:{increment:1},updatedById:actor.userId}
        });
        return {status:200 as const,row:saved,scope};
      },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
      if (outcome.status === 404) return reply.status(404).send({error:'Not found'});
      if (outcome.status === 400) return reply.status(400).send({code:'BROWSER_CONFIGURATION_INVALID',error:'Invalid browser isolation configuration.'});
      if (outcome.status === 409) return reply.status(409).send({code:'BROWSER_CONFIGURATION_STALE',error:'Configuration changed concurrently. Reload and retry.'});
      if (outcome.status === 422) return reply.status(422).send({code:'BROWSER_SCOPE_MISMATCH',error:'Browser origins, expiry and limits must be contained in the current approved Security Scope.'});
      return render(req.params,outcome.row,outcome.scope);
    } catch(error) { return sendError(reply,error); }
  });

  // Dedicated revoke path cannot be prevented by stale/invalid draft fields.
  app.delete<{Params:BrowserIsolationNamespace}>(URL, async (req,reply) => {
    const actor = prepare(req,reply); if (!actor) return;
    try {
      const outcome = await prisma.$transaction(async tx => {
        if (!await lockedOwnerEnvironment(tx,req.params,actor.userId)) return {status:404 as const};
        const scope = await lockedSecurityScope(tx,req.params);
        const row = await lockBrowserRow(tx,req.params);
        const saved = row ? await tx.browserIsolationConfiguration.update({where:{projectId_environmentId:req.params},
          data:{enabled:false,allowSavedAuthentication:false,revision:{increment:1},updatedById:actor.userId}}) : null;
        return {status:200 as const,row:saved,scope};
      }, {isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
      if (outcome.status === 404) return reply.status(404).send({error:'Not found'});
      return render(req.params,outcome.row,outcome.scope);
    } catch(error) { return sendError(reply,error); }
  });
}
