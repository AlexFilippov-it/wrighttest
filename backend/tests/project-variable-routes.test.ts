import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import prisma from '../src/prisma';
import { projectVariableRoutes } from '../src/routes/project-variables';
import { decryptProjectVariableValue } from '../src/services/project-variable-crypto';

async function buildApp(userId: string, email: string, authMethod?: 'apiToken') {
  const app = Fastify();
  app.addHook('preHandler', async (request) => { request.user = { userId, email, authMethod }; });
  await app.register(projectVariableRoutes);
  return app;
}

test('project variables encrypt secrets, hide them from every API role, and enforce Owner-only secret writes', async () => {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const previousKey = process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY;
  process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
  const users = await Promise.all(['owner', 'editor', 'viewer'].map((role) => prisma.user.create({ data: { email: `variables-${role}-${suffix}@example.com`, passwordHash: 'not-used' } })));
  const project = await prisma.project.create({ data: { name: `Variables ${suffix}` } });
  await prisma.projectMember.createMany({ data: users.map((user, index) => ({
    projectId: project.id, userId: user.id, email: user.email, role: ['OWNER', 'EDITOR', 'VIEWER'][index] as 'OWNER' | 'EDITOR' | 'VIEWER', status: 'ACTIVE'
  })) });
  const apps = users.map((user) => buildApp(user.id, user.email));
  const [owner, editor, viewer, ownerApi] = await Promise.all([...apps, buildApp(users[0].id, users[0].email, 'apiToken')]);

  try {
    const plain = await owner.inject({ method: 'POST', url: `/projects/${project.id}/variables`, payload: { name: 'BASE_URL', type: 'string', value: 'https://example.test', secret: false, description: 'Target' } });
    assert.equal(plain.statusCode, 201, plain.body);
    const secret = await owner.inject({ method: 'POST', url: `/projects/${project.id}/variables`, payload: { name: 'API_TOKEN', type: 'string', value: 'synthetic-secret-token', secret: true } });
    assert.equal(secret.statusCode, 201, secret.body);
    assert.equal(JSON.stringify(secret.json()).includes('synthetic-secret-token'), false);
    const created = secret.json() as { id: string; value?: unknown };
    assert.equal(created.value, undefined);
    const stored = await prisma.projectVariable.findUniqueOrThrow({ where: { id: created.id } });
    assert.notEqual(stored.value, 'synthetic-secret-token');
    assert.equal(decryptProjectVariableValue(stored.value), 'synthetic-secret-token');

    const deniedCreate = await ownerApi.inject({ method: 'POST', url: `/projects/${project.id}/variables`, payload: { name: 'PROTECTED', type: 'string', value: 'synthetic-api-secret', secret: true } });
    assert.equal(deniedCreate.statusCode, 403);
    assert.doesNotMatch(deniedCreate.body, /synthetic-api-secret/);
    const deniedUpdate = await ownerApi.inject({ method: 'PATCH', url: `/variables/${created.id}`, payload: { value: 'replacement', secret: false } });
    assert.equal(deniedUpdate.statusCode, 403);
    const deniedDelete = await ownerApi.inject({ method: 'DELETE', url: `/variables/${created.id}` });
    assert.equal(deniedDelete.statusCode, 403);
    const deniedUpgrade = await ownerApi.inject({ method: 'PATCH', url: `/variables/${plain.json().id}`, payload: { value: 'replacement', secret: true } });
    assert.equal(deniedUpgrade.statusCode, 403);
    const safeUpdate = await ownerApi.inject({ method: 'PATCH', url: `/variables/${plain.json().id}`, payload: { description: 'Updated by a QA integration' } });
    assert.equal(safeUpdate.statusCode, 200);
    const ownerUpdate = await owner.inject({ method: 'PATCH', url: `/variables/${created.id}`, payload: { description: 'Owner session change' } });
    assert.equal(ownerUpdate.statusCode, 200);
    assert.doesNotMatch(ownerUpdate.body, /synthetic-secret-token/);
    assert.equal(ownerUpdate.json().secret, true);
    assert.equal(safeUpdate.json().secret, false);
    const ownerRotation = await owner.inject({ method: 'PATCH', url: `/variables/${created.id}`, payload: { value: 'synthetic-jwt-replacement' } });
    assert.equal(ownerRotation.statusCode, 200);
    assert.equal(ownerRotation.json().secret, true);
    assert.equal(ownerRotation.json().description, 'Owner session change');
    assert.doesNotMatch(ownerRotation.body, /synthetic-jwt-replacement/);
    const rotated = await prisma.projectVariable.findUniqueOrThrow({ where: { id: created.id } });
    assert.equal(rotated.secret, true);
    assert.equal(decryptProjectVariableValue(rotated.value), 'synthetic-jwt-replacement');
    const accidentalDeclassify = await owner.inject({ method: 'PATCH', url: `/variables/${created.id}`, payload: { secret: false } });
    assert.equal(accidentalDeclassify.statusCode, 400);
    const ownerApiList = await ownerApi.inject({ method: 'GET', url: `/projects/${project.id}/variables` });
    assert.equal(ownerApiList.statusCode, 200);
    assert.doesNotMatch(ownerApiList.body, /synthetic-jwt-replacement/);


    const ownerList = await owner.inject({ method: 'GET', url: `/projects/${project.id}/variables` });
    assert.equal(ownerList.statusCode, 200);
    assert.equal(JSON.stringify(ownerList.json()).includes('synthetic-secret-token'), false);
    assert.equal(JSON.stringify(ownerList.json()).includes('encrypted'), false);
    const viewerList = await viewer.inject({ method: 'GET', url: `/projects/${project.id}/variables` });
    assert.equal(viewerList.statusCode, 200);
    assert.equal(JSON.stringify(viewerList.json()).includes('https://example.test'), false);
    assert.equal(JSON.stringify(viewerList.json()).includes('synthetic-secret-token'), false);

    const editorCreateSecret = await editor.inject({ method: 'POST', url: `/projects/${project.id}/variables`, payload: { name: 'EDITOR_SECRET', type: 'string', value: 'x', secret: true } });
    assert.equal(editorCreateSecret.statusCode, 403);
    const editorUpdateSecret = await editor.inject({ method: 'PATCH', url: `/variables/${created.id}`, payload: { value: 'replacement' } });
    assert.equal(editorUpdateSecret.statusCode, 403);
    const editorDeleteSecret = await editor.inject({ method: 'DELETE', url: `/variables/${created.id}` });
    assert.equal(editorDeleteSecret.statusCode, 403);
    const viewerWrite = await viewer.inject({ method: 'POST', url: `/projects/${project.id}/variables`, payload: { name: 'FORBIDDEN', type: 'string', value: 'x' } });
    assert.equal(viewerWrite.statusCode, 403);
    const duplicate = await owner.inject({ method: 'POST', url: `/projects/${project.id}/variables`, payload: { name: 'BASE_URL', type: 'string', value: 'https://duplicate.test' } });
    assert.equal(duplicate.statusCode, 409);
  } finally {
    await Promise.all([owner.close(), editor.close(), viewer.close(), ownerApi.close()]);
    await prisma.project.delete({ where: { id: project.id } });
    await Promise.all(users.map((user) => prisma.user.delete({ where: { id: user.id } })));
    if (previousKey === undefined) delete process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY;
    else process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY = previousKey;
  }
});
