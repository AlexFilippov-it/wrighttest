import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import fastifyJwt from '@fastify/jwt';
import { DEFAULT_SECURITY_LIMITS } from '../src/services/security-scope';
import { markHumanSession } from '../src/utils/human-session';

// This file must never write to an application database. The regular
// isolated-unit harness uses the second name pattern; the focused harness
// runs a separate temporary PostgreSQL cluster using the first.
function disposableDatabase() {
  try {
    const url = new URL(process.env.DATABASE_URL ?? '');
    return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      /^\/(?:wrighttest_security_fixture_[A-Za-z0-9]+|wrighttest_unit_[a-f0-9]{12})$/.test(url.pathname) &&
      process.env.NODE_ENV === 'test';
  } catch { return false; }
}

test('configuration API and database enforce human Owner, project+environment scope and default denied', {
  skip: disposableDatabase() ? false : 'A uniquely named disposable loopback test database is required',
}, async () => {
  const { default: prisma } = await import('../src/prisma');
  const { securityConfigurationRoutes } = await import('../src/routes/security-configuration');
  const app = Fastify();
  await app.register(fastifyJwt, { secret: 'synthetic-security-configuration-fixture-secret' });
  try {
    const tag = randomUUID();
    const [main, foreign] = await Promise.all(['main', 'foreign'].map(name =>
      prisma.project.create({ data: { name: `${name}-${tag}` } })
    ));
    const [owner, editor, viewer, invited, stranger] = await Promise.all(['owner', 'editor', 'viewer', 'invited', 'stranger'].map(name =>
      prisma.user.create({ data: { email: `${name}-${tag}@example.test`, passwordHash: 'synthetic-only' } })
    ));
    await prisma.projectMember.createMany({ data: [
      { projectId: main.id, userId: owner.id, email: owner.email, role: 'OWNER', status: 'ACTIVE' },
      { projectId: main.id, userId: editor.id, email: editor.email, role: 'EDITOR', status: 'ACTIVE' },
      { projectId: main.id, userId: viewer.id, email: viewer.email, role: 'VIEWER', status: 'ACTIVE' },
      { projectId: main.id, userId: invited.id, email: invited.email, role: 'OWNER', status: 'PENDING' },
      { projectId: foreign.id, userId: owner.id, email: owner.email, role: 'OWNER', status: 'ACTIVE' },
      { projectId: foreign.id, userId: stranger.id, email: stranger.email, role: 'OWNER', status: 'ACTIVE' },
    ] });
    const mainEnv = await prisma.environment.create({ data: { projectId: main.id, name: 'Main', variables: { DEMO: 'untouched' } } });
    const otherMainEnv = await prisma.environment.create({ data: { projectId: main.id, name: 'Separate fixture' } });
    const foreignEnv = await prisma.environment.create({ data: { projectId: foreign.id, name: 'Foreign' } });
    app.addHook('preHandler', async (request, reply) => {
      if (request.headers.authorization === 'Bearer wtm_synthetic_owner') {
        request.user = { userId: owner.id, email: owner.email, authMethod: 'apiToken' };
      } else {
        try {
          await request.jwtVerify();
          markHumanSession(request);
        } catch { return reply.status(401).send({ error: 'Unauthorized' }); }
      }
    });
    await app.register(securityConfigurationRoutes);
    const url = (projectId = main.id, environmentId = mainEnv.id) =>
      `/projects/${projectId}/security/environments/${environmentId}`;
    const headersFor = (actor: { id: string; email: string }) => ({
      authorization: `Bearer ${app.jwt.sign({ userId: actor.id, email: actor.email }, { expiresIn: '5m' })}`
    });
    const draft = { enabled: false, collectTraffic: false, sessionCookieNames: [], origins: [], expiresAt: null, limits: { ...DEFAULT_SECURITY_LIMITS } };
    const enabled = { ...draft, enabled: true, origins: ['https://SHOP.example.test:443/'], expiresAt: new Date(Date.now() + 3600000).toISOString() };
    const get = (actor = owner, path = url()) => app.inject({ method: 'GET', url: path, headers: headersFor(actor) });
    const put = (payload: unknown, actor = owner, path = url()) => app.inject({
      method: 'PUT', url: path, headers: headersFor(actor), payload: payload as object,
    });
    const initial = await get();
    assert.equal(initial.statusCode, 200);
    assert.deepEqual(initial.json(), { projectId: main.id, environmentId: mainEnv.id, ...draft, updatedAt: null });
    assert.equal(await prisma.securityConfiguration.count({ where: { projectId: main.id } }), 0, 'GET must not write or backfill');
    for (const actor of [editor, viewer]) {
      assert.equal((await get(actor)).statusCode, 200);
      assert.equal((await put(enabled, actor)).statusCode, 403);
    }
    for (const actor of [invited, stranger]) {
      assert.equal((await get(actor)).statusCode, 403);
      assert.equal((await put(enabled, actor)).statusCode, 403);
    }
    for (const method of ['GET', 'PUT'] as const) {
      assert.equal((await app.inject({ method, url: url(), headers: {
        authorization: 'Bearer wtm_synthetic_owner', 'x-role': 'OWNER', 'x-source': 'human-session',
      }, ...(method === 'PUT' ? { payload: enabled } : {}) })).statusCode, 403);
      assert.equal((await app.inject({ method, url: url(), headers: { 'x-source': 'human-session' },
        ...(method === 'PUT' ? { payload: enabled } : {}) })).statusCode, 401);
    }
    assert.equal((await get(owner, url(main.id, foreignEnv.id))).statusCode, 404);
    assert.equal((await put(enabled, owner, url(main.id, foreignEnv.id))).statusCode, 404);
    assert.equal((await put({ ...enabled, projectId: foreign.id })).statusCode, 400);
    assert.equal((await put({ ...enabled, expiresAt: new Date(Date.now() - 10_000).toISOString() })).statusCode, 400);
    assert.equal((await put({ ...enabled, origins: ['https://example.test/path'] })).statusCode, 400);
    assert.equal(await prisma.securityConfiguration.count({ where: { projectId: { in: [main.id, foreign.id] } } }), 0);

    const saved = await put(enabled);
    assert.equal(saved.statusCode, 200, saved.body);
    const expected = { ...enabled, origins: ['https://shop.example.test'] };
    const { updatedAt, ...returned } = saved.json();
    assert.equal(typeof updatedAt, 'string');
    assert.deepEqual(returned, { projectId: main.id, environmentId: mainEnv.id, ...expected });
    assert.equal(saved.headers['cache-control'], 'private, no-store');
    assert.deepEqual((await get(viewer)).json(), saved.json());
    const untouched = (await get(owner, url(main.id, otherMainEnv.id))).json();
    assert.equal(untouched.enabled, false);
    assert.equal(untouched.updatedAt, null);
    const where = { projectId_environmentId: { projectId: main.id, environmentId: mainEnv.id } };
    const record = await prisma.securityConfiguration.findUniqueOrThrow({ where });
    assert.equal(record.updatedById, owner.id);
    assert.equal(record.revision, 1);
    const disabled = await put(draft);
    assert.equal(disabled.statusCode, 200);
    assert.equal(disabled.json().enabled, false);
    assert.equal((await prisma.securityConfiguration.findUniqueOrThrow({ where })).revision, 2);
    assert.deepEqual((await prisma.environment.findUniqueOrThrow({ where: { id: mainEnv.id } })).variables, { DEMO: 'untouched' });

    await assert.rejects(prisma.securityConfiguration.create({ data: { projectId: main.id, environmentId: foreignEnv.id, updatedById: owner.id } }));
    await assert.rejects(prisma.securityConfiguration.create({ data: { projectId: main.id, environmentId: otherMainEnv.id, updatedById: owner.id, enabled: true } }));
    await assert.rejects(prisma.securityConfiguration.update({ where, data: { requestBudget: 201 } }));
    await prisma.projectMember.updateMany({ where: { projectId: main.id, userId: owner.id }, data: { role: 'EDITOR' } });
    assert.equal((await put(enabled)).statusCode, 403);
    assert.equal((await prisma.securityConfiguration.findUniqueOrThrow({ where })).revision, 2);
    assert.equal((await get(owner, url(main.id, 'missing-environment'))).statusCode, 404);
  } finally {
    await app.close();
    // No deletions: the isolated harness owns and disposes of the entire test DB.
    await prisma.$disconnect();
  }
});
