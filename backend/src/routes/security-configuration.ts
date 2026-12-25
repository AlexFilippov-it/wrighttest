import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { Prisma, type SecurityConfiguration as StoredConfiguration } from '@prisma/client';
import prisma from '../prisma';
import { assertScopeOwner, DEFAULT_SECURITY_LIMITS, normalizeSecurityConfiguration, type SecurityConfiguration } from '../services/security-scope';
import { getAuthUser, getProjectAccessStatusCode, isApiTokenRequest, requireProjectRole } from '../utils/project-access';
import { isVerifiedHumanSession } from '../utils/human-session';

const URL = '/projects/:projectId/security/environments/:environmentId';
type Params = { projectId: string; environmentId: string };

function render(params: Params, stored: StoredConfiguration | null) {
  const limits: SecurityConfiguration['limits'] = { ...DEFAULT_SECURITY_LIMITS };
  if (stored) {
    for (const key of Object.keys(limits) as Array<keyof typeof limits>) {
      limits[key] = stored[key];
    }
  }
  return {
    ...params, enabled: stored?.enabled ?? false, collectTraffic: stored?.collectTraffic ?? false, sessionCookieNames: stored?.sessionCookieNames ?? [], origins: stored?.origins ?? [],
    expiresAt: stored?.expiresAt?.toISOString() ?? null, limits,
    updatedAt: stored?.updatedAt.toISOString() ?? null,
  };
}

function prepare(request: FastifyRequest, reply: FastifyReply) {
  reply.header('Cache-Control', 'private, no-store');
  if (isApiTokenRequest(request) || !isVerifiedHumanSession(request)) {
    reply.status(403).send({ error: 'Security configuration requires an authenticated human session.' });
    return;
  }
  return getAuthUser(request);
}

function sendError(reply: FastifyReply, error: unknown) {
  const code = getProjectAccessStatusCode(error);
  if (code === 403 || code === 404) return reply.status(code).send({ error: code === 403 ? 'Forbidden' : 'Not found' });
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2034') return reply.status(409).send({ error: 'Configuration changed concurrently. Reload and retry.' });
    if (error.code === 'P2003' || error.code === 'P2025') return reply.status(404).send({ error: 'Not found' });
  }
  return reply.status(500).send({ error: 'Security configuration is unavailable.' });
}

export async function securityConfigurationRoutes(fastify: FastifyInstance) {
  fastify.get<{ Params: Params }>(URL, async (req, reply) => {
    const actor = prepare(req, reply);
    if (!actor) return;
    try {
      const row = await prisma.$transaction(async tx => {
        await requireProjectRole(req.params.projectId, actor.userId, ['OWNER', 'EDITOR', 'VIEWER'], tx);
        return tx.environment.findUnique({
          where: { projectId_id: { projectId: req.params.projectId, id: req.params.environmentId } },
          select: { securityConfiguration: true },
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
      if (!row) return reply.status(404).send({ error: 'Not found' });
      return render(req.params, row.securityConfiguration);
    } catch (error) {
      return sendError(reply, error);
    }
  });

  fastify.put<{ Params: Params }>(URL, async (req, reply) => {
    const actor = prepare(req, reply);
    if (!actor) return;
    try {
      const outcome = await prisma.$transaction(async tx => {
        const { projectId, environmentId } = req.params;
        const access = await requireProjectRole(projectId, actor.userId, ['OWNER'], tx);
        assertScopeOwner({ source: 'human-session', userId: actor.userId }, access, projectId);
        // Keep ownership valid through the save transaction. Concurrent role
        // changes/deletion serialize against this same membership row.
        await tx.$queryRaw`SELECT "id" FROM "ProjectMember" WHERE "id" = ${access.member.id} FOR UPDATE`;
        if (!await tx.environment.findUnique({ where: { projectId_id: { projectId, id: environmentId } }, select: { id: true } })) {
          return { status: 404 as const };
        }

        let config;
        try {
          config = normalizeSecurityConfiguration(req.body);
        } catch {
          return { status: 400 as const };
        }
        const data = {
          enabled: config.enabled, collectTraffic: config.collectTraffic, sessionCookieNames: config.sessionCookieNames, origins: config.origins, expiresAt: config.expiresAt ? new Date(config.expiresAt) : null,
          ...config.limits,
        };
        const row = await tx.securityConfiguration.upsert({
          where: { projectId_environmentId: { projectId, environmentId } },
          create: { projectId, environmentId, ...data, updatedById: actor.userId },
          update: { ...data, updatedById: actor.userId, revision: { increment: 1 } },
        });
        return { status: 200 as const, row };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      if (outcome.status === 404) return reply.status(404).send({ error: 'Not found' });
      if (outcome.status === 400) return reply.status(400).send({ error: 'Invalid security configuration.' });
      return render(req.params, outcome.row);
    } catch (error) {
      return sendError(reply, error);
    }
  });
}
