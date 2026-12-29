import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import Fastify, { type HTTPMethods } from 'fastify';
import prisma from '../src/prisma';
import redis from '../src/redis';
import { testQueue } from '../src/queue/queue';
import { prepareRunVariableSnapshot } from '../src/queue/batch-sequencer';
import { channelRoutes } from '../src/routes/channels';
import { dashboardRoutes } from '../src/routes/dashboard';
import { databaseConnectionRoutes } from '../src/routes/database-connections';
import { exportRoutes } from '../src/routes/export';
import { recordingRoutes } from '../src/routes/recordings';
import { RecorderBusyError } from '../src/services/recorder';
import { environmentRoutes } from '../src/routes/environments';
import { projectVariableRoutes } from '../src/routes/project-variables';
import { projectAuthRoutes } from '../src/routes/project-auth';
import { projectRoutes } from '../src/routes/projects';
import { runRoutes } from '../src/routes/runs';
import { scheduleRoutes } from '../src/routes/schedules';
import { sharedBlockRoutes } from '../src/routes/shared-blocks';
import { suiteRoutes } from '../src/routes/suites';
import { testRoutes } from '../src/routes/tests';
import { webhookRoutes } from '../src/routes/webhooks';
import {markHumanSession} from '../src/utils/human-session';

type Principal = { id: string; email: string };
const sampleUrl = 'https://example.test';
const sampleSteps = [{ action: 'goto', value: sampleUrl }, { action: 'assertTitle', expected: 'Fixture' }];

test.after(async () => {
  await testQueue.close();
  redis.disconnect();
  await prisma.$disconnect();
});

async function fixture(t: TestContext) {
  const token = randomUUID();
  const userIds: string[] = [];
  const projectIds: string[] = [];
  const app = Fastify();
  t.after(async () => {
    await app.close();
    if (projectIds.length) await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  });

  async function createUser(label: string, reservedEmail?: string) {
    const row = await prisma.user.create({
      data: { email: reservedEmail ?? 'stage0-' + label + '-' + token + '@example.test', passwordHash: 'synthetic-only' }
    });
    userIds.push(row.id);
    return row;
  }

  async function createProject(label: string) {
    const row = await prisma.project.create({ data: { name: 'Stage0 ' + label + ' ' + token } });
    projectIds.push(row.id);
    return row;
  }

  const [owner, editor, viewer, outsider] = await Promise.all(['owner', 'editor', 'viewer', 'outsider'].map((role) => createUser(role)));
  const [projectA, projectB] = await Promise.all(['A', 'B'].map(createProject));
  await prisma.projectMember.createMany({ data: [
    { projectId: projectA.id, userId: owner.id, email: owner.email, role: 'OWNER' },
    { projectId: projectA.id, userId: editor.id, email: editor.email, role: 'EDITOR' },
    { projectId: projectA.id, userId: viewer.id, email: viewer.email, role: 'VIEWER' },
    { projectId: projectB.id, userId: outsider.id, email: outsider.email, role: 'OWNER' }
  ] });
  const principals = [owner, editor, viewer, outsider];
  app.addHook('preHandler', async (request, reply) => {
    if (request.routeOptions.url === '/webhooks/trigger') return;
    const user = principals.find(({ id }) => id === request.headers['x-stage0-test-principal']);
    if (!user) return reply.status(401).send({ error: 'Unauthorized' });
    request.user = {
      userId: user.id, email: user.email,
      ...(request.headers['x-stage0-test-credential'] === 'apiToken' ? { authMethod: 'apiToken' } : {})
    };
    if(request.headers['x-stage0-test-credential']!=='apiToken')markHumanSession(request);
  });
  const recordId = 'synthetic-recording-id';
  let recordingActive = true;
  await app.register(recordingRoutes, { recorder: {
    startRecording: async () => { throw new RecorderBusyError('Another recording is in progress.'); },
    getRecordingStatus: (id) => recordingActive && id === recordId ? {
      id, status: 'active', projectId: projectA.id, userId: editor.id
    } : null,
    stopRecording: async () => { recordingActive = false; return []; }
  } });
  await app.register(projectRoutes);
  await app.register(databaseConnectionRoutes);
  await app.register(exportRoutes);
  await app.register(channelRoutes);
  await app.register(testRoutes);
  await app.register(dashboardRoutes);
  await app.register(runRoutes);
  await app.register(environmentRoutes);
  await app.register(projectAuthRoutes);
  await app.register(projectVariableRoutes);
  await app.register(scheduleRoutes);
  await app.register(sharedBlockRoutes);
  await app.register(suiteRoutes);
  await app.register(webhookRoutes);

  const as = (user: Principal, method: HTTPMethods, url: string, payload?: Record<string, unknown>, apiToken = false) => app.inject({
    method, url, headers: {
      'x-stage0-test-principal': user.id,
      ...(apiToken ? { 'x-stage0-test-credential': 'apiToken' } : {})
    }, payload
  });
  const checkIn = (projectId: string, name: string) => prisma.test.create({
    data: { name: name + ' ' + token, projectId, url: sampleUrl, steps: sampleSteps }
  });
  const envIn = (projectId: string, name: string) => prisma.environment.create({
    data: { name, projectId, variables: { DEMO: token } }
  });
  return { app, as, owner, editor, viewer, outsider, projectA, projectB, checkIn, envIn, token, createUser, recordId };
}

test('dashboard fails closed for unowned filter and when the same principal loses their last membership', async (t) => {
  const { as, owner, viewer, outsider, projectA, projectB, checkIn, token } = await fixture(t);
  const own = await checkIn(projectA.id, 'Own Check');
  const foreign = await checkIn(projectB.id, 'Foreign Check');
  const runA = await prisma.testRun.create({ data: { testId: own.id, status: 'PASSED' } });
  // Synthetic marker checks metadata as well as chart/count responses, not just status.
  const foreignError = 'Foreign synthetic run failure ' + token;
  const runB = await prisma.testRun.create({ data: { testId: foreign.id, status: 'FAILED', error: foreignError } });

  const dashboardAsOutsider = await as(outsider, 'GET', '/dashboard');
  assert.equal(dashboardAsOutsider.statusCode, 200);
  assert.deepEqual(dashboardAsOutsider.json().recentRuns.map(({ runId }: { runId: string }) => runId), [runB.id]);

  const dashboardAsViewer = await as(viewer, 'GET', '/dashboard');
  assert.equal(dashboardAsViewer.statusCode, 200);
  assert.deepEqual(dashboardAsViewer.json().recentRuns.map(({ runId }: { runId: string }) => runId), [runA.id]);

  const memberA = await prisma.projectMember.findFirstOrThrow({ where: { projectId: projectA.id, userId: viewer.id } });
  const excludedBeforeRevocation = await as(viewer, 'GET', '/dashboard?projectId=' + projectB.id);
  const revoked = await as(owner, 'DELETE', '/projects/' + projectA.id + '/members/' + memberA.id);
  assert.equal(revoked.statusCode, 204);
  const excludedAfterRevocation = await as(viewer, 'GET', '/dashboard');
  for (const response of [excludedBeforeRevocation, excludedAfterRevocation]) {
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json().recentRuns, []);
    assert.deepEqual(response.json().activeIssues, []);
    assert.deepEqual(response.json().chart, []);
    assert.equal(response.json().summary.total, 0);
    assert.ok(!response.body.includes(foreignError));
  }
  assert.equal((await as(viewer, 'GET', '/runs?projectId=' + projectB.id)).json().summary.total, 0);
});

test('check create/change validates project ownership of the default environment and preserves legitimate settings', async (t) => {
  const { as, owner, editor, viewer, outsider, projectA, projectB, envIn } = await fixture(t);
  const [ownEnv, foreignEnv] = await Promise.all([envIn(projectA.id, 'Own fixture'), envIn(projectB.id, 'Other fixture')]);
  const createUrl = '/projects/' + projectA.id + '/tests';
  const base = { name: 'Check with environment', url: sampleUrl, steps: sampleSteps };
  const deniedCreate = await as(editor, 'POST', createUrl, { ...base, environmentId: foreignEnv.id });
  assert.equal(deniedCreate.statusCode, 404);
  assert.equal(await prisma.test.count({ where: { projectId: projectA.id } }), 0);
  assert.equal((await as(viewer, 'POST', createUrl, base)).statusCode, 403);
  const allowed = await as(editor, 'POST', createUrl, { ...base, environmentId: ownEnv.id });
  assert.equal(allowed.statusCode, 201);
  const checkId = allowed.json().id as string;
  const checkUrl = '/tests/' + checkId;
  assert.equal((await as(outsider, 'PATCH', checkUrl, { name: 'Forbidden change' })).statusCode, 403);
  assert.equal((await as(owner, 'PATCH', checkUrl, { environmentId: foreignEnv.id })).statusCode, 404);
  assert.equal((await as(editor, 'PATCH', checkUrl, { name: 'Updated authorized Check' })).json().environmentId, ownEnv.id);
  assert.equal((await as(owner, 'PATCH', checkUrl, { environmentId: null })).json().environmentId, null);
});

test('project membership upsert preserves the last active Owner', async (t) => {
  const { as, owner, editor, projectA } = await fixture(t);
  const membersUrl = '/projects/' + projectA.id + '/members';
  const [before] = await prisma.projectMember.findMany({ where: { projectId: projectA.id, role: 'OWNER' } });
  assert.ok(before);
  const demoteViaUpsert = await as(owner, 'POST', membersUrl, { email: owner.email, role: 'VIEWER' });
  assert.equal(demoteViaUpsert.statusCode, 400);
  const demoteViaUpdate = await as(owner, 'PATCH', membersUrl + '/' + before.id, { role: 'VIEWER' });
  assert.equal(demoteViaUpdate.statusCode, 400);
  assert.equal((await as(owner, 'DELETE', membersUrl + '/' + before.id)).statusCode, 400);
  assert.equal((await prisma.projectMember.findUniqueOrThrow({ where: { id: before.id } })).role, 'OWNER');

  const promote = await as(owner, 'POST', membersUrl, { email: editor.email, role: 'OWNER' });
  assert.equal(promote.statusCode, 201);
  const allowedDemote = await as(owner, 'POST', membersUrl, { email: owner.email, role: 'VIEWER' });
  assert.equal(allowedDemote.statusCode, 201);
  assert.equal((await as(owner, 'GET', membersUrl)).statusCode, 403);
  assert.equal((await as(editor, 'GET', membersUrl)).statusCode, 200);
});

test('project member creation cannot provision a reserved system account', async (t) => {
  const { as, owner, projectA, token, createUser } = await fixture(t);
  const previous = process.env.ADMIN_EMAIL;
  const reservedEmail = 'stage0-admin-' + token + '@example.test';
  process.env.ADMIN_EMAIL = reservedEmail;
  t.after(() => {
    if (previous === undefined) delete process.env.ADMIN_EMAIL;
    else process.env.ADMIN_EMAIL = previous;
  });
  const membersUrl = '/projects/' + projectA.id + '/members';
  const password = randomBytes(24).toString('base64url');
  const deniedAdminCreation = await as(owner, 'POST', membersUrl, { email: reservedEmail, role: 'OWNER', password });
  const untrustedProvision = await prisma.user.findUnique({ where: { email: reservedEmail }, select: { id: true } });
  if (untrustedProvision) await prisma.user.delete({ where: { id: untrustedProvision.id } });
  assert.equal(deniedAdminCreation.statusCode, 403);
  assert.equal(untrustedProvision, null);
  const preprovisioned = await createUser('preprovisioned', reservedEmail);
  const attachAdmin = await as(owner, 'POST', membersUrl, { email: reservedEmail, role: 'OWNER' });
  assert.equal(attachAdmin.statusCode, 201);
  assert.equal(attachAdmin.json().userId, preprovisioned.id);
});

test('signed webhook isolates environment bindings and corrupt legacy rows cannot prepare variables', async (t) => {
  const { app, as, owner, projectA, projectB, checkIn, envIn } = await fixture(t);
  const [ownEnv, foreignEnv] = await Promise.all([envIn(projectA.id, 'Own fixture'), envIn(projectB.id, 'Other fixture')]);
  const check = await checkIn(projectA.id, 'Synthetic no-execution Check');
  // Data-driven checks without a specified case record the expected failure, with no background execution.
  await prisma.test.update({
    where: { id: check.id },
    data: { testData: [{ name: 'One enabled case', enabled: true, variables: { EXAMPLE: 'synthetic' } }] }
  });
  const previous = process.env.WEBHOOK_SECRET;
  const secret = randomBytes(32).toString('hex');
  process.env.WEBHOOK_SECRET = secret;
  t.after(() => {
    if (previous === undefined) delete process.env.WEBHOOK_SECRET;
    else process.env.WEBHOOK_SECRET = previous;
  });
  function trigger(payload: Record<string, unknown>) {
    const signature = createHmac('sha256', secret).update(JSON.stringify(payload)).digest('hex');
    return app.inject({ method: 'POST', url: '/webhooks/trigger', payload, headers: { 'x-wrighttest-secret': 'sha256=' + signature } });
  }

  assert.equal((await trigger({ testId: check.id, environmentId: foreignEnv.id })).statusCode, 404);
  assert.equal((await trigger({ projectId: projectA.id, environmentId: foreignEnv.id })).statusCode, 404);
  assert.equal((await trigger({ testId: check.id, projectId: projectB.id })).statusCode, 404);
  assert.equal(await prisma.testRun.count({ where: { testId: check.id } }), 0);
  const accepted = await trigger({ testId: check.id, projectId: projectA.id, environmentId: ownEnv.id });
  assert.equal(accepted.statusCode, 202);
  assert.equal((await prisma.testRun.findUniqueOrThrow({ where: { id: accepted.json().jobs[0].testRunId } })).environmentId, ownEnv.id);

  const legacy = await prisma.testRun.create({ data: { testId: check.id, environmentId: foreignEnv.id } });
  await assert.rejects(prepareRunVariableSnapshot(legacy.id), /Environment not found in this project/);
  const untouched = await prisma.testRun.findUniqueOrThrow({ where: { id: legacy.id } });
  assert.equal(untouched.variablesSnapshot, null);
  assert.equal(untouched.stepsSnapshot, null);
  const marker = 'legacy foreign environment value';
  await prisma.testRun.update({ where: { id: legacy.id }, data: { status: 'FAILED', error: marker } });
  const dashboard = await as(owner, 'GET', '/dashboard');
  const history = await as(owner, 'GET', '/runs');
  for (const response of [dashboard, history]) {
    assert.equal(response.statusCode, 200);
    assert.ok(!response.body.includes(marker));
    assert.ok(!response.body.includes(foreignEnv.id));
  }
});

test('privileged API routes honor current roles and bound synthetic project resources', async (t) => {
  const { as, owner, editor, viewer, outsider, projectA, projectB, checkIn, envIn } = await fixture(t);
  const [own, foreign, envA, envB] = await Promise.all([
    checkIn(projectA.id, 'Own'), checkIn(projectB.id, 'Foreign'),
    envIn(projectA.id, 'Own'), envIn(projectB.id, 'Foreign')
  ]);
  const run = await prisma.testRun.create({ data: { testId: own.id, status: 'PASSED' } });
  const schedule = await prisma.schedule.create({ data: {
    name: 'Isolated disabled schedule', projectId: projectA.id, testId: own.id, environmentId: envA.id,
    cron: '0 0 1 1 *', enabled: false
  } });
  const suite = await prisma.suite.create({ data: { name: 'Own suite', projectId: projectA.id, testIds: [own.id] } });
  const membersUrl = '/projects/' + projectA.id + '/members';
  const readRoutes = ['/tests/' + own.id, '/runs/' + run.id, '/schedules/' + schedule.id + '/history',
    '/projects/' + projectA.id + '/suites', '/projects/' + projectA.id + '/environments', '/projects/' + projectA.id + '/authentication'];
  for (const route of readRoutes) {
    assert.equal((await as(viewer, 'GET', route)).statusCode, 200, route);
    assert.equal((await as(outsider, 'GET', route)).statusCode, 403, route);
  }
  assert.equal((await as(outsider, 'GET', '/projects/' + projectA.id + '/variables')).statusCode, 403);
  assert.equal((await as(viewer, 'PATCH', '/environments/' + envA.id, { name: 'Forbidden' })).statusCode, 403);
  assert.equal((await as(viewer, 'POST', '/tests/' + own.id + '/run', {})).statusCode, 403);
  assert.equal((await as(editor, 'PATCH', '/suites/' + suite.id, { testIds: [foreign.id] })).statusCode, 400);
  assert.equal((await as(editor, 'PATCH', '/schedules/' + schedule.id, { environmentId: envB.id })).statusCode, 404);
  assert.equal((await as(editor, 'PUT', '/projects/' + projectA.id + '/authentication/' + envB.id, {
    authCheckId: own.id, enabled: true
  })).statusCode, 404);
  const profile = await as(editor, 'PUT', '/projects/' + projectA.id + '/authentication/' + envA.id, {
    authCheckId: own.id, enabled: true
  });
  assert.equal(profile.statusCode, 200);
  assert.ok(!Object.hasOwn(profile.json(), 'storageKey'));
  assert.equal((await as(editor, 'PATCH', '/environments/' + envA.id, { name: 'Editor allowed' })).statusCode, 200);

  const editorMember = await prisma.projectMember.findFirstOrThrow({ where: { projectId: projectA.id, userId: editor.id } });
  assert.equal((await as(owner, 'PATCH', membersUrl + '/' + editorMember.id, { role: 'VIEWER' })).statusCode, 200);
  assert.equal((await as(editor, 'GET', '/tests/' + own.id)).statusCode, 200);
  assert.equal((await as(editor, 'PATCH', '/environments/' + envA.id, { name: 'Not after change' })).statusCode, 403);
  assert.equal((await as(owner, 'DELETE', membersUrl + '/' + editorMember.id)).statusCode, 204);
  assert.equal((await as(editor, 'GET', '/runs/' + run.id)).statusCode, 403);
});

test('testing a stored notification channel requires a verified project Owner and explicit approved destination before dispatch', async (t) => {
  const { as, owner, editor, viewer, outsider, projectA } = await fixture(t);
  // Unsupported fixture type guarantees no notification can be sent, even on the pre-fix route.
  const channel = await prisma.notificationChannel.create({
    data: { name: 'No-network fixture', type: 'stage0-fixture', config: {}, projectId: projectA.id }
  });
  const url = '/channels/' + channel.id + '/test';
  assert.equal((await as(outsider, 'POST', url, {confirm:true})).statusCode, 403);
  assert.equal((await as(viewer, 'POST', url, {confirm:true})).statusCode, 403);
  assert.equal((await as(editor, 'POST', url, {confirm:true})).statusCode, 403);
  assert.equal((await as(owner, 'POST', url)).statusCode, 409);
  assert.equal((await as(owner, 'POST', url, {confirm:true})).statusCode, 409);
  assert.equal((await prisma.notificationChannel.findUniqueOrThrow({ where: { id: channel.id } })).lastTestAt, null);
});

test('schedule readers receive environment identity only, never its variables', async (t) => {
  const { as, owner, editor, viewer, outsider, projectA, checkIn, envIn } = await fixture(t);
  const own = await checkIn(projectA.id, 'Scheduled');
  const env = await envIn(projectA.id, 'Scheduled environment');
  const schedule = await prisma.schedule.create({ data: {
    name: 'Isolated schedule identity', projectId: projectA.id, testId: own.id, environmentId: env.id,
    cron: '0 0 1 1 *', enabled: false
  } });
  const url = '/projects/' + projectA.id + '/schedules';
  for (const role of [owner, editor, viewer]) {
    const response = await as(role, 'GET', url);
    assert.equal(response.statusCode, 200);
    const listed = response.json().find(({ id }: { id: string }) => id === schedule.id);
    assert.deepEqual(listed?.environment, { id: env.id, name: env.name });
    assert.ok(!Object.hasOwn(listed.environment, 'variables'));
    assert.equal(listed.test.id, own.id);
    assert.equal(listed.test.stepCount, sampleSteps.length);
    assert.ok(!Object.hasOwn(listed.test, 'steps'));
  }
  assert.equal((await as(outsider, 'GET', url)).statusCode, 403);
});


test('concurrent changes by separate Owners cannot leave their project ownerless', async (t) => {
  const { as, owner, editor, projectA } = await fixture(t);
  const membersUrl = '/projects/' + projectA.id + '/members';
  const promoted = await as(owner, 'POST', membersUrl, { email: editor.email, role: 'OWNER' });
  assert.equal(promoted.statusCode, 201);
  const ownerMember = await prisma.projectMember.findFirstOrThrow({ where: { userId: owner.id, projectId: projectA.id } });
  const results = await Promise.all([
    as(owner, 'PATCH', membersUrl + '/' + ownerMember.id, { role: 'VIEWER' }),
    as(editor, 'DELETE', membersUrl + '/' + promoted.json().id)
  ]);
  assert.equal(results.filter((response) => [200, 204].includes(response.statusCode)).length, 1);
  assert.equal(results.filter((response) => [400, 409].includes(response.statusCode)).length, 1);
  assert.equal(await prisma.projectMember.count({ where: { projectId: projectA.id, role: 'OWNER', status: 'ACTIVE' } }), 1);
});

test('API-token credentials cannot mutate project membership or saved authentication', async (t) => {
  const { as, owner, editor, viewer, projectA, checkIn, envIn } = await fixture(t);
  const [check, env, viewerMember] = await Promise.all([
    checkIn(projectA.id, 'Auth Check'), envIn(projectA.id, 'Env'), prisma.projectMember.findFirstOrThrow({
      where: { userId: viewer.id, projectId: projectA.id }
    })
  ]);
  const membersUrl = '/projects/' + projectA.id + '/members';
  const memberUrl = membersUrl + '/' + viewerMember.id;
  const authUrl = '/projects/' + projectA.id + '/authentication';
  const profileUrl = authUrl + '/' + env.id;
  const config = { authCheckId: check.id, enabled: true };
  assert.equal((await as(owner, 'GET', membersUrl, undefined, true)).statusCode, 200);
  assert.equal((await as(editor, 'GET', authUrl, undefined, true)).statusCode, 200);
  assert.equal((await as(owner, 'POST', membersUrl, { email: viewer.email, role: 'OWNER' }, true)).statusCode, 403);
  assert.equal((await as(owner, 'PATCH', memberUrl, { role: 'OWNER' }, true)).statusCode, 403);
  assert.equal((await as(owner, 'DELETE', memberUrl, undefined, true)).statusCode, 403);
  assert.equal((await prisma.projectMember.findUniqueOrThrow({ where: { id: viewerMember.id } })).role, 'VIEWER');
  assert.equal((await as(editor, 'PUT', profileUrl, config, true)).statusCode, 403);
  assert.equal(await prisma.projectAuthState.count({ where: { projectId: projectA.id } }), 0);
  assert.equal((await as(editor, 'PUT', profileUrl, config)).statusCode, 200);
  assert.equal((await as(editor, 'POST', profileUrl + '/refresh', undefined, true)).statusCode, 403);
  assert.equal((await as(editor, 'DELETE', profileUrl, undefined, true)).statusCode, 403);
  assert.equal(await prisma.projectAuthState.count({ where: { projectId: projectA.id } }), 1);
  assert.equal((await as(editor, 'DELETE', profileUrl)).statusCode, 204);
});

test('Viewer and API-token definition responses keep safe metadata and hide credential literals', async (t) => {
  const { as, owner, editor, viewer, outsider, projectA, token } = await fixture(t);
  const secret = 'stage0-marker-' + token;
  const steps = [
    { action: 'fill', selector: '#password', value: secret },
    { action: 'fill', selector: '#country', value: 'public-fixture' },
  ];
  const check = await prisma.test.create({ data: {
    name: 'Redaction Check', projectId: projectA.id, url: sampleUrl, steps,
    testData: [{
      name: 'Case', enabled: true,
      variables: { DEMO_PASSWORD: { kind: 'literal', value: secret }, CITY: 'public-fixture' }
    }]
  } });
  const block = await prisma.sharedBlock.create({ data: {
    name: 'Redaction Shared Block', projectId: projectA.id, steps
  } });
  const projectUrl = '/projects/' + projectA.id;
  const routes = [projectUrl, projectUrl + '/tests', '/tests/' + check.id, projectUrl + '/shared-blocks', '/shared-blocks/' + block.id];
  for (const route of routes) {
    for (const [principal, apiToken] of [[viewer, false], [owner, true]] as const) {
      const response = await as(principal, 'GET', route, undefined, apiToken);
      assert.equal(response.statusCode, 200, route);
      assert.ok(!response.body.includes(secret), route);
      assert.ok(response.body.includes('public-fixture'), route);
    }
    const editable = await as(editor, 'GET', route);
    assert.equal(editable.statusCode, 200, route);
    assert.ok(editable.body.includes(secret), route);
    assert.equal((await as(outsider, 'GET', route)).statusCode, 403, route);
  }
  for (const [route, name] of [['/tests/' + check.id, 'Renamed Check'], ['/shared-blocks/' + block.id, 'Renamed Shared Block']]) {
    const response = await as(owner, 'PATCH', route, { name }, true);
    assert.equal(response.statusCode, 200, route);
    assert.ok(!response.body.includes(secret), route);
    assert.ok(response.body.includes('public-fixture'), route);
  }
  assert.equal((await prisma.test.findUniqueOrThrow({ where: { id: check.id } })).name, 'Renamed Check');
  assert.ok(JSON.stringify((await prisma.sharedBlock.findUniqueOrThrow({ where: { id: block.id } })).steps).includes(secret));
});


test('API-token environment and notification metadata never echoes stored credentials', async (t) => {
  const { as, editor, viewer, projectA, envIn, token } = await fixture(t);
  const env = await envIn(projectA.id, 'Protected environment');
  const channel = await prisma.notificationChannel.create({ data: {
    name: 'Protected notification channel', projectId: projectA.id,
    type: 'telegram', config: { botToken: token, chatId: '01234' }
  } });
  const envList = '/projects/' + projectA.id + '/environments';
  const channelList = '/projects/' + projectA.id + '/channels';
  for (const list of [envList, channelList]) {
    const apiTokenList = await as(editor, 'GET', list, undefined, true);
    assert.equal(apiTokenList.statusCode, 200);
    assert.ok(!apiTokenList.body.includes(token));
    assert.ok(!(await as(viewer, 'GET', list)).body.includes(token));
    const humanEditor=await as(editor, 'GET', list);
    assert.equal(humanEditor.statusCode,200);
    assert.equal(humanEditor.body.includes(token),list===envList,'notification credentials are masked even for human Editor');
  }
  const envUrl = '/environments/' + env.id;
  const channelUrl = '/channels/' + channel.id;
  for (const url of [envUrl, channelUrl]) {
    const rename = await as(editor, 'PATCH', url, { name: 'Safe renamed metadata' }, true);
    assert.equal(rename.statusCode,url===envUrl?200:403);
    assert.ok(!rename.body.includes(token));
    assert.equal((await as(editor, 'DELETE', url, undefined, true)).statusCode, 403);
  }
  assert.equal((await as(editor, 'POST', envList, { name: 'Token env without values', variables: {} }, true)).statusCode, 201);
  assert.equal((await as(editor, 'POST', envList, { name: 'Token env with values', variables: { DEMO: token } }, true)).statusCode, 403);
  assert.equal((await as(editor, 'PATCH', envUrl, { variables: {} }, true)).statusCode, 403);
  assert.equal((await as(editor, 'POST', channelList, { type: 'telegram', name: 'Token channel', config: { botToken: token, chatId: '123' } }, true)).statusCode, 403);
  assert.equal((await as(editor, 'PATCH', channelUrl, { config: { botToken: token, chatId: '123' } }, true)).statusCode, 403);
  assert.equal((await as(editor, 'POST', channelUrl + '/test', undefined, true)).statusCode, 403);
  assert.equal((await as(editor, 'POST', channelList + '/test', { type: 'telegram', name: 'Token draft', config: { botToken: token, chatId: '123' } }, true)).statusCode, 403);
});

test('API tokens use connection metadata but cannot configure credentials or download raw Check exports', async (t) => {
  const previousKey = process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY;
  process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY = randomBytes(32).toString('hex');
  t.after(() => {
    if (previousKey === undefined) delete process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY;
    else process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY = previousKey;
  });
  const { as, editor, viewer, projectA, token } = await fixture(t);
  const connections = '/projects/' + projectA.id + '/connections';
  const payload = {
    name: 'Unused synthetic connection', provider: 'POSTGRESQL', host: '127.0.0.1',
    port: 43219, database: 'synthetic_unused', username: 'test', password: token
  };
  assert.equal((await as(editor, 'POST', connections, payload, true)).statusCode, 403);
  const created = await as(editor, 'POST', connections, payload);
  assert.equal(created.statusCode, 201);
  const connectionUrl = '/connections/' + created.json().id;
  const tokenMetadata = await as(editor, 'GET', connectionUrl, undefined, true);
  assert.equal(tokenMetadata.statusCode, 200);
  assert.ok(!tokenMetadata.body.includes(token));
  assert.ok(!Object.hasOwn(tokenMetadata.json(), 'encryptedCredentials'));
  assert.equal((await as(editor, 'PATCH', connectionUrl, { password: 'forbidden' }, true)).statusCode, 403);
  assert.equal((await as(editor, 'DELETE', connectionUrl, undefined, true)).statusCode, 403);
  assert.equal((await as(editor, 'PATCH', connectionUrl, { name: 'Human rename' })).statusCode, 200);
  assert.equal((await as(editor, 'DELETE', connectionUrl)).statusCode, 204);

  const check = await prisma.test.create({ data: {
    name: 'Export fixture', projectId: projectA.id, url: sampleUrl,
    steps: [{ action: 'fill', selector: '#password', value: token }]
  } });
  for (const [method, url] of [
    ['GET', '/tests/' + check.id + '/export'],
    ['POST', '/tests/' + check.id + '/export-project'],
    ['POST', '/checks/' + check.id + '/export-project'],
  ] as const) {
    assert.equal((await as(editor, method, url, undefined, true)).statusCode, 403, url);
    assert.equal((await as(viewer, method, url)).statusCode, 403, url);
    const exported = await as(editor, method, url);
    assert.equal(exported.statusCode, 200, url);
    assert.match(exported.headers['content-disposition'] ?? '', /^attachment;/);
  }
});

test('recorder status and stop belong to their creator and still require an active project role', async (t) => {
  const { as, owner, editor, outsider, projectA, recordId } = await fixture(t);
  const context = '/recordings/' + recordId;
  assert.equal((await as(owner, 'GET', context)).statusCode, 404);
  assert.equal((await as(owner, 'POST', context + '/stop')).statusCode, 404);
  assert.equal((await as(outsider, 'POST', context + '/stop')).statusCode, 404);
  assert.deepEqual((await as(editor, 'GET', context)).json(), { id: recordId, status: 'active' });
  assert.equal((await as(editor, 'POST', '/recordings/start', { projectId: projectA.id, url: sampleUrl })).statusCode, 409);
  const membership = await prisma.projectMember.findFirstOrThrow({ where: { projectId: projectA.id, userId: editor.id } });
  const roleUrl = '/projects/' + projectA.id + '/members/' + membership.id;
  assert.equal((await as(owner, 'PATCH', roleUrl, { role: 'VIEWER' })).statusCode, 200);
  assert.equal((await as(editor, 'GET', context)).statusCode, 403);
  assert.equal((await as(editor, 'POST', context + '/stop')).statusCode, 403);
  assert.equal((await as(owner, 'PATCH', roleUrl, { role: 'EDITOR' })).statusCode, 200);
  assert.deepEqual((await as(editor, 'POST', context + '/stop')).json(), { steps: [] });
  assert.equal((await as(editor, 'GET', context)).statusCode, 404);
});

test('GA historical foreign Run and batch metadata remain quarantined across list routes', async (t) => {
  const { as, owner, viewer, outsider, projectA, projectB, checkIn, envIn } = await fixture(t);
  const [check, ownEnv, foreignEnv] = await Promise.all([checkIn(projectA.id, 'Historical owned Check'), envIn(projectA.id, 'Own environment'), envIn(projectB.id, 'Foreign historical environment')]);
  const canary='wtc_'+'T'.repeat(42)+'-', foreignDiagnostic='historical foreign diagnostic '+canary;
  const badBatch=await prisma.testRunBatch.create({data:{testId:check.id,environmentId:foreignEnv.id,status:'FAILED',totalCases:1,completedCases:1,failedCases:1}});
  const bad=await prisma.testRun.create({data:{testId:check.id,environmentId:foreignEnv.id,batchId:badBatch.id,batchOrder:0,status:'FAILED',dataCaseName:canary,error:foreignDiagnostic}});
  const goodBatch=await prisma.testRunBatch.create({data:{testId:check.id,environmentId:ownEnv.id,status:'FAILED',totalCases:1,completedCases:1,failedCases:1}});
  const good=await prisma.testRun.create({data:{testId:check.id,environmentId:ownEnv.id,batchId:goodBatch.id,batchOrder:0,status:'FAILED',dataCaseName:'Fixture case '+canary,error:'Ordinary diagnostic '+canary}});
  const foreignCheck=await checkIn(projectB.id,'Foreign historical child');const foreignChild=await prisma.testRun.create({data:{testId:foreignCheck.id,environmentId:foreignEnv.id,batchId:goodBatch.id,batchOrder:1,status:'FAILED',error:'foreign child marker'}});
  for(const principal of [owner,viewer]){
    const list=await as(principal,'GET','/tests/'+check.id+'/runs');assert.equal(list.statusCode,200);assert(!list.body.includes(foreignEnv.id));assert(!list.body.includes(canary));assert(!list.body.includes('historical foreign diagnostic'));
    const rows=list.json();assert.equal(rows.find((x:any)=>x.id===bad.id).environmentId,null);assert.equal(rows.find((x:any)=>x.id===bad.id).error,null);assert.equal(rows.find((x:any)=>x.id===good.id).environmentId,ownEnv.id);
    const batch=await as(principal,'GET','/run-batches/'+badBatch.id);assert.equal(batch.statusCode,200);assert.equal(batch.json().environment,null);assert(!batch.body.includes(foreignEnv.id));assert(!batch.body.includes(foreignEnv.name));assert(!batch.body.includes(canary));assert(!batch.body.includes('historical foreign diagnostic'));
    const ownBatch=await as(principal,'GET','/run-batches/'+goodBatch.id);assert.equal(ownBatch.statusCode,200);assert.equal(ownBatch.json().environment.id,ownEnv.id);assert(!ownBatch.body.includes(canary));assert(!ownBatch.body.includes(foreignChild.id));assert(!ownBatch.body.includes('foreign child marker'));if(principal.id===viewer.id){assert.equal(ownBatch.json().runs[0].error,null);assert.equal(rows.find((x:any)=>x.id===good.id).error,null);}else assert(ownBatch.body.includes('Ordinary diagnostic'));
  }
  for(const url of ['/run-batches/'+goodBatch.id,'/tests/'+check.id+'/runs']){const res=await as(owner,'GET',url,undefined,true);assert.equal(res.statusCode,200);assert(!res.body.includes(canary));assert(!res.body.includes('Ordinary diagnostic'));}
  assert.equal((await as(outsider,'GET','/run-batches/'+badBatch.id)).statusCode,403);assert.equal((await as(outsider,'GET','/tests/'+check.id+'/runs')).statusCode,403);
});

test('GA historical foreign Run schedule and suite projections deny malformed linked rows', async(t)=>{
 const {as,owner,viewer,outsider,projectA,projectB,checkIn,envIn}=await fixture(t);const [own,foreign,envA,envB]=await Promise.all([checkIn(projectA.id,'Owned QA'),checkIn(projectB.id,'Foreign secret check'),envIn(projectA.id,'Owned environment'),envIn(projectB.id,'Foreign environment')]);
 const canary='wtc_'+'S'.repeat(43),foreignMarker='Foreign historical child diagnostic';
 const foreignSuite=await prisma.suite.create({data:{projectId:projectB.id,name:'Foreign suite label',testIds:[foreign.id]}});const schedule=await prisma.schedule.create({data:{projectId:projectA.id,name:'Owned schedule',testId:own.id,suiteId:foreignSuite.id,environmentId:envA.id,cron:'0 0 1 1 *',enabled:false}});
 const suite=await prisma.suiteRun.create({data:{projectId:projectA.id,suiteName:'Owned suite snapshot',environmentId:envA.id,executionMode:'INDEPENDENT',status:'FAILED',configSnapshot:{orderedTestIds:[own.id,foreign.id],mappings:[{sourceTestId:foreign.id,outputVariable:'FOREIGN',targetTestId:own.id,targetVariable:'INPUT',required:true}],dataCaseIndexes:{[foreign.id]:0}},outputMetadata:[{sourceTestId:foreign.id,targetTestId:own.id,outputVariable:'FOREIGN',targetVariable:'INPUT',type:'string',secret:false,value:canary}],error:'Ordinary suite '+canary}});
 const ownRun=await prisma.testRun.create({data:{testId:own.id,environmentId:envA.id,scheduleId:schedule.id,suiteRunId:suite.id,suiteOrder:0,status:'FAILED',error:'Ordinary run '+canary}});const foreignRun=await prisma.testRun.create({data:{testId:foreign.id,environmentId:envB.id,scheduleId:schedule.id,suiteRunId:suite.id,suiteOrder:1,status:'FAILED',error:foreignMarker}});
 for(const actor of [owner,viewer]){for(const url of ['/schedules/'+schedule.id+'/history','/suite-runs/'+suite.id]){const result=await as(actor,'GET',url);assert.equal(result.statusCode,200);for(const marker of [foreign.id,foreign.name,foreignRun.id,envB.id,foreignMarker,canary,foreignSuite.name])assert(!result.body.includes(marker));assert(result.body.includes(ownRun.id));if(actor.id===viewer.id)assert(!result.body.includes('Ordinary run'));}}
 const api=await as(owner,'GET','/suite-runs/'+suite.id,undefined,true);assert.equal(api.statusCode,200);assert(!api.body.includes('Ordinary run'));assert(!api.body.includes(canary));assert.equal((await as(outsider,'GET','/suite-runs/'+suite.id)).statusCode,403);assert.equal((await as(outsider,'GET','/schedules/'+schedule.id+'/history')).statusCode,403);
});
