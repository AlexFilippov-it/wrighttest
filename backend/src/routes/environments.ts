import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import prisma from '../prisma';
import { getAuthUser, getProjectAccessStatusCode, isApiTokenRequest, redactEnvironmentVariables, requireProjectRole } from '../utils/project-access';
import { deleteAuthStateArtifact } from '../services/auth-state';

const EnvironmentSchema = z.object({
  name: z.string().min(1).max(50),
  variables: z.record(z.string(), z.string()),
  baseUrl: z.string().max(1024).url().refine(value=>{try{const u=new URL(value);return (u.protocol==='https:'||u.protocol==='http:')&&!u.username&&!u.password&&!u.search&&!u.hash;}catch{return false;}}).nullable().optional()
});

export async function environmentRoutes(fastify: FastifyInstance) {
  fastify.get<{ Params: { projectId: string } }>('/projects/:projectId/environments', async (req, reply) => {
    const { userId } = getAuthUser(req);
    try {
      const access = await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR', 'VIEWER']);
      const viewerOnly = access.member.role === 'VIEWER' || isApiTokenRequest(req);
      const environments = await prisma.environment.findMany({
        where: { projectId: req.params.projectId },
        orderBy: { createdAt: 'asc' }
      });
      return environments.map((environment) => ({
        ...environment,
        variables: redactEnvironmentVariables(environment.variables as Record<string, string>, viewerOnly)
      }));
    } catch (error) {
      return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Forbidden' });
    }
  });

  fastify.post<{ Params: { projectId: string } }>('/projects/:projectId/environments', async (req, reply) => {
    const result = EnvironmentSchema.safeParse(req.body);
    if (!result.success) {
      return reply.status(400).send({ error: result.error.flatten() });
    }

    const { userId } = getAuthUser(req);
    try {
      await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR']);
    } catch (error) {
      return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Forbidden' });
    }

    if (isApiTokenRequest(req) && Object.keys(result.data.variables).length) {
      return reply.status(403).send({ error: 'API tokens cannot set environment variable values' });
    }
    const environment = await prisma.environment.create({
      data: { ...result.data, projectId: req.params.projectId }
    });
    return reply.status(201).send(environment);
  });

  fastify.patch<{ Params: { id: string } }>('/environments/:id', async (req, reply) => {
    const result = EnvironmentSchema.partial().safeParse(req.body);
    if (!result.success) {
      return reply.status(400).send({ error: result.error.flatten() });
    }

    const { userId } = getAuthUser(req);
    const environment = await prisma.environment.findUnique({
      where: { id: req.params.id },
      select: { projectId: true }
    });
    if (!environment) return reply.status(404).send({ error: 'Environment not found' });

    try {
      await requireProjectRole(environment.projectId, userId, ['OWNER', 'EDITOR']);
      if (isApiTokenRequest(req) && result.data.variables !== undefined) {
        return reply.status(403).send({ error: 'API tokens cannot set environment variable values' });
      }
      const updated = await prisma.environment.update({ where: { id: req.params.id }, data: result.data });
      return isApiTokenRequest(req) ? {
        ...updated, variables: redactEnvironmentVariables(updated.variables as Record<string, string>, true)
      } : updated;
    } catch (error) {
      return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Forbidden' });
    }
  });

  fastify.delete<{ Params: { id: string } }>('/environments/:id', async (req, reply) => {
    try {
      const { userId } = getAuthUser(req);
      const environment = await prisma.environment.findUnique({
        where: { id: req.params.id },
        select: {
          projectId: true,
          authStates: {
            select: { storageKey: true, status: true }
          }
        }
      });
      if (!environment) return reply.status(404).send({ error: 'Environment not found' });
      await requireProjectRole(environment.projectId, userId, ['OWNER', 'EDITOR']);

      if (isApiTokenRequest(req)) {
        return reply.status(403).send({ error: 'API tokens cannot remove saved environment settings' });
      }
      if (environment.authStates.some((profile) => profile.status === 'REFRESHING')) {
        return reply.status(409).send({ error: 'This environment is currently refreshing authentication' });
      }
      await prisma.environment.delete({ where: { id: req.params.id } });
      await Promise.all(
        environment.authStates.map((profile) =>
          deleteAuthStateArtifact(profile.storageKey).catch(() => {
            console.error('[AuthState] Failed to remove saved authentication state.');
          })
        )
      );
      return reply.status(204).send();
    } catch (error) {
      return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Environment not found' });
    }
  });
}
