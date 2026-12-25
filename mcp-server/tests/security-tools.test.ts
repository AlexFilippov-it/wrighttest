import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { safeDiagnosticText } from '../src/output-privacy.js';
import { WrightTestApi } from '../src/api.js';
import { registerProfileTools, resolveMcpProfile } from '../src/profiles.js';

import { token, endpointId, rule, result, endpoint, identity, scope, context, details } from './security-fixture.js';
const contextRequest = { name: 'get_security_context', arguments: identity };
async function setup(fetchImpl: typeof fetch, selected: 'ordinary' | 'security-read' = 'security-read') {
  const api = new WrightTestApi('http://backend.fixture.test', token, fetchImpl);
  const server = new McpServer({ name: 'security-fixture', version: '0.0.0' });
  registerProfileTools(server, api, selected);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'fixture-client', version: '0.0.0' });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return { client, async close() { await client.close(); await server.close(); } };
}

test('security prefix selects a strictly restricted profile; mismatched and unknown profile configuration is rejected', () => {
  assert.equal(resolveMcpProfile(undefined, token), 'security-read');
  assert.equal(resolveMcpProfile('security-read', token), 'security-read');
  assert.equal(resolveMcpProfile(undefined, 'wtm_synthetic-token'), 'ordinary');
  assert.equal(resolveMcpProfile('ordinary', 'wtm_synthetic-token'), 'ordinary');
  for (const [profile, key] of [['ordinary', token], ['security-read', 'wtm_fixture'], ['unknown', token], ['', token]]) {
    assert.throws(() => resolveMcpProfile(profile, key));
  }
});

test('read-only Security profile advertises precisely two tools and ordinary profile does not expose them', async () => {
  const secure = await setup(async () => Response.json(context));
  const ordinary = await setup(async () => Response.json([]), 'ordinary');
  try {
    assert.deepEqual((await secure.client.listTools()).tools.map(tool => tool.name).sort(), ['get_security_context', 'get_security_details']);
    const normal = (await ordinary.client.listTools()).tools;
    assert.equal(normal.length, 32);
    assert.ok(normal.every(tool => !tool.name.startsWith('get_security_')));
  } finally { await secure.close(); await ordinary.close(); }
});

test('only fixed WrightTest GET paths are used; facts are projected and free-text server fields omitted', async () => {
  const calls: Array<{ url: URL; method: string | undefined; body: unknown }> = [];
  const secure = await setup(async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, 'http://backend.fixture.test');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${token}`);
    calls.push({ url, method: init?.method, body: init?.body });
    return Response.json(url.pathname.endsWith('/context') ? context : details);
  });
  try {
    const overview = await secure.client.callTool(contextRequest);
    assert.equal(overview.isError, undefined);
    const text = JSON.stringify(overview);
    assert.match(text, /untrustedData/);
    assert.match(text, /HEADER_ABSENT/);
    assert.match(text, /NOT_TESTED/);
    assert.match(text, /Review the intended Strict-Transport-Security policy/);
    assert.match(text, /historyCount/);
    assert.doesNotMatch(text, /synthetic-title|synthetic-description|synthetic-remediation|synthetic-instruction|wts_/);
    const selected = await secure.client.callTool({ name: 'get_security_details', arguments: { ...identity, endpointIds: [endpointId], ruleIds: [rule.id] } });
    assert.equal(selected.isError, undefined);
    assert.match(JSON.stringify(selected), /history/);
    assert.equal(calls.length, 2);
    assert.deepEqual(calls.map(call => call.method), ['GET', 'GET']);
    assert.ok(calls.every(call => call.body === undefined));
    assert.equal(calls[0].url.pathname, '/projects/project-fixture/security/environments/environment-fixture/ai/context');
    assert.equal(calls[0].url.searchParams.get('limit'), '25');
    assert.equal(calls[1].url.pathname, '/projects/project-fixture/security/environments/environment-fixture/ai/details');
    assert.equal(calls[1].url.searchParams.get('endpointIds'), endpointId);
    assert.equal(calls[1].url.searchParams.get('ruleIds'), rule.id);
  } finally { await secure.close(); }
});

test('invalid input and unrequested endpoint selection are rejected', async () => {
  let calls = 0;
  const secure = await setup(async () => { calls++; return Response.json(details); });
  try {
    for (const args of [
      { ...identity, endpointIds: [] },
      { ...identity, endpointIds: [endpointId, endpointId] },
      { ...identity, endpointIds: [endpointId], ruleIds: ['unrecognized-rule'] },
      { ...identity, projectId: '../fixture', endpointIds: [endpointId] },
    ]) {
      const response = await secure.client.callTool({ name: 'get_security_details', arguments: args });
      assert.equal(response.isError, true);
    }
    const oversized = await secure.client.callTool({ name: 'get_security_context', arguments: { ...identity, limit: 51 } });
    assert.equal(oversized.isError, true);
    assert.equal(calls, 0);
    const mismatch = await secure.client.callTool({ name: 'get_security_details', arguments: { ...identity, endpointIds: ['different-fixture'] } });
    assert.equal(mismatch.isError, true);
    assert.doesNotMatch(JSON.stringify(mismatch), /endpoint-fixture/);
  } finally { await secure.close(); }
});

test('unsafe nested fields, raw paths, foreign origins, mismatched identities and bounded response failures are not echoed', async () => {
  let payload: unknown = context;
  let oversized = false;
  const secure = await setup(async () => oversized
    ? new Response('fixture-response-too-large', { status: 200, headers: { 'content-length': String(2 * 1024 * 1024) } })
    : Response.json(payload));
  try {
    for (const value of [
      { ...context, authorization: 'fixture-secret-auth' },
      { ...context, limitations: ['fixture-secret-instruction'] },
      { ...context, items: [{ ...endpoint, path: '/api/fixture-secret-path' }] },
      { ...context, items: [{ ...endpoint, origin: 'https://other.example.test' }] },
      { ...context, items: [{ ...endpoint, latestResults: [{ ...result, evidence: { code: 'fixture-secret-evidence' } }] }] },
      { ...context, projectId: 'other-project' },
      { ...context, scope: { ...scope, active: false } },
    ]) {
      payload = value;
      const response = await secure.client.callTool(contextRequest);
      assert.equal(response.isError, true);
      assert.doesNotMatch(JSON.stringify(response), /fixture-secret|other\.example|other-project/);
    }
    oversized = true;
    const rejected = await secure.client.callTool(contextRequest);
    assert.equal(rejected.isError, true);
    assert.doesNotMatch(JSON.stringify(rejected), /fixture-response-too-large/);
  } finally { await secure.close(); }
});

test('API failure returns a static error message; no server diagnostics or token are exposed', async () => {
  const secure = await setup(async () => Response.json({ error: `fixture-private-diagnostics ${token}` }, { status: 403 }));
  try {
    const response = await secure.client.callTool(contextRequest);
    assert.equal(response.isError, true);
    assert.match(JSON.stringify(response), /scope or permission/);
    assert.doesNotMatch(JSON.stringify(response), /fixture-private-diagnostics|wts_/);
  } finally { await secure.close(); }
});

test('ordinary diagnostic masking also recognizes the new Security credential prefix', () => {
  const securityMarker = 'wts_synthetic-long-fixture-credential';
  assert.equal(safeDiagnosticText(`Diagnostic ${securityMarker}`), 'Diagnostic [REDACTED]');
});

test('expanded passive rule catalog accepts TLS dates/protocol and session attribute counts without raw identities', async () => {
  const ids = [
    ['https-transport','https'], ['https-tls-metadata','https'], ['https-tls-trust','https'],
    ['https-tls-protocol','https'], ['headers-hsts','headers'], ['headers-csp','headers'],
    ['headers-frame','headers'], ['headers-nosniff','headers'], ['headers-referrer','headers'],
    ['cors-credentials-wildcard','cors'], ['cookies-secure','cookies'], ['cookies-http-only','cookies'],
    ['cookies-samesite','cookies'], ['cookies-session-context','cookies'], ['cookies-session-secure','cookies'],
    ['cookies-session-http-only','cookies'], ['cookies-session-samesite','cookies'],
    ['authorization-context','authorization'], ['contract-status','contract'], ['contract-json-assertions','contract']
  ];
  const expandedRules = ids.map(([id, category]) => ({
    id, category, title: 'fixture-only', description: 'fixture-only', remediation: 'fixture-only',
    owasp: ['headers','cors','https','cookies'].includes(category) ? ['A02:2025'] : category === 'authorization' ? ['A01:2025'] : []
  }));
  const latestResults = ids.map(([ruleId, category]) => ({
    ...result, ruleId, category, status: 'NOT_TESTED',
    evidence: { code: 'NO_METADATA' } as Record<string, unknown>
  }));
  latestResults[1].status = 'PASS';
  latestResults[1].evidence = {
    code: 'TLS_CERT_VALID_AT_OBSERVATION', validFrom: '2026-01-01T00:00:00Z', validTo: '2030-01-01T00:00:00Z'
  };
  latestResults[3].status = 'PASS'; latestResults[3].evidence = { code: 'TLS_PROTOCOL_MODERN', protocol: 'TLSv1.3' };
  latestResults[13].status = 'PASS'; latestResults[13].evidence = { code: 'SESSION_COOKIE_CONTEXT_OBSERVED', count: 1, total: 3 };
  const full = { ...details, items: [{ ...endpoint, latestResults, history: [latestResults[1], latestResults[3]] }], rules: expandedRules };
  const secure = await setup(async () => Response.json(full));
  try {
    const response = await secure.client.callTool({ name: 'get_security_details',
      arguments: { ...identity, endpointIds: [endpointId], ruleIds: ids.map(([id]) => id) } });
    assert.equal(response.isError, undefined);
    const serialized = JSON.stringify(response);
    assert.match(serialized, /TLS_CERT_VALID_AT_OBSERVATION/);
    assert.match(serialized, /TLSv1\.3/);
    assert.match(serialized, /SESSION_COOKIE_CONTEXT_OBSERVED/);
    assert.match(serialized, /https-tls-trust.*NOT_TESTED/);
    assert.doesNotMatch(serialized, /fixture-only/);
  } finally { await secure.close(); }
});
