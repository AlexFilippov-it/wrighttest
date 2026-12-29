import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { createPinnedAddressLookup, executeHttpRequest, HttpRequestError, resolveExecutionHttpAddress } from '../src/services/http-request';
import { VariableContext } from '../src/utils/variable-context';
import type { Step } from '../src/types/step';
import { StepSchema } from '../src/schemas/test.schema';
import { bindNamedParameters } from '../src/services/database-connections';

async function withServer(handler: Parameters<typeof createServer>[0], run: (url: string) => Promise<void>) {
  const server: Server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  try { await run(`http://127.0.0.1:${address.port}`); }
  finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

test('pinned DNS lookup supports Node single-address and all-address callback contracts', () => {
  const lookup = createPinnedAddressLookup({ address: '192.0.2.10', family: 4 });
  lookup('api.example.test', { all: true }, (error, addresses) => {
    assert.ifError(error);
    assert.deepEqual(addresses, [{ address: '192.0.2.10', family: 4 }]);
  });
  lookup('api.example.test', { all: false }, (error, address, family) => {
    assert.ifError(error);
    assert.equal(address, '192.0.2.10');
    assert.equal(family, 4);
  });
});

test('HTTP request resolves typed JSON variables, captures values and evaluates assertions', async () => {
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK = '1';
  try {
    await withServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      request.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>;
        assert.equal(body.enabled, true);
        assert.equal(body.id, 42);
        response.writeHead(201, { 'content-type': 'application/json', 'x-resource-id': '42' });
        // Return the fixture listening port as a numeric ID so authenticated capture
        // deterministically overlaps a URL component that must be redacted.
        response.end(JSON.stringify({ id: request.socket.localPort, enabled: true, user: { name: 'Ada' } }));
      });
    }, async (baseUrl) => {
      const step: Step = {
        action: 'httpRequest',
        http: {
          method: 'POST', url: `${baseUrl}/users?token={{API_TOKEN}}`,
          auth: { type: 'bearer', token: '{{API_TOKEN}}' },
          body: { type: 'json', value: '{"id":"{{USER_ID}}","enabled":"{{IS_ACTIVE}}"}' },
          assertions: [
            { type: 'statusEquals', expected: 201 },
            { type: 'jsonPathEquals', path: '$.enabled', expected: true },
            { type: 'headerExists', name: 'x-resource-id' }
          ],
          capture: [{ source: 'jsonPath', path: '$.id', saveAs: 'USER_ID_OUT' }]
        }
      };
      const context = new VariableContext({ runInputs: { USER_ID: 42, IS_ACTIVE: true, API_TOKEN: 'do-not-leak' }, secretNames: ['API_TOKEN'] });
      const result = await executeHttpRequest(step, context, 0);
      assert.equal(result.failed, false);
      assert.equal(result.summary.status, 201);
      assert.equal(result.summary.assertions.length, 3);
      const capturedId = Number(new URL(baseUrl).port);
      assert.equal(context.resolve('USER_ID_OUT')?.value, capturedId);
      assert.equal(context.resolve('USER_ID_OUT')?.secret, true);
      assert.deepEqual(bindNamedParameters('SELECT id FROM users WHERE id = :userId', {
        userId: context.resolveSqlParameter('{{USER_ID_OUT}}')
      }, 'POSTGRESQL'), {
        sql: 'SELECT id FROM users WHERE id = $1', values: [capturedId]
      });
      assert.ok(!JSON.stringify(result.summary).includes('do-not-leak'));
      assert.ok(!result.summary.url.includes('API_TOKEN'));
      // Summary is display-only, not a navigable URL: secret capture may mask the port.
      assert.equal(result.summary.url, 'http://127.0.0.1:••••••/[redacted]?token=%5Bredacted%5D');
      assert.ok(!result.summary.url.includes(String(capturedId)));
    });
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousNodeEnv;
    delete process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK;
  }
});

test('failed HTTP assertions include safe expected and actual diagnostics without response secrets', async () => {
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK = '1';
  try {
    await withServer((_request, response) => {
      response.writeHead(404, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ token: 'response-secret' }));
    }, async (url) => {
      const result = await executeHttpRequest({
        action: 'httpRequest',
        http: { method: 'GET', url, assertions: [{ type: 'statusEquals', expected: 200 }, { type: 'jsonPathEquals', path: '$.token', expected: '{{API_TOKEN}}' }] }
      }, new VariableContext({ runInputs: { API_TOKEN: 'request-secret' }, secretNames: ['API_TOKEN'] }), 0);
      assert.equal(result.failed, true);
      assert.match(result.summary.assertions[0].message, /Expected HTTP status 200; received 404/);
      assert.match(result.summary.assertions[1].message, /actual value was string/);
      assert.ok(!JSON.stringify(result.summary).includes('response-secret'));
      assert.ok(!JSON.stringify(result.summary).includes('request-secret'));
    });
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousNodeEnv;
    delete process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK;
  }
});

test('HTTP redirects are revalidated and private targets are blocked by default', async () => {
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  delete process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK;
  try {
    const step: Step = { action: 'httpRequest', http: { method: 'GET', url: 'http://127.0.0.1:12345/' } };
    await assert.rejects(() => executeHttpRequest(step, new VariableContext(), 0), (error: unknown) => error instanceof HttpRequestError && error.code === 'HTTP_SECURITY');
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousNodeEnv;
  }
});

test('HTTP request fails before network activity when a variable is missing', async () => {
  const step: Step = { action: 'httpRequest', http: { method: 'GET', url: 'https://example.com/{{MISSING}}' } };
  await assert.rejects(() => executeHttpRequest(step, new VariableContext(), 0), /Variable "MISSING" is not available/);
});

test('HTTP step schema refuses literal credentials and accepts variable references', () => {
  const base = { action: 'httpRequest', http: { method: 'POST', url: 'https://api.example.test/users', auth: { type: 'bearer', token: '{{API_TOKEN}}' }, body: { type: 'json', value: '{"password":"{{PASSWORD}}"}' } } };
  assert.equal(StepSchema.safeParse(base).success, true);
  const rawCredential = structuredClone(base);
  rawCredential.http.auth.token = 'literal-secret-token';
  assert.equal(StepSchema.safeParse(rawCredential).success, false);
  const rawBodySecret = structuredClone(base);
  rawBodySecret.http.body.value = '{"password":"literal-password"}';
  assert.equal(StepSchema.safeParse(rawBodySecret).success, false);
  const incompleteHeaderAssertion = structuredClone(base);
  incompleteHeaderAssertion.http.assertions = [{ type: 'headerEquals', name: 'content-type' }];
  assert.equal(StepSchema.safeParse(incompleteHeaderAssertion).success, false);
  const incompleteTypeAssertion = structuredClone(base);
  incompleteTypeAssertion.http.assertions = [{ type: 'jsonPathType', path: '$.id' }];
  assert.equal(StepSchema.safeParse(incompleteTypeAssertion).success, false);
  const invalidArrayLengthAssertion = structuredClone(base);
  invalidArrayLengthAssertion.http.assertions = [{ type: 'jsonArrayLength', path: '$.items', expected: -1 }];
  assert.equal(StepSchema.safeParse(invalidArrayLengthAssertion).success, false);
});

test('redirects to private destinations are rejected before connecting', async () => {
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK = '1';
  try {
    await withServer((_request, response) => {
      response.writeHead(302, { location: 'http://192.168.1.10/admin' });
      response.end();
    }, async (baseUrl) => {
      const step: Step = { action: 'httpRequest', http: { method: 'GET', url: baseUrl } };
      await assert.rejects(() => executeHttpRequest(step, new VariableContext(), 0), (error: unknown) => error instanceof HttpRequestError && error.code === 'HTTP_SECURITY');
    });
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousNodeEnv;
    delete process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK;
  }
});


test('public execution resolver denies any DNS alias to hard blocked platform/metadata addresses including IPv4-mapped records', async()=>{
  const resolver=(answers:string[])=>(async()=>answers.map(address=>({address,family:address.includes(':')?6:4}))) as never;
  const alias=new URL('https://quality-fixture.example.test/');
  for(const records of [['168.63.129.16'],['::ffff:168.63.129.16'],['169.254.169.254'],['100.100.100.200'],['8.8.8.8','168.63.129.16'],['2606:4700:4700::1111','::ffff:168.63.129.16']])
    await assert.rejects(resolveExecutionHttpAddress(alias,null,resolver(records)),(err:unknown)=>err instanceof HttpRequestError&&err.code==='HTTP_SECURITY');
  assert.deepEqual(await resolveExecutionHttpAddress(alias,null,resolver(['8.8.8.8'])),{address:'8.8.8.8',family:4});
  assert.deepEqual(await resolveExecutionHttpAddress(alias,null,resolver(['2606:4700:4700::1111'])),{address:'2606:4700:4700::1111',family:6});
  await assert.rejects(resolveExecutionHttpAddress(new URL('https://168.63.129.16/'),null,resolver(['8.8.8.8'])),(err:unknown)=>err instanceof HttpRequestError&&err.code==='HTTP_SECURITY');
});
