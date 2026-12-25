import test from 'node:test';
import assert from 'node:assert/strict';
import type { SecurityEndpoint } from '../src/utils/security-catalog';
import {destinationKind,aiErrorCode,keepSecurityAiPreviewAfterStartFailure,normalizeAiErrorCode,aiInterfaceLanguage,aiPreviewMatchesSelection,aiScopeMatchesConfiguration,groupBuiltInAiAdvice,MAX_AI_ENDPOINTS,normalizeAiEndpointSelection,scopeAiEndpoints,type BuiltInAiAdvice,type BuiltInAiPreview} from '../src/utils/ai-providers';
test('AI destination label distinguishes literal private addresses from public domains',()=>{
 for(const value of ['http://localhost:11434/v1','http://[::1]:11434/v1','http://192.168.10.1:1234/v1','https://172.20.1.1/v1'])assert.equal(destinationKind(value),'LOCAL');
 for(const value of ['https://10.example.test/v1','https://172.32.0.1/v1','https://api.example.test/v1'])assert.equal(destinationKind(value),'REMOTE');
 assert.equal(aiErrorCode({response:{status:409}}),'CONFLICT');
 assert.equal(aiErrorCode({code:'ERR_BAD_REQUEST',response:{status:409}}),'CONFLICT');
 assert.equal(aiErrorCode({response:{status:409,data:{code:'PLAN_STALE'}}}),'PLAN_STALE');assert.equal(normalizeAiErrorCode('UNKNOWN_PROVIDER_ERROR'),'UNAVAILABLE');
});

test('AI analysis selects only explicit allowed unique endpoints and uses the interface locale', () => {
  const endpoints = [
    { id: 'api', method: 'GET', origin: 'https://app.example.test', path: '/api', sources: ['traffic'], lastObservedAt: null, checks: [], hasResults: false },
    { id: 'other', method: 'GET', origin: 'https://app.example.test.evil.test', path: '/api', sources: ['manual'], lastObservedAt: null, checks: [], hasResults: false },
  ] satisfies SecurityEndpoint[];
  const eligible = scopeAiEndpoints(endpoints, ['https://app.example.test']);
  const allowed = new Set(eligible.map(endpoint => endpoint.id));
  assert.deepEqual(normalizeAiEndpointSelection(['api', 'other', 'api'], allowed), ['api']);
  const ids = Array.from({ length: 25 }, (_, n) => 'endpoint-' + n);
  assert.deepEqual(normalizeAiEndpointSelection(ids, new Set(ids)), ids.slice(0, MAX_AI_ENDPOINTS));
  assert.equal(aiInterfaceLanguage('ru-RU'), 'ru');
  assert.equal(aiInterfaceLanguage('en-US'), 'en');
  assert.equal(aiInterfaceLanguage('unknown'), 'en');
});

test('confirmation binds the previewed endpoints and language, not its position in the catalog', () => {
  const preview = { language: 'ru', endpointIds: ['one', 'two'], context: { items: [{ id: 'two' }, { id: 'one' }] } } as BuiltInAiPreview;
  assert.equal(aiPreviewMatchesSelection(preview, ['one', 'two'], 'ru'), true);
  assert.equal(aiPreviewMatchesSelection(preview, ['one', 'two'], 'en'), false);
  assert.equal(aiPreviewMatchesSelection(preview, ['one'], 'ru'), false);
  assert.equal(aiPreviewMatchesSelection(preview, ['one', 'foreign'], 'ru'), false);
  assert.equal(aiPreviewMatchesSelection({ ...preview, endpointIds: ['one', 'one'] }, ['one', 'two'], 'ru'), false);
  assert.equal(aiPreviewMatchesSelection({ ...preview, context: { ...preview.context, items: [preview.context.items[0], preview.context.items[0]] } }, ['one', 'two'], 'ru'), false);
});

test('advice displays three separate directions in order, preserving an explicit empty category', () => {
  const base = { endpointId: 'one', ruleId: 'headers-csp', priority: 'LOW', rationale: 'why', action: 'what' } as const;
  const advice: BuiltInAiAdvice[] = [
    { ...base, direction: 'COVERAGE', draft: { goal: 'Collect a response', expectedResult: 'Save header observation' } },
    { ...base, direction: 'REMEDIATION', latestStatus: 'FAIL' },
  ];
  const groups = groupBuiltInAiAdvice(advice);
  assert.deepEqual(groups.map(group => [group.direction, group.items.length]), [['ANALYSIS', 0], ['REMEDIATION', 1], ['COVERAGE', 1]]);
  assert.deepEqual(groups[2].items[0].draft, advice[0].draft);
});

test('a consent or copied context becomes stale when its allowed scope changes', () => {
  const scope = { enabled: true, active: true, collectTraffic: true, origins: ['https://app.example.test', 'https://other.example.test'], expiresAt: '2027-01-02T03:04:05.000Z' };
  assert.equal(aiScopeMatchesConfiguration(scope, { ...scope, origins: [...scope.origins].reverse(), expiresAt: '2027-01-02T03:04:05Z' }), true);
  assert.equal(aiScopeMatchesConfiguration(scope, { ...scope, origins: scope.origins.slice(0, 1) }), false);
  assert.equal(aiScopeMatchesConfiguration(scope, { ...scope, expiresAt: '2027-01-02T03:04:06Z' }), false);
  assert.equal(aiScopeMatchesConfiguration(scope, { ...scope, collectTraffic: false }), false);
  assert.equal(aiScopeMatchesConfiguration({ ...scope, origins: scope.origins.slice(0, 1) }, scope, true), true);
  assert.equal(aiScopeMatchesConfiguration({ ...scope, origins: ['https://foreign.example.test'] }, scope, true), false);
});

test('uncertain Security AI submission keeps the approved preview for exact manual retry',()=>{
 for(const error of [new Error('lost response'),{response:{status:500}},{response:{status:409}},{response:{status:429}}])assert.equal(keepSecurityAiPreviewAfterStartFailure(error),true);
 for(const status of [400,403,404])assert.equal(keepSecurityAiPreviewAfterStartFailure({response:{status}}),false);
});
