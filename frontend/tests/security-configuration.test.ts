import test from 'node:test';
import assert from 'node:assert/strict';
import { configurationStatus, SECURITY_LIMIT_MAX, toSecurityDraft, validateSecurityDraft, type SecurityConfigurationInput } from '../src/utils/security-configuration';
const now = Date.parse('2027-01-01T00:00:00Z');
const defaults: SecurityConfigurationInput = {
  enabled: false, collectTraffic: false, sessionCookieNames: [], origins: [], expiresAt: null, limits: {
    projectConcurrency: 1, originConcurrency: 1, projectRequestsPerMinute: 10, originRequestsPerMinute: 5,
    requestBudget: 20, runTimeoutMs: 60000, requestTimeoutMs: 5000
  }
};
test('collection requires an explicit true value in the saved draft', () => {
  const draft = toSecurityDraft(defaults);
  assert.equal(validateSecurityDraft(draft, now).input?.collectTraffic, false);
  draft.collectTraffic = true;
  assert.equal(validateSecurityDraft(draft, now).input?.collectTraffic, true);
});
test('disabled configuration accepts empty origins and expiry unchanged', () => {
  assert.deepEqual(validateSecurityDraft(toSecurityDraft(defaults), now), { errors: {}, input: defaults });
});
test('enabled configuration requires valid unique origins and future UTC expiry', () => {
  const draft = { ...toSecurityDraft(defaults), enabled: true };
  assert.deepEqual(validateSecurityDraft(draft, now).errors, { origins: 'origin', expiresAt: 'future' });
  draft.expiresAtText = '2027-01-02T00:00:00Z';
  draft.originsText = 'https://EXAMPLE.com:443/';
  assert.deepEqual(validateSecurityDraft(draft, now).input?.origins, ['https://example.com']);
  draft.originsText += '\nhttps://example.com';
  assert.equal(validateSecurityDraft(draft, now).errors.origins, 'origin');
  for (const invalid of ['https://example.com/path', 'https://*.example.com', 'https://user@example.com', 'https://example.com?x=1', 'https://example.com#fragment']) {
    draft.originsText = invalid;
    assert.equal(validateSecurityDraft(draft, now).errors.origins, 'origin');
  }
  draft.originsText = 'https://example.com';
  draft.expiresAtText = '2027-02-30T00:00:00Z';
  assert.equal(validateSecurityDraft(draft, now).errors.expiresAt, 'date');
});
test('all seven limits require bounded integers and linked limits cannot exceed their parents', () => {
  for (const key of Object.keys(SECURITY_LIMIT_MAX) as (keyof typeof SECURITY_LIMIT_MAX)[]) {
    const draft = toSecurityDraft(defaults);
    for (const invalid of [0, 1.5, null, SECURITY_LIMIT_MAX[key] + 1]) {
      draft.limits[key] = invalid;
      assert.equal(validateSecurityDraft(draft, now).errors[key], 'range');
    }
  }
  const draft = toSecurityDraft(defaults);
  draft.limits.originConcurrency = 2;
  draft.limits.originRequestsPerMinute = 11;
  draft.limits.runTimeoutMs = 100;
  assert.deepEqual(validateSecurityDraft(draft, now).errors, { originConcurrency: 'relation', originRequestsPerMinute: 'relation', requestTimeoutMs: 'relation' });
});
test('saved status separates disabled, expired and enabled configuration only', () => {
  assert.equal(configurationStatus(defaults, now), 'disabled');
  assert.equal(configurationStatus({ ...defaults, enabled: true, expiresAt: '2027-01-01T00:00:00Z' }, now), 'expired');
  assert.equal(configurationStatus({ ...defaults, enabled: true, expiresAt: '2027-01-02T00:00:00Z' }, now), 'configured');
});

test('session cookie identifiers are names only, bounded and case-sensitive', () => {
  const draft = toSecurityDraft(defaults);
  draft.sessionCookieNamesText = 'Session\nsession';
  assert.deepEqual(validateSecurityDraft(draft, now).input?.sessionCookieNames, ['Session', 'session']);
  for (const invalid of ['session=value', 'session;value', 'name with space', 'session\nsession', 'x'.repeat(81)]) {
    draft.sessionCookieNamesText = invalid;
    assert.equal(validateSecurityDraft(draft, now).errors.sessionCookieNames, 'cookieNames');
  }
});
