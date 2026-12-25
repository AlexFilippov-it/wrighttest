import { safeEvidence, type SecurityAnalysisResult, type SecurityCategory, type SecurityRule, type SecurityEndpoint, type FindingStatus, type FindingSeverity, type SecurityStatus } from './security-catalog';

export type AiResult = Pick<SecurityAnalysisResult, 'ruleId' | 'category' | 'status' | 'evidence' | 'observedAt'>;
export type AiEndpoint = Pick<SecurityEndpoint, 'id' | 'origin' | 'path'> & {
  method: string;
  latestResults: AiResult[];
  findings: { id: string; ruleId: string; status: FindingStatus; severity: FindingSeverity; firstDetectedAt: string; lastDetectedAt: string; occurrences: number; historyCount?: number; latestEvidence: AiResult['evidence'] | null }[];
  history?: AiResult[];
};
export type AiContext = {
  projectId: string; environmentId: string;
  scope: { enabled: boolean; collectTraffic: boolean; active: boolean; expiresAt: string | null; origins: string[] };
  offset: number; limit: number; total: number; outOfScopeCount: number;
  items: AiEndpoint[]; rules: SecurityRule[];
  coverage: { evaluated: number; total: number; applicableTested: number };
  results?: Record<SecurityStatus, number>;
  findingStatuses?: Record<FindingStatus, number>;
  openFindings?: number;
  limitations: string[];
};
export type AiDetails = Pick<AiContext, 'items' | 'rules' | 'limitations'>;
export type SecurityReadToken = { id: string; name: string; tokenPrefix: string; createdAt: string; lastUsedAt: string | null; expiresAt: string | null; revokedAt: string | null };
export type SecurityReadTokenCreated = SecurityReadToken & { token: string };
export const AI_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH'] as const;
export type AiPriority = typeof AI_PRIORITIES[number];
export type AiSelection = { endpointId: string; ruleIds: string[] };
export type AiPlanItem = AiSelection & { priority: AiPriority; rationale: string };
export type AiPlan = { items: AiPlanItem[]; additionalObservations: string[] };
const MAX_PLAN_BYTES = 64 * 1024;
export const AI_TEXT_MAX = 500;
export const AI_PLAN_BYTES = MAX_PLAN_BYTES;
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key));
const textValid = (value: unknown): value is string => typeof value === 'string' && value.length <= AI_TEXT_MAX && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
export type AiPlanErrorCode = 'size' | 'json' | 'fields' | 'unknownIds' | 'limits';
export class AiPlanError extends Error {
  constructor(public readonly code: AiPlanErrorCode) { super(code); }
}
export function parseAiPlan(text: string, knownEndpointIds: ReadonlySet<string>, knownRuleIds: ReadonlySet<string>): AiPlan {
  if (new TextEncoder().encode(text).length > MAX_PLAN_BYTES) throw new AiPlanError('size');
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new AiPlanError('json'); }
  if (!isRecord(parsed) || !exactKeys(parsed, ['items', 'additionalObservations']) || !Array.isArray(parsed.items) || !Array.isArray(parsed.additionalObservations)) throw new AiPlanError('fields');
  if (parsed.items.length < 1 || parsed.items.length > 20 || parsed.additionalObservations.length > 20 || !parsed.additionalObservations.every(textValid)) throw new AiPlanError('limits');
  const seen = new Set<string>();
  const items = parsed.items.map((item): AiPlanItem => {
    if (!isRecord(item) || !exactKeys(item, ['endpointId', 'ruleIds', 'priority', 'rationale']) || typeof item.endpointId !== 'string' || !Array.isArray(item.ruleIds) || !item.ruleIds.every(id => typeof id === 'string') || !AI_PRIORITIES.includes(item.priority as AiPriority) || typeof item.rationale !== 'string') throw new AiPlanError('fields');
    if (!knownEndpointIds.has(item.endpointId) || !item.ruleIds.every(id => knownRuleIds.has(id))) throw new AiPlanError('unknownIds');
    if (seen.has(item.endpointId) || item.ruleIds.length < 1 || item.ruleIds.length > knownRuleIds.size || new Set(item.ruleIds).size !== item.ruleIds.length || !textValid(item.rationale)) throw new AiPlanError('limits');
    seen.add(item.endpointId);
    return { endpointId: item.endpointId, ruleIds: [...item.ruleIds], priority: item.priority as AiPriority, rationale: item.rationale };
  });
  return { items, additionalObservations: [...parsed.additionalObservations] };
}
export function planTemplate(endpointId = '<existing-endpoint-id>', ruleId = '<existing-rule-id>'): string {
  return JSON.stringify({ items: [{ endpointId, ruleIds: [ruleId], priority: 'LOW', rationale: '' }], additionalObservations: [] }, null, 2);
}
export function planSelections(items: AiPlanItem[], selected: ReadonlySet<string>, knownEndpointIds: ReadonlySet<string>, knownRuleIds: ReadonlySet<string>): AiSelection[] {
  const chosen = items.filter(item => selected.has(item.endpointId));
  const validated = parseAiPlan(JSON.stringify({ items: chosen, additionalObservations: [] }), knownEndpointIds, knownRuleIds);
  return validated.items.map(({ endpointId, ruleIds }) => ({ endpointId, ruleIds }));
}
function projectEvidence(evidence: AiResult['evidence'] | null | undefined) {
  if (!evidence) return null;
  const safe = safeEvidence(evidence);
  return { code: safe.code, ...Object.fromEntries(safe.values) };
}
function projectResult(result: AiResult) {
  return { ruleId: result.ruleId, category: result.category, status: result.status, evidence: projectEvidence(result.evidence), observedAt: result.observedAt ?? null };
}
function projectEndpoint(item: AiEndpoint) {
  return { id: item.id, origin: item.origin, method: item.method, path: item.path,
    latestResults: item.latestResults.map(projectResult), findings: item.findings.map(f => ({ id: f.id, ruleId: f.ruleId, status: f.status, severity: f.severity, firstDetectedAt: f.firstDetectedAt, lastDetectedAt: f.lastDetectedAt, occurrences: f.occurrences, historyCount: f.historyCount, latestEvidence: projectEvidence(f.latestEvidence) })),
    ...(item.history ? { history: item.history.map(projectResult) } : {}) };
}
export function safeContextPreview(context: AiContext, details?: AiDetails): string {
  // Project only documented safe metadata fields. No token, credentials,
  // request/response payload, user notes, or unknown keys are copied.
  const projectRules = (rules: SecurityRule[]) => rules.map(r => ({ id: r.id, category: r.category, title: r.title, description: r.description, remediation: r.remediation, owasp: (r.owasp ?? []).filter(code => /^A\d{2}:2025$/.test(code)) }));
  return JSON.stringify({ untrustedData: true, caveat: 'PASSIVE_STORED_EVIDENCE_ONLY_NO_ACTIVE_REQUESTS_NO_VULNERABILITY_GUARANTEE', projectId: context.projectId, environmentId: context.environmentId,
    scope: { enabled: context.scope.enabled, active: context.scope.active, collectTraffic: context.scope.collectTraffic, expiresAt: context.scope.expiresAt, origins: context.scope.origins },
    offset: context.offset, limit: context.limit, total: context.total, outOfScopeCount: context.outOfScopeCount,
    coverage: { evaluated: context.coverage.evaluated, total: context.coverage.total, applicableTested: context.coverage.applicableTested },
    ...(context.results ? { results: { PASS: context.results.PASS, FAIL: context.results.FAIL, NOT_TESTED: context.results.NOT_TESTED, 'N/A': context.results['N/A'] } } : {}),
    ...(context.findingStatuses ? { findingStatuses: { DETECTED: context.findingStatuses.DETECTED, CONFIRMED: context.findingStatuses.CONFIRMED, RESOLVED: context.findingStatuses.RESOLVED, FALSE_POSITIVE: context.findingStatuses.FALSE_POSITIVE, RISK_ACCEPTED: context.findingStatuses.RISK_ACCEPTED } } : {}),
    ...(context.openFindings === undefined ? {} : { openFindings: context.openFindings }),
    items: context.items.map(projectEndpoint), rules: projectRules(context.rules), limitations: context.limitations,
    ...(details ? { details: { items: details.items.map(projectEndpoint), rules: projectRules(details.rules), limitations: details.limitations } } : {}) }, null, 2);
}
