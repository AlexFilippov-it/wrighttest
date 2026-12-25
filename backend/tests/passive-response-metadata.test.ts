import assert from 'node:assert/strict';
import test from 'node:test';
import { createBoundedPassiveCollector } from '../src/utils/bounded-passive-collector';
import { readPassiveBrowserDetails } from '../src/utils/passive-browser-details';
import { candidateObservation, projectNegotiatedTls, projectPassiveResponse } from '../src/utils/passive-response-metadata';

test('approved event selection discards query and fragment, rejects unrelated origin and unknown method', () => {
  const origins = ['https://shop.example.test'];
  const candidate = candidateObservation('https://shop.example.test/api/items?q=fixture-search#fixture-fragment', 'GET', origins);
  assert.deepEqual(candidate, { origin: origins[0], path: '/api/items', method: 'GET', scheme: 'https' });
  assert.equal(candidateObservation('https://other.example.test/api/items', 'GET', origins), undefined);
  assert.equal(candidateObservation('http://shop.example.test/api/items', 'GET', origins), undefined);
  assert.equal(candidateObservation('https://shop.example.test:8443/api/items', 'GET', origins), undefined);
  assert.equal(candidateObservation('data:text/plain,fixture', 'GET', origins), undefined);
  assert.equal(candidateObservation(origins[0], 'CUSTOM', origins), undefined);
});

test('passive metadata allowlist never retains source header data or cookie identifiers', () => {
  const output = projectPassiveResponse({
    scheme: 'https', status: 200, completeHeaders: true, completeCookieHeaders: true,
    headers: {
      'content-type': 'application/json; x-private=fixture-content-comment',
      'content-security-policy': 'fixture-policy-details',
      'access-control-allow-origin': 'https://fixture-origin.example.test',
      'access-control-allow-credentials': 'true',
      'set-cookie': [
        'fixture-cookie-name=fixture-cookie-value; Secure; HttpOnly; SameSite=Lax',
        'another-fixture-cookie-name=another-fixture-cookie-value; SameSite=None'
      ],
      'x-fixture-unknown-header': 'fixture-unknown-header-value'
    },
    contract: { expectedStatus: 200, passed: true },
    jsonContract: { count: 3, passedCount: 2 }
  });
  assert.equal(output.contentType, 'json');
  assert.equal(output.headers?.contentSecurityPolicy, true);
  assert.equal(output.headers?.hsts, false);
  assert.equal(output.headers?.accessControlAllowOrigin, 'specific');
  assert.deepEqual(output.contract, { expectedStatus: 200, passed: true });
  assert.deepEqual(output.jsonContract, { count: 3, passedCount: 2 });
  assert.deepEqual(output.cookies, {
    count: 2, secureCount: 1, httpOnlyCount: 1, sameSiteStrictCount: 0,
    sameSiteLaxCount: 1, sameSiteNoneCount: 1, sameSiteUnspecifiedCount: 0, sameSiteNoneWithoutSecureCount: 1
  });
  assert.doesNotMatch(JSON.stringify(output), /fixture/);
});

test('partial browser response maps do not imply absent security headers or cookies', () => {
  const output = projectPassiveResponse({
    scheme: 'https', status: 204, completeHeaders: false, completeCookieHeaders: false,
    headers: { 'x-content-type-options': 'fixture-value' }
  });
  assert.equal(output.headers?.xContentTypeOptions, true);
  assert.equal(output.headers?.hsts, undefined);
  assert.equal(output.headers?.accessControlAllowOrigin, undefined);
  assert.equal(output.cookies, undefined);
  assert.equal(output.contract, undefined);
  assert.equal(output.jsonContract, undefined);
  const serverResponse = projectPassiveResponse({ scheme: 'http', status: 200, completeHeaders: true, completeCookieHeaders: true, headers: {} });
  assert.equal(serverResponse.cookies?.count, 0);
  assert.equal(serverResponse.headers?.hsts, false);
  const unknownCookieCoverage = projectPassiveResponse({
    scheme: 'http', status: 200, completeHeaders: true, completeCookieHeaders: true,
    headers: { 'set-cookie': 'fixture=opaque' }
  });
  assert.equal(unknownCookieCoverage.cookies, undefined);
});

test('collector stays off by default; fresh revision and exact origin precede projection', async () => {
  const context = { projectId: 'local-project', environmentId: 'local-env', runId: 'local-run', checkId: 'local-check' };
  const origins = ['https://shop.example.test'];
  let projected = 0;
  let writes = 0;
  const item = (url: string) => ({
    url, method: 'GET', observedAt: new Date(),
    metadata: () => { projected++; return { status: 200, completeHeaders: false, completeCookieHeaders: false }; }
  });
  const record = async () => { writes++; };
  assert.equal(await createBoundedPassiveCollector(context, { getScope: async () => null, record }), undefined);

  let revision = 1;
  let reads = 0;
  const collector = await createBoundedPassiveCollector(context, { getScope: async () => { reads++; return { origins, revision, sessionCookieNames: [] }; }, record });
  assert.ok(collector);
  collector.observe(item('https://outside.example.test/items'));
  assert.equal(reads, 1);
  revision++;
  collector.observe(item(origins[0]));
  await collector.finish();
  assert.equal(projected, 0);
  assert.equal(writes, 0);
  assert.equal(reads, 2);

  const active = await createBoundedPassiveCollector(context, { getScope: async () => ({ origins, revision, sessionCookieNames: [] }), record });
  assert.ok(active);
  for (let index = 0; index < 20; index++) active.observe(item(origins[0]));
  await active.finish();
  assert.equal(projected, 4);
  assert.equal(writes, 4);
  active.observe(item(origins[0]));
  assert.equal(projected, 4);
});

test('TLS projection keeps only negotiated protocol, bounded dates and explicit verification flag', () => {
  const unknown = projectNegotiatedTls({ validFrom: 'not a date', protocol: undefined });
  assert.equal(unknown, undefined);
  const localFacts = {
    protocol: 'TLS 1.3', validFrom: 1767225600, validTo: 'Jan 1 00:00:00 2030 GMT', trusted: true,
    raw: 'synthetic-certificate-data', issuer: 'synthetic-issuer', serial: 'synthetic-serial'
  };
  const safe = projectNegotiatedTls(localFacts);
  assert.deepEqual(safe, {
    protocol: 'TLSv1.3', validFrom: '2026-01-01T00:00:00.000Z',
    validTo: '2030-01-01T00:00:00.000Z', trusted: true
  });
  assert.doesNotMatch(JSON.stringify(safe), /synthetic/);
  assert.equal(projectNegotiatedTls({ protocol: 'unknown-local-protocol' })?.protocol, 'unknown');
  assert.equal(projectNegotiatedTls({ protocol: 'TLSv1.2' })?.trusted, undefined);
  assert.equal(projectNegotiatedTls({ trusted: false })?.trusted, false);
  assert.deepEqual(projectNegotiatedTls({ validFrom: '2030-01-01T00:00:00Z', validTo: '2020-01-01T00:00:00Z', protocol: 'TLSv1.2' }),
    { protocol: 'TLSv1.2' });
  assert.equal(projectPassiveResponse({ scheme: 'http', completeHeaders: false, completeCookieHeaders: false, tls: safe }).tls, undefined);
});

test('session aggregate matches only exact configured names; incomplete or unmatched data is not evidence', () => {
  const headers = { 'set-cookie': [
    'SessionFixture=opaque-fixture-a; Secure; HttpOnly; SameSite=Lax',
    'sessionfixture=opaque-fixture-b; SameSite=None',
    'FixtureOther=opaque-fixture-c; Secure; SameSite=Strict'
  ] };
  const observed = projectPassiveResponse({ scheme: 'https', completeHeaders: true, completeCookieHeaders: true,
    headers, sessionCookieNames: ['SessionFixture'] });
  assert.equal(observed.cookies?.count, 3);
  assert.equal(observed.sessionCookies?.count, 1);
  assert.equal(observed.sessionCookies?.secureCount, 1);
  assert.equal(observed.sessionCookies?.httpOnlyCount, 1);
  assert.equal(observed.sessionCookies?.sameSiteLaxCount, 1);
  assert.doesNotMatch(JSON.stringify(observed), /SessionFixture|FixtureOther|opaque-fixture/i);
  const unmatched = projectPassiveResponse({ scheme: 'https', completeHeaders: true, completeCookieHeaders: true,
    headers, sessionCookieNames: ['MissingFixture'] });
  assert.equal(unmatched.sessionCookies, undefined);
  const incomplete = projectPassiveResponse({ scheme: 'https', completeHeaders: false, completeCookieHeaders: false,
    headers, sessionCookieNames: ['SessionFixture'] });
  assert.equal(incomplete.sessionCookies, undefined);
  assert.equal(projectPassiveResponse({ scheme: 'https', completeHeaders: true, completeCookieHeaders: true,
    headers, sessionCookieNames: [] }).sessionCookies, undefined);
});

test('browser local getters supply validity/protocol and configured cookie attributes without claiming trust', async () => {
  let headersRead = 0, tlsRead = 0;
  const response = {
    status: () => 200,
    headers: () => ({ 'content-type': 'text/html' }),
    headersArray: async () => { headersRead++; return [
      { name: 'Set-Cookie', value: 'FixtureSession=opaque-browser; Secure; HttpOnly; SameSite=Strict' },
      { name: 'X-Other', value: 'unrelated-fixture' }
    ]; },
    securityDetails: async () => { tlsRead++; return { protocol: 'TLS 1.3', validFrom: 1767225600, validTo: 1893456000, issuer: 'opaque-issuer', subjectName: 'opaque-subject' }; }
  };
  const basic = await readPassiveBrowserDetails(response, false, false);
  assert.equal(headersRead, 0); assert.equal(tlsRead, 0);
  assert.equal(basic.completeCookieHeaders, false);
  const detail = await readPassiveBrowserDetails(response, true, true);
  assert.equal(headersRead, 1); assert.equal(tlsRead, 1);
  const output = projectPassiveResponse({ ...detail, scheme: 'https', sessionCookieNames: ['FixtureSession'] });
  assert.equal(output.tls?.protocol, 'TLSv1.3');
  assert.equal(output.tls?.trusted, undefined);
  assert.equal(output.sessionCookies?.count, 1);
  assert.doesNotMatch(JSON.stringify(output), /opaque|unrelated-fixture|FixtureSession/);
  const unavailable = await readPassiveBrowserDetails({
    ...response, headersArray: async () => { throw new Error('fixture local getter failure'); },
    securityDetails: () => new Promise(() => undefined)
  }, true, true);
  assert.equal(unavailable.completeCookieHeaders, false);
  assert.equal(unavailable.tls, undefined);
});

test('collector preserves trusted response receipt time independently of delayed metadata projection', async () => {
  const instant = new Date('2026-01-02T03:04:05.000Z');
  const scope = { origins: ['https://shop.example.test'], revision: 1, sessionCookieNames: [] };
  const writes: Date[] = [];
  const collector = await createBoundedPassiveCollector({
    projectId: 'local-project', environmentId: 'local-env', runId: 'local-run', checkId: 'local-check'
  }, { getScope: async () => scope, record: async (item) => { writes.push(item.observedAt); } });
  assert.ok(collector);
  collector.observe({ url: scope.origins[0], method: 'GET', observedAt: instant,
    metadata: async () => ({ status: 200, completeHeaders: false, completeCookieHeaders: false }) });
  instant.setUTCFullYear(2000); // capture must be an immutable copy of the receipt instant
  await collector.finish();
  assert.deepEqual(writes.map(value => value.toISOString()), ['2026-01-02T03:04:05.000Z']);
});
