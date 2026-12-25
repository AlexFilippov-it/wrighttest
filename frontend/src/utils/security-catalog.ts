export const SECURITY_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'TRACE'] as const;
export type SecurityMethod = typeof SECURITY_METHODS[number];
export const SECURITY_CATEGORIES = ['headers', 'cors', 'https', 'cookies', 'authorization', 'contract'] as const;
export type SecurityCategory = typeof SECURITY_CATEGORIES[number];
export type SecurityStatus = 'PASS' | 'FAIL' | 'NOT_TESTED' | 'N/A';
export type SecurityEndpoint = {
  id: string;
  origin: string;
  method: SecurityMethod;
  path: string;
  sources: ('manual' | 'openapi' | 'traffic')[];
  lastObservedAt: string | null;
  checks: { id: string; name: string }[];
  hasResults: boolean;
};
export type SecurityEndpointInput = Pick<SecurityEndpoint, 'origin' | 'method' | 'path'>;
export type SecurityRule = { id: string; category: SecurityCategory; title: string; description: string; remediation: string; owasp?: string[] };
export type SecurityAnalysisResult = {
  id: string;
  endpointId: string;
  category: SecurityCategory;
  ruleId: string;
  status: SecurityStatus;
  evidence: { code: string; count?: number; total?: number; status?: number; expectedStatus?: number; validFrom?: string; validTo?: string; protocol?: string };
  createdAt: string;
  runId?: string | null;
  observedAt?: string | null;
  endpoint?: Pick<SecurityEndpoint, 'id' | 'origin' | 'method' | 'path'>;
};
const evidenceCodes = new Set([
  'NO_OBSERVATION', 'NO_METADATA', 'HEADER_PRESENT', 'HEADER_ABSENT', 'NOT_HTML', 'NO_COOKIES', 'COOKIE_FLAG_PRESENT', 'COOKIE_FLAG_ABSENT',
  'HTTPS_OBSERVED', 'HTTP_OBSERVED', 'NOT_HTTPS', 'CSP_FRAME_POLICY_UNKNOWN', 'NO_CORS_HEADER', 'CORS_WILDCARD_CREDENTIALS', 'CORS_PUBLIC_WILDCARD',
  'CORS_ALLOWED_ORIGIN_CONTEXT_UNKNOWN', 'TLS_METADATA_UNAVAILABLE', 'COOKIE_SESSION_CONTEXT_UNAVAILABLE', 'EXPECTED_DENIAL_STATUS_PASSED', 'EXPECTED_DENIAL_STATUS_FAILED', 'SAMESITE_UNSPECIFIED', 'SAMESITE_EXPLICIT', 'AUTHORIZATION_CONTEXT_UNAVAILABLE', 'STATUS_ASSERTION_PASSED', 'STATUS_ASSERTION_FAILED', 'JSON_ASSERTIONS_PASSED', 'JSON_ASSERTIONS_FAILED', 'TLS_CERT_VALID_AT_OBSERVATION', 'TLS_CERT_EXPIRED_AT_OBSERVATION', 'TLS_CERT_NOT_YET_VALID_AT_OBSERVATION', 'TLS_TRUST_VERIFIED', 'TLS_TRUST_NOT_VERIFIED', 'TLS_PROTOCOL_MODERN', 'TLS_PROTOCOL_LEGACY', 'SESSION_COOKIE_CONTEXT_OBSERVED', 'SESSION_COOKIE_FLAG_PRESENT', 'SESSION_COOKIE_FLAG_ABSENT', 'SESSION_SAMESITE_UNSPECIFIED', 'SESSION_SAMESITE_EXPLICIT', 'SESSION_SAMESITE_NONE_WITHOUT_SECURE'
]);
export function validSecurityPath(path: string) {
  if (path === '/') return true;
  if (!path.startsWith('/') || path.length > 1000) return false;
  const segments = path.slice(1).replace(/\/$/, '').split('/');
  return segments.length <= 30 && segments.every(segment => /^(?:[A-Za-z0-9][A-Za-z0-9_.-]{0,80}|\{[A-Za-z][A-Za-z0-9_]{0,39}\})$/.test(segment));
}
function asObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
const tlsProtocols = new Set(['TLSv1', 'TLSv1.1', 'TLSv1.2', 'TLSv1.3', 'SSLv2', 'SSLv3', 'unknown']);
const safeUtcDate = (value: unknown): value is string => typeof value === 'string' && value.length <= 40 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value) && Number.isFinite(Date.parse(value));
export function safeEvidence(result: SecurityAnalysisResult['evidence']): { code: string; values: [string, number | string][] } {
  const values: [string, number | string][] = (['count', 'total', 'status', 'expectedStatus'] as const).flatMap(key => typeof result[key] === 'number' && Number.isFinite(result[key]) ? [[key, result[key]!] as [string, number]] : []);
  for (const key of ['validFrom', 'validTo'] as const) if (safeUtcDate(result[key])) values.push([key, result[key]!]);
  if (typeof result.protocol === 'string' && tlsProtocols.has(result.protocol)) values.push(['protocol', result.protocol]);
  return { code: evidenceCodes.has(result.code) ? result.code : '', values };
}
export function parseLocalSpecification(text: string): Record<string, unknown> {
  if (new TextEncoder().encode(text).length > 512 * 1024) throw new Error('Specification too large');
  const spec = asObject(JSON.parse(text));
  const paths = asObject(spec?.paths);
  if (!spec || !paths || !(typeof spec.openapi === 'string' && /^3\./.test(spec.openapi) || spec.swagger === '2.0')) throw new Error('Invalid specification');
  if (spec.swagger === '2.0' && spec.basePath !== undefined && spec.basePath !== '/') throw new Error('Unsupported base path');
  // Only declarations are needed by the backend importer. Do not send examples,
  // parameter values, headers, credentials, responses or reference URLs.
  const declarations: Record<string, Record<string, object>> = Object.create(null);
  let count = 0;
  for (const [path, value] of Object.entries(paths)) {
    const item = asObject(value);
    if (!item || '$ref' in item) continue;
    for (const method of SECURITY_METHODS) {
      const lower = method.toLowerCase();
      const operation = asObject(item[lower]);
      if (!operation || '$ref' in operation) continue;
      if (!validSecurityPath(path) || ++count > 100) throw new Error('Invalid operation');
      (declarations[path] ??= Object.create(null))[lower] = {};
    }
  }
  if (!count) throw new Error('No supported operations');
  const reduced = spec.swagger === '2.0' ? { swagger: '2.0', paths: declarations } : { openapi: '3.0.0', paths: declarations };
  return JSON.parse(JSON.stringify(reduced)) as Record<string, unknown>;
}

export const FINDING_STATUSES = ['DETECTED', 'CONFIRMED', 'RESOLVED', 'FALSE_POSITIVE', 'RISK_ACCEPTED'] as const;
export type FindingStatus = typeof FINDING_STATUSES[number];
export const FINDING_REASON_FOR_STATUS = {
  DETECTED: 'RETRIAGE', CONFIRMED: 'CONFIRMED_REVIEW', RESOLVED: 'SUCCESSFUL_RECHECK',
  FALSE_POSITIVE: 'FALSE_POSITIVE_REVIEW', RISK_ACCEPTED: 'RISK_ACCEPTED_REVIEW'
} as const;
export type FindingReason = typeof FINDING_REASON_FOR_STATUS[FindingStatus];
export type FindingSeverity = 'LOW' | 'MEDIUM';
export type SecurityFinding = {
  id: string;
  endpoint: Pick<SecurityEndpoint, 'id' | 'origin' | 'method' | 'path'>;
  ruleId: string;
  category: SecurityCategory;
  severity: FindingSeverity;
  status: FindingStatus;
  firstDetectedAt: string;
  lastDetectedAt: string;
  occurrences: number;
  lastResult: SecurityAnalysisResult | null;
  lastFailResult: SecurityAnalysisResult | null;
  canResolve: boolean;
  latestSuccessfulRecheck: SecurityAnalysisResult | null;
  checks: { id: string; name: string }[];
  historyTotal: number;
  history: { id: string; type: string; fromStatus: FindingStatus | null; toStatus: FindingStatus; reason: string; createdAt: string; occurredAt?: string; resultId?: string | null; actorId?: string | null }[];
};
export type SecurityOverview = {
  endpointCount: number;
  checkedEndpoints: number;
  uncheckedEndpoints: number;
  results: Record<SecurityStatus, number>;
  ruleCoverage: { evaluated: number; total: number; applicableTested: number; notApplicable?: number };
  openBySeverity: Record<FindingSeverity, number>;
  findingStatuses: Record<FindingStatus, number>;
  notEvaluatedPairs?: number;
  recentResults: SecurityAnalysisResult[];
  trend: { date: string; detected: number; resolved: number; reopened: number }[];
};

// Group only the server-filtered page. Every finding retains its own row and ID.
export function groupFindingRows(findings: SecurityFinding[]) {
  const groups = new Map<string, SecurityFinding[]>();
  for (const finding of findings) {
    const key = JSON.stringify([finding.endpoint.id, finding.category]);
    const group = groups.get(key) ?? [];
    group.push(finding);
    groups.set(key, group);
  }
  return [...groups.values()].flatMap(group => group.map((finding, index) => ({
    ...finding, groupSpan: index === 0 ? group.length : 0, groupCount: group.length
  })));
}
