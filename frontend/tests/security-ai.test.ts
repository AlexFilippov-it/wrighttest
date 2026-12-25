import test from 'node:test';
import assert from 'node:assert/strict';
import { AiPlanError, parseAiPlan, planSelections, planTemplate, safeContextPreview, type AiContext } from '../src/utils/security-ai';
const endpointIds = new Set(['endpoint1', 'endpoint2']);
const ruleIds = new Set(['rule1', 'rule2']);
const item = { endpointId: 'endpoint1', ruleIds: ['rule1'], priority: 'LOW' as const, rationale: 'manual review only' };
const plan = { items: [item], additionalObservations: ['suggestion only'] };
test('AI plan strictly validates exact fields, known selections and bounds', () => {
  assert.deepEqual(parseAiPlan(JSON.stringify(plan), endpointIds, ruleIds), plan);
  for (const invalid of [
    { ...plan, command: 'unexpected' }, { ...plan, items: [{ ...item, url: 'https://example.invalid' }] },
    { ...plan, items: [{ ...item, endpointId: 'unknown' }] }, { ...plan, items: [{ ...item, ruleIds: ['unknown'] }] },
    { ...plan, items: [{ ...item, ruleIds: ['rule1', 'rule1'] }] }, { ...plan, items: [item, item] },
    { ...plan, items: [{ ...item, rationale: 'x'.repeat(501) }] }, { ...plan, items: [{ ...item, priority: 'unknown' }] }
  ]) assert.throws(() => parseAiPlan(JSON.stringify(invalid), endpointIds, ruleIds));
});
test('apply selects only existing selected endpoint and rule IDs; prose omitted', () => {
  const items = [item, { ...item, endpointId: 'endpoint2', ruleIds: ['rule2'] }];
  assert.deepEqual(planSelections(items, new Set(['endpoint1']), endpointIds, ruleIds), [{ endpointId: 'endpoint1', ruleIds: ['rule1'] }]);
  assert.throws(() => planSelections(items, new Set(), endpointIds, ruleIds));
});
test('safe copied preview projects documented fields and strips arbitrary payloads', () => {
  const context = {
    projectId: 'project', environmentId: 'environment', scope: { enabled: true, active: true, collectTraffic: false, expiresAt: null, origins: ['https://example.invalid'], token: 'unexpected-sensitive', sessionCookieNames: ['private-cookie-name'] },
    offset: 0, limit: 25, total: 1, outOfScopeCount: 0, coverage: { evaluated: 1, total: 1, applicableTested: 0 }, limitations: ['PASSIVE_STORED_EVIDENCE_ONLY'], rules: [],
    token: 'unexpected-sensitive', items: [{ id: 'endpoint1', origin: 'https://example.invalid', method: 'GET', path: '/items', body: 'unexpected-sensitive', findings: [], latestResults: [{ ruleId: 'rule1', category: 'headers', status: 'NOT_TESTED', evidence: { code: 'NO_OBSERVATION', raw: 'unexpected-sensitive' } }] }]
  } as unknown as AiContext;
  const preview = safeContextPreview(context);
  assert.match(preview, /NO_OBSERVATION/);
  assert.doesNotMatch(preview, /unexpected-sensitive|private-cookie-name|sessionCookieNames|"token"|"body"|"raw"/);
});

test('import reports distinct error categories and template carries only safe placeholder IDs', () => {
  const check = (text: string, code: string) => assert.throws(() => parseAiPlan(text, endpointIds, ruleIds), error => error instanceof AiPlanError && error.code === code);
  check('x'.repeat(65537), 'size');
  check('{bad JSON', 'json');
  check(JSON.stringify({ ...plan, command: 'unexpected' }), 'fields');
  check(JSON.stringify({ ...plan, items: [{ ...item, endpointId: 'unknown' }] }), 'unknownIds');
  check(JSON.stringify({ ...plan, items: [item, item] }), 'limits');
  const template = JSON.parse(planTemplate());
  assert.deepEqual(template, { items: [{ endpointId: '<existing-endpoint-id>', ruleIds: ['<existing-rule-id>'], priority: 'LOW', rationale: '' }], additionalObservations: [] });
});
