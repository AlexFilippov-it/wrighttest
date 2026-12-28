import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { evaluateJsonSchemaContract, evaluateJsonSchemaContracts, validateJsonSchemaContract, JSON_SCHEMA_LIMITS, JsonSchemaContractError, type JsonSchemaContract } from '../src/services/json-schema-contract';
import { executeHttpRequest, HttpRequestError } from '../src/services/http-request';
import { StepSchema } from '../src/schemas/test.schema';
import { VariableContext } from '../src/utils/variable-context';
import { exportToSpec } from '../src/services/exporter';
import type { Step } from '../src/types/step';

const draft7: JsonSchemaContract = { type: 'jsonSchema', dialect: 'draft-07', schema: { type: 'object', required: ['items'], additionalProperties: false, properties: { items: { type: 'array', minItems: 1, items: { $ref: '#/definitions/product' } } }, definitions: { product: { type: 'object', required: ['name', 'price'], additionalProperties: false, properties: { name: { type: 'string', minLength: 1, pattern: '^[A-Za-z]+$' }, price: { type: 'number', minimum: 0 }, available: { type: 'boolean', default: true }, currency: { enum: ['RUB', 'USD'] } } } } } };
const draft2020: JsonSchemaContract = { type: 'jsonSchema', dialect: '2020-12', schema: { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'array', prefixItems: [{ $ref: '#/$defs/id' }, { anyOf: [{ type: 'string', format: 'date' }, { type: 'null' }] }], items: false, minItems: 2, $defs: { id: { type: 'integer', minimum: 1 } } } };

function check(contract: JsonSchemaContract, url='https://example.test/fixture'): Step { return { action: 'httpRequest', http: { method: 'GET', url, assertions: [{ type: 'statusEquals', expected: 200 }, contract] } }; }

test('native Draft-07 and 2020-12 contracts validate parsed JSON without mutations', async () => {
  validateJsonSchemaContract(draft7.schema, draft7.dialect);
  validateJsonSchemaContract(draft2020.schema, draft2020.dialect);
  const data = { items: [{ name: 'Widget', price: 3200, currency: 'RUB' }] };
  const before = structuredClone(data);
  assert.deepEqual(await evaluateJsonSchemaContracts([draft7], data), [{ passed: true, path: '/', keyword: 'valid' }]);
  assert.deepEqual(data, before);
  assert.equal(evaluateJsonSchemaContract(draft7, data).passed,true);
  assert.deepEqual(data, before);
  assert.equal(evaluateJsonSchemaContract(draft7, { items: [{ name: 'Widget', price: '3200' }] }).keyword, 'type');
  assert.equal(evaluateJsonSchemaContract(draft7, { items: [{ name: 'Widget' }] }).path, '/items/*/price');
  assert.equal(evaluateJsonSchemaContract(draft7, { items: [{ name: 'Widget', price: 3200, extra: true }] }).keyword, 'additionalProperties');
  assert.equal(evaluateJsonSchemaContract(draft2020, [1, null]).passed, true);
  assert.equal(evaluateJsonSchemaContract(draft2020, [1, '2026-02-31']).keyword, 'format');
  assert.equal(evaluateJsonSchemaContract(draft2020, [1, null, 3]).passed, false);
  assert.equal(StepSchema.safeParse(check(draft7)).success, true);
  assert.equal(StepSchema.safeParse(check(draft2020)).success, true);
});

test('save rejects unsupported/invalid dialect, malformed schema, remote or recursive refs, and oversized inputs', () => {
  const invalid: Array<unknown> = [
    { type: 'badtype' }, { format: 'unknown-secret-format' }, { nullable: true }, { $id: 'https://remote.test/id' }, { $ref: 'https://remote.test/schema' },
    { $ref: '#/definitions/missing' }, { $ref: '#/definitions/recurse', definitions: { recurse: { type: 'object', properties: { next: { $ref: '#/definitions/recurse' } } } } },
    { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object' }, { pattern: '[' }, { pattern: 'a'.repeat(257) },
    { description: 'x'.repeat(JSON_SCHEMA_LIMITS.bytes) }, JSON.parse('{"properties":{"__proto__":{"type":"string"}}}'),
    { $ref: '#/definitions/foo', type: 'string', definitions: { foo: {} } }
  ];
  for (const schema of invalid) {
    assert.throws(() => validateJsonSchemaContract(schema), JsonSchemaContractError);
    assert.equal(StepSchema.safeParse(check({ type: 'jsonSchema', schema: schema as Record<string, unknown> })).success, false);
  }
  assert.equal(StepSchema.safeParse({ ...check(draft7), http: { ...check(draft7).http, assertions: [{ ...draft7, dialect: 'draft-04' }] } }).success, false);
  assert.equal(StepSchema.safeParse({ ...check(draft7), http: { ...check(draft7).http, assertions: Array(5).fill(draft7) } }).success, false);
  assert.throws(() => exportToSpec([check(draft7)], { testName: 'contract' }), /does not support|do not support/);
});

test('safe diagnostics hide response-derived keys and values, including sensitive declared names', async () => {
  const contract: JsonSchemaContract = { type: 'jsonSchema', schema: { type: 'object', additionalProperties: { type: 'integer' } } };
  const result = await evaluateJsonSchemaContracts([contract], { 'api-private-fixture-id': 'response-secret-value' });
  assert.deepEqual(result, [{ passed: false, path: '/*', keyword: 'type' }]);
  const sensitive: JsonSchemaContract = { type: 'jsonSchema', schema: { type: 'object', properties: { token: { const: 'expected-private-marker' } } } };
  const sensitiveResult = evaluateJsonSchemaContract(sensitive, { token: 'actual-private-marker' });
  assert.deepEqual(sensitiveResult, { passed: false, path: '/*', keyword: 'const' });
  assert.ok(!JSON.stringify(sensitiveResult).includes('private-marker'));
});

test('pathological regex times out in an isolated worker, not a blocking application thread', { timeout: 8000 }, async () => {
  const contract: JsonSchemaContract = { type: 'jsonSchema', schema: { type: 'string', pattern: '^(a+)+$' } };
  validateJsonSchemaContract(contract.schema);
  let ticked = false;
  const tick = setTimeout(() => { ticked = true; }, 25);
  try { await assert.rejects(evaluateJsonSchemaContracts([contract], 'a'.repeat(100) + '!'), /validator failed or exceeded its time limit/); }
  finally { clearTimeout(tick); }
  assert.equal(ticked, true);
});

test('real loopback HTTP returns PASS/FAIL for valid/wrong/invalid JSON and rejects bad config before request', { timeout: 12000 }, async () => {
  const prev = { NODE_ENV: process.env.NODE_ENV, WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK: process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK };
  process.env.NODE_ENV = 'test'; process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK = '1';
  let requests = 0;
  const server = createServer((req, res) => {
    requests++; res.writeHead(req.url === '/unexpected-status' ? 201 : 200, { 'content-type': 'application/json' });
    if (req.url === '/invalid-json') res.end('invalid-raw-body-marker');
    else res.end(JSON.stringify({ items: [{ name: 'Widget', price: req.url === '/wrong' ? 'private-response-price' : 3200, currency: 'RUB' }] }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const addr = server.address(); assert.ok(addr && typeof addr !== 'string'); const base = `http://127.0.0.1:${addr.port}`;
  try {
    const context = new VariableContext();
    const passed = await executeHttpRequest(check(draft7, base + '/ok'), context, 0);
    assert.equal(passed.failed, false);
    const failed = await executeHttpRequest(check(draft7, base + '/wrong'), context, 0);
    assert.equal(failed.failed, true); assert.match(failed.error!, /\/items\/\*\/price.*keyword type/);
    assert.ok(!JSON.stringify(failed.summary).includes('private-response-price'));
    const malformed = check(draft7, base + '/invalid-json');
    malformed.http!.capture = [{ source:'jsonPath',path:'$.items[0].price',saveAs:'PRICE' }];
    const invalid = await executeHttpRequest(malformed, context, 0);
    assert.equal(invalid.failed, true); assert.match(invalid.error!, /invalidJson/); assert.equal(context.resolve('PRICE'), undefined);
    assert.ok(!JSON.stringify(invalid.summary).includes('invalid-raw-body-marker'));
    const statusCheck = check(draft7, base + '/unexpected-status');
    statusCheck.http!.capture = [{ source:'jsonPath',path:'$.nonexistent',saveAs:'PRICE' }];
    const wrongStatus = await executeHttpRequest(statusCheck, context, 0);
    assert.equal(wrongStatus.failed, true); assert.deepEqual(wrongStatus.summary.assertions.map(a => a.passed), [false, true]); assert.equal(context.resolve('PRICE'), undefined);
    await assert.rejects(executeHttpRequest(check({ type: 'jsonSchema', schema: { $ref: 'https://no-network.test/ref' } }, base + '/never'), context, 0), (error: unknown) => error instanceof HttpRequestError && error.code === 'HTTP_CONFIGURATION');
    assert.equal(requests, 4);
  } finally { await new Promise<void>(r => server.close(() => r())); for (const [key, value] of Object.entries(prev)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
});
