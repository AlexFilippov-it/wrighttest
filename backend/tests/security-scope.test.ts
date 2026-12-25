import test from 'node:test';
import assert from 'node:assert/strict';
import { assertScopeOwner, assertWithinSecurityScope, type ScopeAction } from '../src/services/security-scope';
import type { ProjectAccess } from '../src/utils/project-access';

const origin = 'https://shop.example.test';
const context = { projectId: 'project-a', environmentId: 'env-a', action: 'inspect-response-headers' as ScopeAction };
const limits = { projectConcurrency: 2, originConcurrency: 1, projectRequestsPerMinute: 20,
  originRequestsPerMinute: 10, requestBudget: 8, runTimeoutMs: 2000, requestTimeoutMs: 500 };
const scope = { enabled: true, projectId: 'project-a', environmentId: 'env-a', origins: [origin],
  actions: ['inspect-response-headers'], limits };
const point = { phase: 'action' as const, url: origin + '/item?offset=2' };
const denied = /Security scope denied/;

test('only an active owner of the same project in a human session may authorize scope changes', () => {
  const actor = { source: 'human-session', userId: 'owner-a' };
  const membership: Pick<ProjectAccess, 'member'> = { member: {
    id: 'm', email: 'owner@example.test', projectId: 'project-a', userId: 'owner-a', role: 'OWNER', status: 'ACTIVE',
    createdAt: new Date(0), updatedAt: new Date(0),
  } };
  assert.doesNotThrow(() => assertScopeOwner(actor, membership, 'project-a'));
  for (const source of ['api-token', 'mcp', 'ai', '']) {
    assert.throws(() => assertScopeOwner({ ...actor, source }, membership, 'project-a'), denied);
  }
  for (const role of ['EDITOR', 'VIEWER'] as const) {
    assert.throws(() => assertScopeOwner(actor, { member: { ...membership.member, role } }, 'project-a'), denied);
  }
  assert.throws(() => assertScopeOwner(actor, null, 'project-a'), denied);
  assert.throws(() => assertScopeOwner(actor, { member: { ...membership.member, status: 'PENDING' } }, 'project-a'), denied);
  assert.throws(() => assertScopeOwner(actor, membership, 'project-b'), denied);
  assert.throws(() => assertScopeOwner({ ...actor, userId: 'other' }, membership, 'project-a'), denied);
});

test('missing, disabled, malformed or excessive policies never opt a project in', () => {
  for (const value of [undefined, null, {}, { ...scope, enabled: false }, { ...scope, enabled: 'true' },
    { ...scope, origins: [] }, { ...scope, actions: [] }, { ...scope, actions: ['anything'] },
    { ...scope, allowPrivateNetworks: true }, { ...scope, limits: undefined },
    { ...scope, limits: { ...limits, requestBudget: 0 } }, { ...scope, limits: { ...limits, originConcurrency: 3 } },
    { ...scope, limits: { ...limits, runTimeoutMs: 400 } }]) {
    assert.throws(() => assertWithinSecurityScope(value, context, point), denied);
  }
});

test('invalid configured origins reject the ENTIRE policy even if a different origin matches', () => {
  for (const other of [origin + '/path', origin + '?', origin + '#', origin + '/..', origin + '/?',
    '*.example.test', 'https://shop..example.test', 'https://-shop.example.test', 'https://*.example.test', 'https://a@shop.example.test', 'https://@shop.example.test',
    'https://shop.example.test\\other', 'https:///shop.example.test', 'file:///path', ' ' + origin,
    'https://127.1', 'https://shop.example.test:443']) {
    assert.throws(() => assertWithinSecurityScope({ ...scope, origins: [origin, other] }, context, point), denied);
  }
});

test('start and action bind project, environment, action, scheme, hostname and effective port', () => {
  for (const phase of ['start', 'action'] as const) {
    assert.doesNotThrow(() => assertWithinSecurityScope(scope, context, { phase, url: 'https://SHOP.example.test:443/one' }));
    for (const url of ['http://shop.example.test', origin + ':8443/', 'https://sub.shop.example.test',
      'https://shop.example.test.other.test', 'https://u@shop.example.test/', 'file:///tmp/x']) {
      assert.throws(() => assertWithinSecurityScope(scope, context, { phase, url }), denied);
    }
    for (const c of [{ ...context, projectId: 'project-b' }, { ...context, environmentId: 'env-b' },
      { ...context, action: 'inspect-cookie-attributes' as const }]) {
      assert.throws(() => assertWithinSecurityScope(scope, c, { phase, url: origin }), denied);
    }
  }
});

test('each redirect needs both absolute origins in the CURRENT scope; TLS cannot downgrade', () => {
  const other = 'https://assets.example.test';
  const p = { ...scope, origins: [origin, other, 'http://shop.example.test'] };
  const hop = (policy: unknown, fromUrl: string, url: string) =>
    assertWithinSecurityScope(policy, context, { phase: 'redirect', fromUrl, url });
  assert.doesNotThrow(() => hop(p, origin + '/a', other + '/b'));
  assert.throws(() => hop(scope, origin, other), denied);
  assert.throws(() => hop(scope, other, origin), denied);
  assert.throws(() => hop(p, origin, 'http://shop.example.test'), denied);
  assert.throws(() => hop(p, origin, '/relative'), denied);
  assert.throws(() => hop({ ...p, enabled: false }, origin, other), denied);
});

test('scope is only an additional negative gate and never overrides a transport rejection', () => {
  // Synthetic restrictive transport: no DNS, HTTP call, target, or runner is needed.
  let transportCalls = 0;
  const pipeline = (url: string) => {
    assertWithinSecurityScope(scope, context, { phase: 'action', url });
    transportCalls++;
    throw new Error('transport denied');
  };
  assert.throws(() => pipeline('https://outside.example.test/'), denied);
  assert.equal(transportCalls, 0);
  assert.throws(() => pipeline(origin + '/item'), /transport denied/);
  assert.equal(transportCalls, 1);
});
