import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { RunResultSecretRedactor } from '../src/utils/run-result-secret-redaction';
import { VariableContext } from '../src/utils/variable-context';

test('literal runtime aliases do not escape neutral Browser, SQL or HTTP result fields', () => {
  const snapshot = {
    projectVariables: { PREF: 'safe preference', PRIVATE: 'fictional/project/+.*' },
    environmentVariables: { AUTH_CODE: 'fictional-environment-value' },
    secretNames: ['PRIVATE'],
  };
  const ctx = new VariableContext(snapshot);
  const known = new RunResultSecretRedactor(snapshot);
  const runtime = 'fictional/generated/(literal)[secret]';
  ctx.setRuntime('GENERATED', runtime, { source: 'generated', secret: true });
  known.observeRuntime(ctx.getRuntimeEntries());
  ctx.setRuntime('ALIAS', runtime, { source: 'captured', secret: false });
  ctx.setRuntime('GENERATED', 'fictional-replacement', { source: 'generated', secret: true, replace: true });
  known.observeRuntime(ctx.getRuntimeEntries());

  const browser = {
    index: 0, status: 'failed', action: 'captureValue', durationMs: 42, screenshot: null,
    target: 'echo ' + runtime,
    error: 'value ' + runtime + ', expected ' + snapshot.projectVariables.PRIVATE,
    captured: { secret: false, value: { payload: runtime }, variableName: 'ALIAS', source: 'text', type: 'json', createdByStep: 1 },
  };
  const sql = {
    index: 1, status: 'failed', action: 'executeSql', durationMs: 9,
    database: {
      connectionName: 'test fixture', rowCount: 1, columns: [runtime, 'result', 'safe', 'partial'],
      rows: [{ [runtime]: 'ordinary', result: snapshot.environmentVariables.AUTH_CODE, safe: 'retained', partial: 'truncated…' }],
      assertion: { type: 'rowCountEquals', passed: false },
    },
  };
  const http = {
    index: 2, status: 'failed', action: 'httpRequest', durationMs: 15,
    http: {
      method: 'GET', status: 418, responseBytes: 30, durationMs: 15,
      url: 'https://fixture.invalid/' + runtime,
      requestHeaderNames: ['accept'],
      responseHeaderNames: [runtime],
      assertions: [{ passed: false, type: 'textEquals', message: 'expected ' + runtime }],
      captures: [{ variableName: 'ALIAS', type: 'json', secret: false }],
    },
  };
  const results = known.stepResults([browser, sql, http]);
  const serialized = JSON.stringify(results);
  for (const secret of [runtime, snapshot.projectVariables.PRIVATE, snapshot.environmentVariables.AUTH_CODE]) {
    assert.ok(!serialized.includes(secret));
  }
  assert.equal(known.text('failed: ' + runtime), 'failed: ••••••');
  const browserResult = results[0] as typeof browser;
  const sqlResult = results[1] as typeof sql;
  const httpResult = results[2] as typeof http;
  assert.equal(browserResult.captured.secret, true);
  assert.ok(!Object.prototype.hasOwnProperty.call(browserResult.captured, 'value'));
  assert.equal(sqlResult.database.rows[0].safe, 'retained');
  assert.equal(sqlResult.database.rows[0].partial, null);
  assert.equal(sqlResult.database.assertion.passed, false);
  assert.equal(httpResult.http.status, 418);
  assert.equal(httpResult.http.assertions[0].passed, false);
  assert.equal(ctx.resolve('ALIAS')?.value, runtime);
  assert.equal(ctx.resolve('ALIAS')?.secret, false);
  const handoff = known.handoffEntries(ctx.getRuntimeEntries()).find((entry) => entry.name === 'ALIAS');
  assert.equal(handoff?.secret, true);
  assert.equal(handoff?.value, runtime);
  assert.equal(browser.captured.value.payload, runtime);
});

test('saved auth state values and typed secrets are protected without masking counters', () => {
  const known = new RunResultSecretRedactor();
  known.observeStorageState({
    cookies: [{ name: 'sample', value: 'fixture-only-cookie' }],
    origins: [{
      origin: 'https://fixture.invalid',
      localStorage: [{ name: 'ordinary', value: 'fixture-only-local-storage' }],
      indexedDB: [{ stores: [{ records: [{ key: 'idb-fixture-key', value: { body: 'idb-fixture-value' } }] }] }],
    }],
  });
  known.observe([418, true]);
  const steps = known.stepResults([{
    index: 418, status: 'passed', durationMs: 418,
    captured: { variableName: 'RESULT', secret: false, value: 418 },
    database: { rowCount: 418, rows: [{ result: true, ordinary: 'example' }], rowLimitReached: true },
    http: { status: 418, assertions: [{ passed: true, message: 'example' }] },
  }]);
  assert.equal(steps[0].index, 418);
  assert.equal(steps[0].http.status, 418);
  assert.equal(steps[0].http.assertions[0].passed, true);
  assert.equal(steps[0].database.rowLimitReached, true);
  assert.equal(steps[0].database.rows[0].result, null);
  assert.ok(!Object.prototype.hasOwnProperty.call(steps[0].captured, 'value'));
  assert.equal(steps[0].captured.secret, true);
  for (const value of ['fixture-only-cookie', 'fixture-only-local-storage', 'idb-fixture-key', 'idb-fixture-value']) {
    assert.ok(!known.text('target displayed: ' + value).includes(value));
  }
});

test('no secrets preserves ordinary diagnostics; budget overflow fails closed shape-wise', () => {
  const steps = [{ index: 1, action: 'executeSql', status: 'passed', target: 'some regular data', captured: { value: 'regular data', secret: false }, database: { rowCount: 1, columns: ['column'], rows: [{ column: 'regular data' }] } }];
  assert.equal(new RunResultSecretRedactor({ projectVariables: { ORDINARY: 'regular data' } }).stepResults(steps), steps);
  const known = new RunResultSecretRedactor();
  known.observe('q'.repeat(65_537));
  const result = known.stepResults(steps)[0];
  assert.equal(result.status, 'passed');
  assert.equal(result.database.rowCount, 1);
  assert.deepEqual(result.database.rows, []);
  assert.equal(result.target, '');
  assert.equal(result.captured.secret, true);
  assert.ok(!Object.prototype.hasOwnProperty.call(result.captured, 'value'));
});

test('mask placeholders do not reintroduce a known secret', () => {
  const known = new RunResultSecretRedactor();
  known.observe('••••••');
  assert.equal(known.text('shown ••••••'), 'shown [REDACTED]');
  known.observe('REDACTED');
  known.observe('hidden');
  assert.equal(known.text('shown ••••••'), '');
});
