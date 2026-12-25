import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import prisma from '../src/prisma';
import { sharedBlockRoutes } from '../src/routes/shared-blocks';
import { testRoutes } from '../src/routes/tests';

async function buildApp(userId: string, email: string) {
  const app = Fastify();
  app.addHook('preHandler', async (request) => { request.user = { userId, email }; });
  await app.register(sharedBlockRoutes);
  await app.register(testRoutes);
  return app;
}

test('Shared Block usage API counts unique project Checks, enforces RBAC and protects referenced blocks', async () => {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const users = await Promise.all(['owner', 'viewer', 'outsider'].map((role) => prisma.user.create({ data: { email: `shared-${role}-${suffix}@example.test`, passwordHash: 'test-only' } })));
  const project = await prisma.project.create({ data: { name: `Shared Blocks ${suffix}` } });
  const otherProject = await prisma.project.create({ data: { name: `Other ${suffix}` } });
  await prisma.projectMember.createMany({ data: [
    { projectId: project.id, userId: users[0].id, email: users[0].email, role: 'OWNER', status: 'ACTIVE' },
    { projectId: project.id, userId: users[1].id, email: users[1].email, role: 'VIEWER', status: 'ACTIVE' },
    { projectId: otherProject.id, userId: users[2].id, email: users[2].email, role: 'OWNER', status: 'ACTIVE' }
  ] });
  const [owner, viewer, outsider] = await Promise.all(users.map((user) => buildApp(user.id, user.email)));
  try {
    const emptyBlock = await owner.inject({ method: 'POST', url: `/projects/${project.id}/shared-blocks`, payload: { name: 'Empty block', steps: [] } });
    assert.equal(emptyBlock.statusCode, 400, 'empty blocks must not be insertable');

    const created = await owner.inject({ method: 'POST', url: `/projects/${project.id}/shared-blocks`, payload: { name: 'Sign in', description: 'Shared auth flow', steps: [{ action: 'goto', value: 'https://example.test/login' }] } });
    assert.equal(created.statusCode, 201, created.body);
    const block = created.json() as { id: string };
    const updatedBlock = await owner.inject({ method: 'PATCH', url: `/shared-blocks/${block.id}`, payload: { description: 'Updated description' } });
    assert.equal(updatedBlock.statusCode, 200, updatedBlock.body);
    const details = await owner.inject({ method: 'GET', url: `/shared-blocks/${block.id}` });
    assert.equal(details.statusCode, 200, details.body);
    const originalVersion = details.json().versions.find((version: { version: number }) => version.version === 1);
    assert.ok(originalVersion);
    const restoredVersion = await owner.inject({ method: 'POST', url: `/shared-blocks/${block.id}/versions/${originalVersion.id}/restore` });
    assert.equal(restoredVersion.statusCode, 200, restoredVersion.body);
    assert.equal(restoredVersion.json().version, 3);
    assert.equal(restoredVersion.json().description, 'Shared auth flow');

    const createCheck = await owner.inject({ method: 'POST', url: `/projects/${project.id}/tests`, payload: {
      name: 'Uses the same block twice', url: 'https://example.test',
      steps: [{ action: 'sharedBlockRef', sharedBlockId: block.id }, { action: 'sharedBlockRef', sharedBlockId: block.id }]
    } });
    assert.equal(createCheck.statusCode, 201, createCheck.body);
    const check = createCheck.json() as { id: string; steps: Array<{ action: string; sharedBlockId?: string }> };

    const reopened = await owner.inject({ method: 'GET', url: `/tests/${check.id}` });
    assert.equal(reopened.statusCode, 200, reopened.body);
    assert.deepEqual((reopened.json() as typeof check).steps, check.steps, 'both block references must persist when reopening the Check');

    const reorderedSteps = [
      { action: 'goto', value: 'https://example.test/first' },
      { action: 'sharedBlockRef', sharedBlockId: block.id },
      { action: 'assertTitle', expected: 'Done' },
      { action: 'sharedBlockRef', sharedBlockId: block.id }
    ];
    const reordered = await owner.inject({ method: 'PATCH', url: `/tests/${check.id}`, payload: { steps: reorderedSteps } });
    assert.equal(reordered.statusCode, 200, reordered.body);
    const reopenedAfterSave = await owner.inject({ method: 'GET', url: `/tests/${check.id}` });
    assert.deepEqual((reopenedAfterSave.json() as { steps: unknown[] }).steps, reorderedSteps, 'saved ordering must persist on reopen');

    const usage = await viewer.inject({ method: 'GET', url: `/shared-blocks/${block.id}/usages` });
    assert.equal(usage.statusCode, 200, usage.body);
    assert.deepEqual({ usageCount: usage.json().usageCount, insertionCount: usage.json().insertionCount }, { usageCount: 1, insertionCount: 2 });
    assert.equal(usage.json().checks[0].id, check.id);

    const oneReferenceLeft = [
      { action: 'goto', value: 'https://example.test/login' },
      { action: 'sharedBlockRef', sharedBlockId: block.id }
    ];
    const detachedOne = await owner.inject({ method: 'PATCH', url: `/tests/${check.id}`, payload: { steps: oneReferenceLeft } });
    assert.equal(detachedOne.statusCode, 200, detachedOne.body);
    const usageAfterDetach = await owner.inject({ method: 'GET', url: `/shared-blocks/${block.id}/usages` });
    assert.deepEqual({ usageCount: usageAfterDetach.json().usageCount, insertionCount: usageAfterDetach.json().insertionCount }, { usageCount: 1, insertionCount: 1 });

    const forbiddenUsage = await outsider.inject({ method: 'GET', url: `/shared-blocks/${block.id}/usages` });
    assert.equal(forbiddenUsage.statusCode, 403);
    const blockedDelete = await owner.inject({ method: 'DELETE', url: `/shared-blocks/${block.id}` });
    assert.equal(blockedDelete.statusCode, 409);
    assert.equal(await prisma.sharedBlock.count({ where: { id: block.id } }), 1);

    await prisma.test.update({ where: { id: check.id }, data: { steps: [{ action: 'goto', value: 'https://example.test' }] } });
    const deleted = await owner.inject({ method: 'DELETE', url: `/shared-blocks/${block.id}` });
    assert.equal(deleted.statusCode, 204);
  } finally {
    await Promise.all([owner.close(), viewer.close(), outsider.close()]);
    await prisma.project.deleteMany({ where: { id: { in: [project.id, otherProject.id] } } });
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } });
  }
});
