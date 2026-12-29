import type { Step } from '../types';
import type { AiDestination } from './ai-providers';
import type { SecurityStatus } from './security-catalog';
import type { WorkspacePlanningDraft } from './workspace-planning';

export const WORKSPACE_TASK_STATUSES = [
  'PLANNING', 'AWAITING_CONFIRMATION', 'RUNNING', 'WAITING_RUN', 'SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED'
] as const;
export type WorkspaceTaskStatus = typeof WORKSPACE_TASK_STATUSES[number];
export type WorkspaceStepKind = 'CREATE_CHECK' | 'USE_CHECK' | 'RUN_CHECK' | 'PASSIVE_ANALYSIS' | 'REPORT' | 'CREATE_BROWSER_CHECK' | 'CREATE_HTTP_CHECKS' | 'CREATE_SQL_CHECK' | 'CREATE_SUITE' | 'RUN_SUITE' | 'CREATE_SCHEDULE' | 'UPDATE_SCHEDULE' | 'PREPARE' | 'EXECUTE';
export type WorkspaceStepStatus = 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'SKIPPED';

export type ShopWorkspaceFixture = { origin: string; connections: { id: string; name: string }[]; timezone: string };
export type ShopWorkspaceKind = 'SHOP_CHECKOUT' | 'SHOP_RERUN' | 'SHOP_RESCHEDULE';
export type ShopWorkspaceWorkflow = { kind: 'SHOP_CHECKOUT'; connectionId: string; dailyTime: string; timezone: string }
  | { kind: 'SHOP_RERUN'; sourceTaskId: string }
  | { kind: 'SHOP_RESCHEDULE'; sourceTaskId: string; dailyTime: string; timezone: string };
export type GenericWorkspaceWorkflow = { kind: 'GENERIC'; targetCheckId?:string };
export type WorkspaceWorkflow = ShopWorkspaceWorkflow | GenericWorkspaceWorkflow;
export const GENERIC_OPERATION_KINDS = ['DISCOVER','DISCOVERY_EDIT','CREATE_DRAFT','EDIT_DRAFT','VIEW_CHECK','ANSWER','CREATE_CHECK', 'EDIT_CHECK', 'RUN_CHECK', 'RUN_SUITE', 'RESCHEDULE', 'HISTORY', 'COMPARE_RUNS', 'USES_VARIABLE', 'PASSIVE_ANALYSIS', 'UNTESTED_ENDPOINTS', 'CREATE_WORKFLOW', 'CREATE_SUITE', 'CREATE_SCHEDULE', 'ANALYZE_FAILURE', 'FAILURE_TRENDS', 'DRAFT_ISSUE', 'CREATE_MONITOR', 'CLARIFY'] as const;
export type GenericWorkspaceOperationKind = typeof GENERIC_OPERATION_KINDS[number];
export type GenericWorkspaceOperation = {
  kind: GenericWorkspaceOperationKind;
  checkId?: string; suiteId?: string; scheduleId?: string; name?: string; url?: string; steps?: Step[]; appendSteps?: Step[]; httpAssertions?: { stepIndex: number; assertions: Record<string, unknown>[] }[]; replaceHttpAssertion?: { stepIndex: number; assertionIndex: number; expected: string | number | boolean }; run?: boolean; passive?: boolean;
  dataCaseIndex?: number; cron?: string; timezone?: string; variableName?: string; runIds?: string[]; hours?: number; checkName?: string;
  status?: 'FAILED' | 'PASSED' | 'ALL'; endpointIds?: string[]; ruleIds?: string[];
  checks?: { key: string; name: string; url: string; steps: Step[] }[];
  mappings?: { sourceKey: string; outputVariable: string; targetKey: string; targetVariable: string; required: boolean; expectedType?: string }[];
  schedule?: { name: string; cron: string; timezone: string };
  runId?:string; days?:number; targetKind?:'check'|'suite'; targetId?:string; intervalMinutes?:number; failureThreshold?:number; recoveryThreshold?:number; destinationIds?:string[];
  testId?: string; question?: string; answer?: string; edits?: Array<{kind:string; index?:number; from?:number; to?:number; steps?:Step[]; patch?:Record<string,unknown>}>;
};
export type ShopWorkspacePlan = { kind: ShopWorkspaceKind; connectionId: string; connectionRevision: string | number; dailyTime: string; timezone: string; productName: string; price: number; sourceTaskId?: string; sourcePlanVersion?: string; suiteId?: string; scheduleId?: string | null; previousCron?: string | null };
export type WorkspaceContext = {
  projectId: string; environmentId: string;
  provider: AiDestination | null; providers: AiDestination[];
  scope: { active: boolean; origins: string[]; revision?: number }; canManage: boolean;
  shopFixture?: ShopWorkspaceFixture | null;
  contextPreview?: { checksCount?: number; endpointsCount?: number; rulesCount?: number; findingsCount?: number };
};
export type WorkspaceSession = {
  id: string; title: string; projectId: string; environmentId: string;
  providerId: string | null; contextConsent?: {providerId:string;providerRevision:number;destination:string;scopeRevision:number;version:1}|null; createdAt: string; updatedAt: string;
};
export type WorkspacePlan = {
  targetUrl: string; expectedStatus: number; checkId: string | null; timeoutMs?: number; explanation?: string;
  steps: { kind: WorkspaceStepKind; title: string }[];
  workflow?: ShopWorkspacePlan;
  operation?: GenericWorkspaceOperation;
  details?: Record<string, unknown>;
  checks?: WorkspacePlanCheck[];
};
export type WorkspacePlanCheck = { name: string; kind: 'BROWSER' | 'HTTP_PRODUCT' | 'HTTP_ORDER' | 'SQL'; assertions: string[] };
export type WorkspaceCheckOutcome = { checkId: string; name: string; runId?: string | null; status: string; durationMs?: number | null };
export type WorkspaceStep = { kind: WorkspaceStepKind; status: WorkspaceStepStatus; result?: object | null };
export type WorkspaceReport = {
  functionalStatus: string; httpStatus: number | null; durationMs: number | null;
  passiveResults: { ruleId: string; status: SecurityStatus; evidence: unknown; endpointId?: string }[];
  findings?: { ruleId: string; endpointId?: string; status: 'DETECTED' | 'CONFIRMED' | 'RESOLVED' | 'FALSE_POSITIVE' | 'RISK_ACCEPTED'; severity: 'LOW' | 'MEDIUM' }[];
  genericResult?: Record<string, unknown>;
  recommendations: string[]; summary: string; checks?: WorkspaceCheckOutcome[]; suiteId?: string | null; suiteRunId?: string | null; scheduleId?: string | null; cron?: string | null; timezone?: string | null; orderId?: string | null;
  links: { checkId?: string | null; runId?: string | null; projectId: string; environmentId: string; suiteId?: string | null; suiteRunId?: string | null; scheduleId?: string | null; checkIds?: string[]; runIds?: string[] };
};
export type WorkspaceTask = {
  id: string; sessionId: string; prompt: string; status: WorkspaceTaskStatus; model: string; modelCalls?: number;
  providerName: string; language: 'ru' | 'en'; plan: WorkspacePlan | null; planVersion: string | null;
  steps: WorkspaceStep[]; checkId: string | null; runId: string | null; report: WorkspaceReport | null;
  planningDraft?: WorkspacePlanningDraft | null;
  errorCode: string | null; createdAt: string; updatedAt: string; suiteId?: string | null; suiteRunId?: string | null; scheduleId?: string | null;
};
export type WorkspaceSessionDetail = { session: WorkspaceSession; tasks: WorkspaceTask[]; currentCheck?:{id:string;name:string;stepCount:number}|null };
export type WorkspaceTaskInput = {
  prompt: string; targetUrl?: string; expectedStatus?: number; language: 'ru' | 'en';
  providerId: string; providerRevision: number; clientRequestId?: string; confirmedContext: boolean; rememberContext?: boolean; workflow?: WorkspaceWorkflow;
};

export function workspaceTaskActive(status: WorkspaceTaskStatus): boolean {
  return ['PLANNING', 'AWAITING_CONFIRMATION', 'RUNNING', 'WAITING_RUN'].includes(status);
}
export function workspaceTaskPolling(status: WorkspaceTaskStatus): boolean {
  return ['PLANNING', 'RUNNING', 'WAITING_RUN'].includes(status);
}
export function workspaceProvider(context: WorkspaceContext | undefined, overrideId: string | null): AiDestination | null {
  if (!context) return null;
  if (!overrideId) return context.provider;
  // Never silently fall back to another provider when an explicit choice disappeared.
  return context.providers.find(provider => provider.id === overrideId) ?? null;
}
export function workspaceTaskLinks(task: WorkspaceTask, projectId: string, environmentId: string): { check?: string; run?: string; suite?: string; suiteRun?: string; schedule?: string; checks?: { href: string; label: string }[]; runs?: { href: string; label: string }[]; security: string } {
  const links = task.report?.links;
  const same = !links || (links.projectId === projectId && links.environmentId === environmentId);
  const checkId = same ? links?.checkId ?? task.checkId : null;
  const runId = same ? links?.runId ?? task.runId : null;
  const suiteId = same ? links?.suiteId ?? task.report?.suiteId ?? task.suiteId : null;
  const suiteRunId = same ? links?.suiteRunId ?? task.report?.suiteRunId ?? task.suiteRunId : null;
  const scheduleId = same ? links?.scheduleId ?? task.report?.scheduleId ?? task.scheduleId : null;
  const checks = same ? task.report?.checks ?? [] : [];
  const checkLinks = checks.filter(row => row.checkId && row.checkId !== checkId).map(row => ({ href: '/tests/' + encodeURIComponent(row.checkId) + '/edit', label: row.name }));
  const runLinks = checks.filter(row => row.runId && row.runId !== runId).map(row => ({ href: '/runs/' + encodeURIComponent(row.runId!), label: row.name }));
  const projectBase = '/projects/' + encodeURIComponent(projectId);
  return {
    ...(suiteId ? { suite: projectBase + '/suites?suiteId=' + encodeURIComponent(suiteId) } : {}),
    ...(suiteRunId ? { suiteRun: projectBase + '/suite-runs/' + encodeURIComponent(suiteRunId) } : {}),
    ...(scheduleId ? { schedule: '/schedules/' + encodeURIComponent(scheduleId) + '/history' } : {}),
    ...(checkLinks.length ? { checks: checkLinks } : {}),
    ...(runLinks.length ? { runs: runLinks } : {}),
    ...(checkId ? { check: '/tests/' + encodeURIComponent(checkId) + '/edit' } : {}),
    ...(runId ? { run: '/runs/' + encodeURIComponent(runId) } : {}),
    security: '/projects/' + encodeURIComponent(projectId) + '/security?environmentId=' + encodeURIComponent(environmentId)
  };
}

export function workspaceClientRequestId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
  const value = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [value.slice(0, 8), value.slice(8, 12), value.slice(12, 16), value.slice(16, 20), value.slice(20)].join('-');
}

const WORKSPACE_ERROR_CODES = new Set([
  'TARGET_REQUIRED', 'INVALID_TARGET', 'INVALID_STATUS', 'INVALID_PROMPT', 'UNSUPPORTED_TASK', 'SCOPE_DENIED',
  'PROVIDER_CHANGED', 'CONSENT_REQUIRED', 'CONTEXT_CHANGED', 'PLAN_STALE', 'CHECK_CHANGED', 'BUSY', 'LIMIT', 'TIMEOUT', 'UNKNOWN_RESULT',
  'NO_OBSERVATION', 'FUNCTIONAL_FAILED', 'FORBIDDEN', 'NOT_FOUND', 'INVALID_INPUT', 'INVALID_RESPONSE', 'WORKSPACE_UNAVAILABLE',
  'SHOP_FIXTURE_REQUIRED', 'INVALID_WORKFLOW', 'INVALID_CONNECTION', 'INVALID_SCHEDULE', 'UNSAFE_TASK', 'INVALID_OPERATION', 'INVALID_STEP', 'PLAN_INVALID', 'REPAIR_STALE'
]);
export function workspaceErrorCode(error: unknown): string | undefined {
  const code = typeof error === 'string' ? error : (error as { response?: { data?: { code?: string } } })?.response?.data?.code;
  return typeof code === 'string' && WORKSPACE_ERROR_CODES.has(code) ? code : undefined;
}
export function workspaceDailyTime(prompt: string): string | undefined {
  const values = [...new Set([...prompt.matchAll(/\b([01]\d|2[0-3]):([0-5]\d)\b/g)].map(match => match[0]))];
  return values.length === 1 ? values[0] : undefined;
}

/** Conservative UI suggestion only. The server independently validates the fixed recipe and scope. */
export function workspaceLooksLikeCheckout(prompt: string): boolean {
  return /(?:заказ|order)/i.test(prompt) && /(?:корзин|оформлен|checkout|cart)/i.test(prompt) && /(?:^|[^0-9])(?:3200|3[ \u00a0]200)(?:[^0-9]|$)/.test(prompt) && Boolean(workspaceDailyTime(prompt));
}

/** Only completed, same-dialog shop tasks with a real Suite and schedule are selectable. The backend revalidates the current objects. */
export function workspaceShopSources(tasks: WorkspaceTask[], sessionId: string | null, projectId: string, environmentId: string): WorkspaceTask[] {
  return tasks.filter(task => !!sessionId && task.sessionId === sessionId && task.status === 'SUCCEEDED'
    && task.plan?.workflow?.kind === 'SHOP_CHECKOUT' && !!task.planVersion && !!task.report?.suiteId
    && !!task.report?.scheduleId && !!task.report?.suiteRunId && !!task.report.orderId && task.report.functionalStatus === 'PASSED'
    && task.report.checks?.length === 4 && task.report.checks.every(check => check.status === 'PASSED' && !!check.runId)
    && task.report.links.projectId === projectId && task.report.links.environmentId === environmentId);
}

/** Suggest a supported follow-up only for unambiguous explicit intent. Selection and approval remain with the user. */
export function workspaceFollowupKind(prompt: string): 'SHOP_RERUN' | 'SHOP_RESCHEDULE' | undefined {
  const change = /(?:перенес|перенёс|перенести|измени|изменить|change|move|reschedule|поменяй|обнови)/i.test(prompt) && /(?:расписани|врем[яени]|schedule|time)/i.test(prompt) && Boolean(workspaceDailyTime(prompt));
  const rerun = /(?:повторн|повтори|повторить|перезапус|заново|ещ[её] раз|rerun|run again|repeat)/i.test(prompt) && /(?:проверк|сценари|suite|тест|check|test|workflow)/i.test(prompt);
  return change === rerun ? undefined : change ? 'SHOP_RESCHEDULE' : 'SHOP_RERUN';
}

export type WorkspaceBrowserApproval={version:2;readOnly:true;automaticDiscovery:true;environmentId:string|null;scopeWrite:boolean;isolationWrite:boolean;scopeRevision:number;isolationRevision:number;scope:{origins:string[];expiresAt:string;requestBudget:number;requestTimeoutMs:number;runTimeoutMs:number;projectRequestsPerMinute:number;originRequestsPerMinute:number};isolation:{origins:string[];dependencyOrigins:string[];expiresAt:string;requestBudget:number;requestTimeoutMs:number;runTimeoutMs:number;allowSavedAuthentication:false;maxConcurrency:1}};
export type WorkspaceBootstrapInput = ({kind:'PROJECT_BROWSER';projectName:string;environmentName:string;baseUrl:string;dependencyOrigins:string[]}|{kind:'BROWSER_ACCESS';projectId:string;environmentName:string;baseUrl:string;dependencyOrigins:string[]}|{ kind: 'PROJECT'; projectName: string; environmentName: string } | { kind: 'PROJECT_ONLY'; projectName: string } | { kind: 'ENVIRONMENT'; projectId: string; environmentName: string; baseUrl?: string }) & { clientRequestId: string };
export type WorkspaceBootstrapIntent = {
  id: string; kind: 'PROJECT' | 'PROJECT_ONLY' | 'ENVIRONMENT' | 'PROJECT_BROWSER' | 'BROWSER_ACCESS'; browserApproval?:WorkspaceBrowserApproval|null; projectId: string | null; projectName: string; environmentName: string; baseUrl?:string|null;
  status: 'AWAITING_CONFIRMATION' | 'SUCCEEDED'; planVersion: string; expiresAt: string; createdAt: string;
  result: { projectId: string; environmentId: string|null; sessionId: string|null } | null;
};


export type WorkspaceStepSummary = { action: string; target?: string; value?: string; expected?: string; assertions: string[]; captures: string[] };
/** Display only persisted, exact plan values. No derived expectation replaces the backend's typed operation. */
export function workspaceStepSummary(step: Step): WorkspaceStepSummary {
  const assertions = (step.http?.assertions ?? []).map(assertion => [String(assertion.type ?? ''), assertion.name ?? assertion.path, assertion.expectedType ?? (assertion.expected === undefined ? undefined : JSON.stringify(assertion.expected))].filter(value => value != null && value !== '').join(' · '));
  if (step.assertion) assertions.push([step.assertion.type, step.assertion.column, step.assertion.expected].filter(value => value != null && value !== '').join(' · '));
  const captures = [step.saveAs, step.saveResultAs, ...(step.http?.capture ?? []).map(capture => capture.saveAs)].filter((value): value is string => !!value);
  return { action: step.action, target: step.http ? step.http.method + ' ' + step.http.url : step.selector ?? step.sharedBlockId ?? step.databaseConnectionId,
    value: step.sql ?? step.value, expected: step.expected, assertions, captures };
}

/** The title is derived from the first user request without a second model call. */
export function workspaceDialogTitle(prompt: string): string {
  const normalized = prompt.trim().replace(/[\s\u0000-\u001f\u007f]+/g, ' ');
  if (Array.from(normalized).length <= 64 && normalized.length <= 100) return normalized;
  let bounded = '';
  for (const point of normalized) { if (Array.from(bounded).length >= 61 || bounded.length + point.length > 99) break; bounded += point; }
  return bounded.trimEnd() + '…';
}

/** A functional run must never present an empty security report unless that analysis was requested. */
export function workspaceTaskHasSecurity(task: Pick<WorkspaceTask, 'plan' | 'report'>): boolean {
  return Boolean(task.report && (task.plan?.operation?.kind === 'PASSIVE_ANALYSIS' || task.plan?.operation?.passive === true
    || task.report.passiveResults?.length || task.report.findings?.length || task.plan?.workflow && task.plan.workflow.kind !== 'SHOP_RESCHEDULE'
    || !task.plan?.operation && task.plan?.steps.some(step => step.kind === 'PASSIVE_ANALYSIS')));
}

/** Session snapshots and independent polls can arrive in either order. Never
 * discard a newer task state or remove a just-created task because a GET
 * started before its POST completed. RUNNING/WAITING_RUN can legitimately
 * alternate, so only reject phase regressions when timestamps tie. */
export function workspaceLatestTask(current: WorkspaceTask, incoming: WorkspaceTask): WorkspaceTask {
  if (current.id !== incoming.id || current.sessionId !== incoming.sessionId) return current;
  if (!workspaceTaskActive(current.status) && workspaceTaskActive(incoming.status)) return current;
  const oldTime = Date.parse(current.updatedAt), newTime = Date.parse(incoming.updatedAt);
  if (Number.isFinite(oldTime) && Number.isFinite(newTime) && oldTime > newTime) return current;
  if (oldTime === newTime) {
    const phase = (status: WorkspaceTaskStatus) => status === 'PLANNING' ? 0 : status === 'AWAITING_CONFIRMATION' ? 1 : workspaceTaskActive(status) ? 2 : 3;
    if (phase(current.status) > phase(incoming.status)) return current;
  }
  return incoming;
}
export function workspaceMergeSession(current: WorkspaceSessionDetail | undefined, incoming: WorkspaceSessionDetail): WorkspaceSessionDetail {
  if (!current || current.session.id !== incoming.session.id) return incoming;
  const tasks = new Map(current.tasks.map(task => [task.id, task]));
  for (const task of incoming.tasks) {
    const previous = tasks.get(task.id);
    tasks.set(task.id, previous ? workspaceLatestTask(previous, task) : task);
  }
  return { ...incoming, tasks: [...tasks.values()] };
}
/** An immutable plan refused for stale context has to be replaced, not retried. */
export function workspaceConfirmationStale(code?: string): boolean {
  return code != null && ['PLAN_STALE', 'CONTEXT_CHANGED', 'PROVIDER_CHANGED', 'CHECK_CHANGED', 'SCOPE_DENIED'].includes(code);
}

/** A clarification completed a conversation turn, not the requested QA work. */
export function workspaceTaskNeedsClarification(task: Pick<WorkspaceTask,'status'|'plan'>): boolean {
  return task.status === 'SUCCEEDED' && task.plan?.operation?.kind === 'CLARIFY';
}

export function workspaceDialogueLanguage(prompt:string,fallback:'ru'|'en'):'ru'|'en'{const ru=(prompt.match(/[А-Яа-яЁё]/gu)??[]).length;const latin=(prompt.match(/[A-Za-z]/g)??[]).length;if(ru>=3)return 'ru';if(latin>=5)return 'en';return fallback;}
