import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { Writable } from 'node:stream';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Fastify from 'fastify';
import fastifyJwt from '@fastify/jwt';
import prisma from '../src/prisma';
import { serializeRequestForLog } from '../src/utils/request-logging';
import { encryptRunVariablesSnapshot } from '../src/services/project-variable-crypto';
import { inspectArtifact, sealOrdinaryArtifact, validationArtifactFilename } from '../src/services/artifact-provenance';

const ticketUrl = (token: string) => `/api/artifacts?ticket=${encodeURIComponent(token)}`;

test('Run detail isolates project and role data; only web sessions receive revocable artifact links', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'wrighttest-artifact-security-'));
  const screenshotsDir = path.join(temp, 'screenshots');
  const tracesDir = path.join(temp, 'traces');
  const prevScreenshots = process.env.SCREENSHOTS_DIR;
  const prevTraces = process.env.TRACES_DIR;
  const prevKey = process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY;
  process.env.SCREENSHOTS_DIR = screenshotsDir;
  process.env.TRACES_DIR = tracesDir;
  process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY = '9'.repeat(64);
  await Promise.all([mkdir(screenshotsDir), mkdir(tracesDir)]);
  await Promise.all([
    writeFile(path.join(screenshotsDir, 'fixture.png'), 'synthetic image content'),
    writeFile(path.join(tracesDir, 'fixture.zip'), 'synthetic trace content'),
    writeFile(path.join(screenshotsDir, 'unmarked.png'), 'synthetic archived image'),
    writeFile(path.join(tracesDir, 'unmarked.zip'), 'synthetic archived trace')
  ]);

  const { runRoutes } = await import('../src/routes/runs');
  const { testQueue } = await import('../src/queue/queue');
  const { default: redis } = await import('../src/redis');
  const mark = randomUUID();
  const projects: string[] = [];
  const users: string[] = [];
  let logs = '';
  const stream = new Writable({ write(chunk, _encoding, done) { logs += chunk.toString(); done(); } });
  const app = Fastify({ logger: { serializers: { req: serializeRequestForLog }, stream } });
  await app.register(fastifyJwt, { secret: 'isolated-artifact-security-test-key' });

  try {
    const [mainProject, otherProject] = await Promise.all(['A', 'B'].map((name) =>
      prisma.project.create({ data: { name: `Artifact ${name} ${mark}` } })
    ));
    projects.push(mainProject.id, otherProject.id);
    const [owner, viewer, foreign] = await Promise.all(['owner', 'viewer', 'foreign'].map((name) =>
      prisma.user.create({ data: { email: `${name}-${mark}@example.test`, passwordHash: 'not-used' } })
    ));
    users.push(owner.id, viewer.id, foreign.id);
    await prisma.projectMember.createMany({ data: [
      { projectId: mainProject.id, userId: owner.id, email: owner.email, role: 'OWNER', status: 'ACTIVE' },
      { projectId: mainProject.id, userId: viewer.id, email: viewer.email, role: 'VIEWER', status: 'ACTIVE' },
      { projectId: otherProject.id, userId: owner.id, email: owner.email, role: 'OWNER', status: 'ACTIVE' },
      { projectId: otherProject.id, userId: foreign.id, email: foreign.email, role: 'OWNER', status: 'ACTIVE' }
    ] });
    const mainEnv = await prisma.environment.create({ data: {
      projectId: mainProject.id, name: 'Sandbox A', variables: { NEUTRAL: 'synthetic-neutral-environment-value', PASSWORD: 'synthetic-password-variable' }
    } });
    const otherEnv = await prisma.environment.create({ data: {
      projectId: otherProject.id, name: 'Sandbox B', variables: { NEUTRAL: 'synthetic-foreign-environment-value' }
    } });
    const check = await prisma.test.create({ data: {
      projectId: mainProject.id, name: 'Artifact check', url: 'https://example.test', useProjectAuthentication: false,
      steps: [{ action: 'goto', value: 'https://example.test' }]
    } });
    const run = await prisma.testRun.create({ data: {
      testId: check.id, status: 'PASSED', tracePath: 'fixture.zip', screenshots: ['unmarked.png', 'fixture.png'],
      stepResults: [
        { index: 0, action: 'goto', status: 'passed', screenshot: 'unmarked.png' },
        { index: 1, action: 'assertTitle', status: 'passed', screenshot: 'fixture.png' }
      ]
    } });
    const legacy = await prisma.testRun.create({ data: {
      testId: check.id, status: 'PASSED', tracePath: 'unmarked.zip', screenshots: ['unmarked.png'],
      stepResults: [{ index: 0, action: 'goto', status: 'passed', screenshot: 'unmarked.png' }]
    } });
    const traceScope = { projectId: mainProject.id, runId: run.id, kind: 'trace' as const, filename: 'fixture.zip' };
    const screenScope = { projectId: mainProject.id, runId: run.id, kind: 'screenshot' as const, index: 1, filename: 'fixture.png' };
    assert.equal(await sealOrdinaryArtifact(tracesDir, traceScope), true);
    assert.equal(await sealOrdinaryArtifact(screenshotsDir, screenScope), true);
    const traceProof = await inspectArtifact(tracesDir, traceScope);
    assert.equal(traceProof.status, 'verified');
    if (traceProof.status !== 'verified') return;
    const screenProof = await inspectArtifact(screenshotsDir, screenScope);
    assert.equal(screenProof.status, 'verified');
    if (screenProof.status !== 'verified') return;
    const validationId = randomUUID();
    const validationFilename = validationArtifactFilename(validationId);
    await writeFile(path.join(tracesDir, validationFilename), 'synthetic validation trace');
    const validationScope = { projectId: mainProject.id, userId: owner.id, kind: 'validationTrace' as const, validationId, filename: validationFilename };
    assert.equal(await sealOrdinaryArtifact(tracesDir, validationScope), true);
    const validationProof = await inspectArtifact(tracesDir, validationScope);
    assert.equal(validationProof.status, 'verified');
    if (validationProof.status !== 'verified') return;

    const privateRun = await prisma.testRun.create({ data: {
      testId: check.id, status: 'FAILED', environmentId: mainEnv.id,
      tracePath: 'fixture.zip', screenshots: ['fixture.png'],
      variablesSnapshot: encryptRunVariablesSnapshot({
        projectVariables: { NEUTRAL_PROJECT: 'synthetic-neutral-project-value', CUSTOM: 'synthetic-custom-secret' },
        environmentVariables: { NEUTRAL: 'synthetic-neutral-environment-value' },
        testDataVariables: { ALIAS: 'synthetic-neutral-environment-value' },
        sources: { ALIAS: 'environment' },
        secretNames: ['CUSTOM']
      }),
      runInputsSnapshot: 'synthetic-private-execution-snapshot',
      dataCaseVariables: { ALIAS: 'synthetic-neutral-environment-value' },
      error: 'Could not use synthetic-neutral-environment-value or synthetic-custom-secret',
      stepResults: [{ index: 0, action: 'captureValue', status: 'passed', screenshot: 'fixture.png',
        captured: { variableName: 'CUSTOM', secret: true, value: 'synthetic-custom-secret' } }]
    } });
    const badRun = await prisma.testRun.create({ data: {
      testId: check.id, status: 'PASSED', environmentId: otherEnv.id, tracePath: 'fixture.zip', screenshots: ['fixture.png'],
      error: 'synthetic-foreign-environment-value',
      variablesSnapshot: encryptRunVariablesSnapshot({ environmentVariables: { NEUTRAL: 'synthetic-foreign-environment-value' } }),
      stepResults: [{ index: 0, target: 'synthetic-foreign-environment-value' }]
    } });
    const oldAuthRun = await prisma.testRun.create({ data: {
      testId: check.id, status: 'PASSED', runMode: 'AUTH_REFRESH', tracePath: 'fixture.zip', screenshots: ['fixture.png']
    } });

    app.addHook('preHandler', async (request) => {
      const fixture = request.headers['x-fixture-user'];
      const user = fixture === 'viewer' ? viewer : fixture === 'foreign' ? foreign : owner;
      if (fixture) request.user = { userId: user.id, email: user.email, ...(fixture === 'token' ? { authMethod: 'apiToken' } : {}) };
    });
    await app.register(runRoutes);
    const getRun = (id: string, fixture: string) => app.inject({ method: 'GET', url: `/runs/${id}`, headers: { 'x-fixture-user': fixture } });

    const ownerResult = await getRun(privateRun.id, 'owner');
    assert.equal(ownerResult.statusCode, 200);
    assert.match(ownerResult.body, /synthetic-neutral-environment-value/);
    assert.doesNotMatch(ownerResult.body, /synthetic-password-variable|synthetic-custom-secret|synthetic-private-execution-snapshot/);
    assert.equal(ownerResult.json().runInputsSnapshot, undefined);
    assert.equal(ownerResult.json().trace.available, false);

    const viewerResult = await getRun(privateRun.id, 'viewer');
    assert.equal(viewerResult.statusCode, 200);
    assert.doesNotMatch(viewerResult.body, /synthetic-neutral-(environment|project)-value|synthetic-custom-secret|synthetic-password-variable|ticket=/);
    assert.equal(viewerResult.json().variableSnapshot.find((field: { name: string }) => field.name === 'NEUTRAL').value, undefined);
    assert.equal(viewerResult.json().environment.variables.NEUTRAL, '••••••');

    const tokenResult = await getRun(run.id, 'token');
    assert.equal(tokenResult.statusCode, 200);
    assert.equal(tokenResult.json().trace.available, true);
    assert.equal(tokenResult.json().screenshotCount, 1);
    assert.equal(tokenResult.json().artifactStatus, 'quarantined');
    assert.doesNotMatch(tokenResult.body, /ticket=|(?:fixture|unmarked)\.(zip|png)|synthetic archived image/);
    assert.equal((await getRun(run.id, 'foreign')).statusCode, 403);

    const quarantined = await getRun(badRun.id, 'owner');
    assert.equal(quarantined.statusCode, 200);
    assert.equal(quarantined.json().environment, null);
    assert.deepEqual(quarantined.json().stepResults, []);
    assert.doesNotMatch(quarantined.body, /synthetic-foreign-environment-value|ticket=/);

    const ui = await getRun(run.id, 'owner');
    const payload = ui.json();
    assert.equal(ui.statusCode, 200);
    assert.equal(payload.trace.available, true);
    assert.equal(payload.artifactStatus, 'quarantined');
    assert.equal(payload.quarantinedArtifactCount, 1);
    assert.equal(payload.screenshotUnavailableReason, 'ARTIFACT_QUARANTINED');
    assert.equal(payload.stepResults[0].screenshot, null);
    assert.equal(payload.stepResults[1].screenshot, payload.screenshots[0]);
    assert.match(payload.trace.downloadUrl, /^\/api\/artifacts\?ticket=/);
    const screenshot = await app.inject({ method: 'GET', url: payload.screenshots[0] });
    assert.equal(screenshot.statusCode, 200);
    assert.equal(screenshot.headers['cache-control'], 'private, no-store');
    assert.equal(screenshot.headers['referrer-policy'], 'no-referrer');
    const trace = await app.inject({ method: 'GET', url: payload.trace.downloadUrl, headers: { range: 'bytes=0-8' } });
    assert.equal(trace.statusCode, 206);
    assert.equal(trace.body, 'synthetic');
    const head = await app.inject({ method: 'HEAD', url: payload.trace.downloadUrl });
    assert.equal(head.statusCode, 200);
    assert.equal(head.body.length, 0);
    const tokenRedeem = await app.inject({
      method: 'GET', url: payload.trace.downloadUrl, headers: { authorization: 'Bearer wtm_synthetic_tkn_should_not_be_logged' }
    });
    assert.equal(tokenRedeem.statusCode, 403);

    const legacyPayload = (await getRun(legacy.id, 'owner')).json();
    assert.equal(legacyPayload.status, 'PASSED');
    assert.equal(legacyPayload.stepResults.length, 1);
    assert.equal(legacyPayload.artifactStatus, 'quarantined');
    assert.equal(legacyPayload.quarantinedArtifactCount, 2);
    assert.equal(legacyPayload.traceUnavailableReason, 'ARTIFACT_QUARANTINED');
    assert.equal(legacyPayload.screenshotUnavailableReason, 'ARTIFACT_QUARANTINED');
    assert.equal(legacyPayload.trace.available, false);
    assert.deepEqual(legacyPayload.screenshots, []);
    assert.doesNotMatch(JSON.stringify(legacyPayload), /unmarked\.(zip|png)|ticket=/);
    assert.equal(await readFile(path.join(tracesDir, 'unmarked.zip'), 'utf8'), 'synthetic archived trace');
    assert.equal(await readFile(path.join(screenshotsDir, 'unmarked.png'), 'utf8'), 'synthetic archived image');

    const validationTicket = (override: Record<string, unknown> = {}) => ticketUrl(app.jwt.sign({
      typ: 'wrighttest-artifact', version: 3, userId: owner.id, projectId: mainProject.id, kind: 'validationTrace',
      validationId, artifactId: validationProof.artifactId, ...override
    }, { expiresIn: '5m' }));
    assert.equal((await app.inject({ method: 'GET', url: validationTicket() })).body, 'synthetic validation trace');
    assert.equal((await app.inject({ method: 'GET', url: validationTicket({ projectId: otherProject.id }) })).statusCode, 404);
    assert.equal((await app.inject({ method: 'GET', url: validationTicket({ userId: viewer.id }) })).statusCode, 403);
    const oldValidationId = randomUUID();
    await writeFile(path.join(tracesDir, validationArtifactFilename(oldValidationId)), 'synthetic archived validation');
    assert.equal((await app.inject({ method: 'GET', url: validationTicket({ validationId: oldValidationId }) })).statusCode, 404);
    const invalid = await app.inject({ method: 'GET', url: ticketUrl('invalid-opaque-artifact'), headers: { cookie: 'secret=synthetic-cookie-value' } });
    assert.equal(invalid.statusCode, 401);
    assert.equal(invalid.headers['cache-control'], 'private, no-store');

    const claims = {
      typ: 'wrighttest-artifact', version: 3, userId: owner.id, projectId: mainProject.id, kind: 'trace', runId: run.id,
      artifactId: traceProof.artifactId
    };
    for (const [failure, status] of [
      [app.jwt.sign({ ...claims, exp: Math.floor(Date.now() / 1000) - 5 }), 401],
      [app.jwt.sign({ ...claims, version: 1 }, { expiresIn: '5m' }), 401],
      [app.jwt.sign({ ...claims, version: 2 }, { expiresIn: '5m' }), 401],
      [app.jwt.sign({ ...claims, artifactId: randomUUID() }, { expiresIn: '5m' }), 404],
      [app.jwt.sign({ ...claims, runId: legacy.id }, { expiresIn: '5m' }), 404],
      [app.jwt.sign({ ...claims, kind: 'screenshot', index: 0, artifactId: screenProof.artifactId }, { expiresIn: '5m' }), 404],
      [app.jwt.sign({ ...claims, projectId: otherProject.id }, { expiresIn: '5m' }), 404],
      [app.jwt.sign({ ...claims, runId: oldAuthRun.id }, { expiresIn: '5m' }), 404],
      [app.jwt.sign({ ...claims, runId: badRun.id }, { expiresIn: '5m' }), 404]
    ] as const) {
      assert.equal((await app.inject({ method: 'GET', url: ticketUrl(failure) })).statusCode, status);
    }
    await rename(path.join(tracesDir, 'fixture.zip'), path.join(tracesDir, 'preserved-fixture.zip'));
    await writeFile(path.join(tracesDir, 'fixture.zip'), 'replacement without proof');
    assert.equal((await app.inject({ method: 'GET', url: payload.trace.downloadUrl })).statusCode, 404);
    assert.equal((await getRun(run.id, 'owner')).json().traceUnavailableReason, 'ARTIFACT_QUARANTINED');
    assert.equal(await readFile(path.join(tracesDir, 'preserved-fixture.zip'), 'utf8'), 'synthetic trace content');

    const revokedMembership = await prisma.projectMember.deleteMany({ where: { userId: owner.id, projectId: mainProject.id } });
    assert.equal(revokedMembership.count, 1);
    assert.equal((await app.inject({ method: 'GET', url: payload.trace.downloadUrl })).statusCode, 403);
    assert.doesNotMatch(logs, /invalid-opaque-artifact|synthetic_tkn_should_not_be_logged|synthetic-cookie-value|ticket=|eyJ/);
    assert.match(logs, /"url":"\/api\/artifacts"/);
  } finally {
    await app.close();
    if (projects.length) await prisma.project.deleteMany({ where: { id: { in: projects } } });
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
    await testQueue.close().catch(() => undefined);
    redis.disconnect();
    await prisma.$disconnect().catch(() => undefined);
    await rm(temp, { recursive: true, force: true });
    for (const [name, value] of [
      ['SCREENSHOTS_DIR', prevScreenshots], ['TRACES_DIR', prevTraces], ['DATABASE_CREDENTIALS_ENCRYPTION_KEY', prevKey]
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
