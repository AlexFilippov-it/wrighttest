import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SECURITY_LIMITS, normalizeSecurityConfiguration } from '../src/services/security-scope';

const now = new Date('2026-01-01T12:00:00Z');
const draft = { enabled: false, collectTraffic: false, sessionCookieNames: [], origins: [], expiresAt: null, limits: { ...DEFAULT_SECURITY_LIMITS } };
const enabled = { ...draft, enabled: true, origins: ['https://shop.example.test'], expiresAt: '2026-02-01T12:00:00Z' };
const denied = /Security scope denied/;

test('configuration drafts, exact origin normalization and future UTC expiry', () => {
  assert.deepEqual(normalizeSecurityConfiguration(draft, now), draft);
  assert.deepEqual(normalizeSecurityConfiguration({ ...enabled, origins: ['HTTPS://SHOP.example.test:443/', 'http://example.test:8080'] }, now), {
    ...enabled, origins: ['https://shop.example.test', 'http://example.test:8080'], expiresAt: '2026-02-01T12:00:00.000Z',
  });
  assert.doesNotThrow(() => normalizeSecurityConfiguration({ ...draft, expiresAt: '2025-01-01T00:00:00Z' }, now));
});
test('malformed or duplicate origins reject even disabled drafts', () => {
  for (const origins of [
    ['https://example.test/path'], ['https://example.test?'], ['https://example.test/#'],
    ['https://user@example.test'], ['https://*.example.test'], ['*'], ['https://example.test\\path'],
    ['https://example.test', 'https://EXAMPLE.test:443/'], [' https://example.test'],
    ['https://127.1'], ['file:///tmp/file'], Array.from({ length: 33 }, (_, i) => `https://host-${i}.example.test`),
  ]) assert.throws(() => normalizeSecurityConfiguration({ ...draft, origins }, now), denied);
});
test('enabled requires nonempty origins and future UTC expiration; extension fields are refused', () => {
  for (const value of [
    { ...enabled, origins: [] }, { ...enabled, expiresAt: null }, { ...enabled, expiresAt: now.toISOString() },
    { ...enabled, expiresAt: '2025-02-01T00:00:00Z' }, { ...enabled, expiresAt: '2026-02-31T12:00:00Z' },
    { ...enabled, expiresAt: '2026-02-01T12:00:00+00:00' }, { ...enabled, expiresAt: '2026-02-01' },
    { ...enabled, projectId: 'other' }, { ...enabled, actions: ['discover'] }, { ...enabled, enabled: 'true' },
    { ...enabled, role: 'OWNER' }, { ...enabled, limits: undefined },
  ]) assert.throws(() => normalizeSecurityConfiguration(value, now), denied);
});
test('seven hard limits enforce integer, range and dependent bounds', () => {
  const ceilings = {
    projectConcurrency: 4, originConcurrency: 2, projectRequestsPerMinute: 120, originRequestsPerMinute: 60,
    requestBudget: 200, runTimeoutMs: 300000, requestTimeoutMs: 30000
  };
  assert.doesNotThrow(() => normalizeSecurityConfiguration({ ...enabled, limits: ceilings }, now));
  for (const [name, ceiling] of Object.entries(ceilings)) {
    for (const value of [0, -1, 1.5, '1', ceiling + 1]) {
      assert.throws(() => normalizeSecurityConfiguration({ ...enabled, limits: { ...ceilings, [name]: value } }, now), denied);
    }
  }
  for (const limits of [
    { ...ceilings, projectConcurrency: 1 }, { ...ceilings, projectRequestsPerMinute: 1 },
    { ...ceilings, runTimeoutMs: 100 }, { ...ceilings, requestTimeoutMs: undefined }, { ...ceilings, allowExtra: true },
  ]) assert.throws(() => normalizeSecurityConfiguration({ ...enabled, limits }, now), denied);
});
