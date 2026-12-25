import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import prisma from '../prisma';
import { StepSchema } from '../schemas/test.schema';
import { getAuthUser, getProjectAccessStatusCode, isApiTokenRequest, requireProjectRole } from '../utils/project-access';
import { countSharedBlockUsages } from '../services/shared-blocks';
import { needsReadOnlyDefinitions, readOnlySteps } from '../utils/read-only-check';

const SharedSteps = z.array(StepSchema).min(1).max(100).superRefine((steps, ctx) => {
  steps.forEach((step, index) => {
    if (step.action === 'sharedBlockRef') ctx.addIssue({ code: 'custom', path: [index], message: 'Shared Blocks cannot contain nested block references.' });
  });
});
const Create = z.object({ name: z.string().trim().min(1).max(120), description: z.string().max(500).default(''), steps: SharedSteps }).strict();
const Update = Create.partial().strict();

async function validateConnections(projectId: string, steps: Array<{ databaseConnectionId?: string }>) {
  const ids = [...new Set(steps.map((step) => step.databaseConnectionId).filter((id): id is string => Boolean(id)))];
  return !ids.length || await prisma.databaseConnection.count({ where: { projectId, id: { in: ids } } }) === ids.length;
}

async function usages(projectId: string, blockId: string) {
  const tests = await prisma.test.findMany({ where: { projectId }, select: { id: true, name: true, steps: true, updatedAt: true } });
  return countSharedBlockUsages(tests, blockId);
}

function sendError(reply: FastifyReply, error: unknown) {
  if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') return reply.status(409).send({ error: 'A Shared Block with this name already exists in this project.' });
  return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Forbidden' });
}

export async function sharedBlockRoutes(fastify: FastifyInstance) {
  fastify.get<{ Params: { projectId: string } }>('/projects/:projectId/shared-blocks', async (req, reply) => {
    try {
      const { userId } = getAuthUser(req);
      const { member } = await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR', 'VIEWER']);
      const restricted = needsReadOnlyDefinitions(req, member.role);
      const blocks = await prisma.sharedBlock.findMany({ where: { projectId: req.params.projectId }, orderBy: { name: 'asc' } });
      return Promise.all(blocks.map(async (block) => {
        const uses = await usages(req.params.projectId, block.id);
        return { ...block, steps: restricted ? readOnlySteps(block.steps) : block.steps, usageCount: uses.usageCount, insertionCount: uses.insertionCount };
      }));
    } catch (error) { return sendError(reply, error); }
  });

  fastify.post<{ Params: { projectId: string } }>('/projects/:projectId/shared-blocks', async (req, reply) => {
    const parsed = Create.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });
    try {
      const { userId } = getAuthUser(req);
      await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR']);
      if (!(await validateConnections(req.params.projectId, parsed.data.steps))) return reply.status(400).send({ error: 'A database connection in this block does not belong to this project.' });
      const block = await prisma.sharedBlock.create({ data: { ...parsed.data, projectId: req.params.projectId, versions: { create: { version: 1, ...parsed.data } } } });
      return reply.status(201).send({ ...block, steps: isApiTokenRequest(req) ? readOnlySteps(block.steps) : block.steps, usageCount: 0, insertionCount: 0 });
    } catch (error) { return sendError(reply, error); }
  });

  fastify.get<{ Params: { id: string } }>('/shared-blocks/:id/usages', async (req, reply) => {
    const block = await prisma.sharedBlock.findUnique({ where: { id: req.params.id } });
    if (!block) return reply.status(404).send({ error: 'Shared Block not found.' });
    try {
      const { userId } = getAuthUser(req);
      await requireProjectRole(block.projectId, userId, ['OWNER', 'EDITOR', 'VIEWER']);
      const checks = await usages(block.projectId, block.id);
      return checks;
    } catch (error) { return sendError(reply, error); }
  });

  fastify.get<{ Params: { id: string } }>('/shared-blocks/:id', async (req, reply) => {
    const block = await prisma.sharedBlock.findUnique({ where: { id: req.params.id }, include: { versions: { orderBy: { version: 'desc' }, select: { id: true, version: true, name: true, description: true, createdAt: true } } } });
    if (!block) return reply.status(404).send({ error: 'Shared Block not found.' });
    try {
      const { userId } = getAuthUser(req);
      const { member } = await requireProjectRole(block.projectId, userId, ['OWNER', 'EDITOR', 'VIEWER']);
      const checks = await usages(block.projectId, block.id);
      return { ...block, steps: needsReadOnlyDefinitions(req, member.role) ? readOnlySteps(block.steps) : block.steps, usageCount: checks.usageCount, insertionCount: checks.insertionCount };
    } catch (error) { return sendError(reply, error); }
  });

  fastify.patch<{ Params: { id: string } }>('/shared-blocks/:id', async (req, reply) => {
    const parsed = Update.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });
    const current = await prisma.sharedBlock.findUnique({ where: { id: req.params.id } });
    if (!current) return reply.status(404).send({ error: 'Shared Block not found.' });
    try {
      const { userId } = getAuthUser(req);
      await requireProjectRole(current.projectId, userId, ['OWNER', 'EDITOR']);
      if (parsed.data.steps && !(await validateConnections(current.projectId, parsed.data.steps))) return reply.status(400).send({ error: 'A database connection in this block does not belong to this project.' });
      const updated = await prisma.$transaction(async (tx) => {
        const version = current.version + 1;
        const block = await tx.sharedBlock.update({ where: { id: current.id }, data: { ...parsed.data, version } });
        await tx.sharedBlockVersion.create({ data: { sharedBlockId: current.id, version, name: block.name, description: block.description, steps: block.steps as object } });
        return block;
      });
      const checks = await usages(current.projectId, current.id);
      return { ...updated, steps: isApiTokenRequest(req) ? readOnlySteps(updated.steps) : updated.steps, usageCount: checks.usageCount, insertionCount: checks.insertionCount };
    } catch (error) { return sendError(reply, error); }
  });

  fastify.post<{ Params: { id: string; versionId: string } }>('/shared-blocks/:id/versions/:versionId/restore', async (req, reply) => {
    const current = await prisma.sharedBlock.findUnique({ where: { id: req.params.id } });
    const previous = await prisma.sharedBlockVersion.findFirst({ where: { id: req.params.versionId, sharedBlockId: req.params.id } });
    if (!current || !previous) return reply.status(404).send({ error: 'Shared Block version not found.' });
    try {
      const { userId } = getAuthUser(req);
      await requireProjectRole(current.projectId, userId, ['OWNER', 'EDITOR']);
      const restoredSteps = previous.steps as Array<{ databaseConnectionId?: string }>;
      if (!(await validateConnections(current.projectId, restoredSteps))) return reply.status(400).send({ error: 'A database connection in this block version is no longer available in this project.' });
      const version = current.version + 1;
      const restored = await prisma.$transaction(async (tx) => {
        const block = await tx.sharedBlock.update({ where: { id: current.id }, data: { name: previous.name, description: previous.description, steps: previous.steps as object, version } });
        await tx.sharedBlockVersion.create({ data: { sharedBlockId: current.id, version, name: block.name, description: block.description, steps: block.steps as object } });
        return block;
      });
      return isApiTokenRequest(req) ? { ...restored, steps: readOnlySteps(restored.steps) } : restored;
    } catch (error) { return sendError(reply, error); }
  });

  fastify.delete<{ Params: { id: string } }>('/shared-blocks/:id', async (req, reply) => {
    const block = await prisma.sharedBlock.findUnique({ where: { id: req.params.id } });
    if (!block) return reply.status(404).send({ error: 'Shared Block not found.' });
    try {
      const { userId } = getAuthUser(req);
      await requireProjectRole(block.projectId, userId, ['OWNER', 'EDITOR']);
      const usage = await usages(block.projectId, block.id);
      if (usage.usageCount) return reply.status(409).send({ error: 'This Shared Block is still referenced by Checks.', usageCount: usage.usageCount, checks: usage.checks });
      await prisma.sharedBlock.delete({ where: { id: block.id } });
      return reply.status(204).send();
    } catch (error) { return sendError(reply, error); }
  });
}
