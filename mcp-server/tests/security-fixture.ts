export const token = 'wts_synthetic-token-only';
export const projectId = 'project-fixture';
export const environmentId = 'environment-fixture';
export const endpointId = 'endpoint-fixture';
export const origin = 'https://fixture.example.test';
export const time = '2030-01-01T00:00:00.000Z';
export const scope = { enabled: true, active: true, collectTraffic: true, expiresAt: time, origins: [origin] };
export const rule = {
  id: 'headers-hsts', category: 'headers', title: 'server arbitrary text synthetic-title',
  description: 'server arbitrary text synthetic-description', remediation: 'server arbitrary text synthetic-remediation',
  owasp: ['A02:2025']
};
export const result = { ruleId: rule.id, category: 'headers', status: 'FAIL', evidence: { code: 'HEADER_ABSENT' }, observedAt: time };
export const finding = {
  id: 'finding-fixture', ruleId: rule.id, status: 'DETECTED', severity: 'MEDIUM',
  firstDetectedAt: time, lastDetectedAt: time, occurrences: 1, historyCount: 1, latestSuccessfulRecheckAt: null, latestEvidence: result.evidence
};
export const endpoint = { id: endpointId, origin, method: 'GET', path: '/api/v1/{value}', latestResults: [result], findings: [finding] };
export const identity = { projectId, environmentId };
export const context = {
  ...identity, scope, offset: 0, limit: 25, total: 1, outOfScopeCount: 0,
  items: [endpoint], rules: [rule], limitations: ['PASSIVE_STORED_EVIDENCE_ONLY','NO_ACTIVE_REQUESTS','NO_VULNERABILITY_OR_COVERAGE_GUARANTEE',
    'PATH_SEGMENTS_GENERALIZED','UNKNOWN_EVIDENCE_NOT_TESTED','OWNER_REVIEW_FOR_PLAN_CHANGES','HISTORY_SAMPLE_MAX_10_PER_ENDPOINT'],
  coverage: { evaluated: 1, total: 20, applicableTested: 1 },
  results: { PASS: 0, FAIL: 1, NOT_TESTED: 0, 'N/A': 0 },
  findingStatuses: { DETECTED: 1, CONFIRMED: 0, RESOLVED: 0, FALSE_POSITIVE: 0, RISK_ACCEPTED: 0 },
  openFindings: 1
};
export const details = { ...identity, scope, items: [{ ...endpoint, history: [result] }], rules: [rule], limitations: [] };
