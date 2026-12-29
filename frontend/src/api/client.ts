import axios from 'axios';
import type {
  DashboardResponse,
  Environment,
  DatabaseConnection,
  DatabaseProvider,
  DatabaseAccessMode,
  NotificationChannel,
  NotificationChannelType,
  Project,
  ProjectMember,
  ProjectAuthProfile,
  ProjectWorkspace,
  ProjectSummary,
  Schedule,
  ScheduleHistoryResponse,
  Suite,
  SuiteRun,
  Step,
  Test,
  TestRun,
  TestRunBatch,
  RunsResponse,
  ValidationReport
} from '../types';
import { BACKEND_URL } from '../utils/runtimeConfig';
import type { SecurityConfiguration, SecurityConfigurationInput } from '../utils/security-configuration';
import type { AiContext, AiDetails, AiSelection, SecurityReadToken, SecurityReadTokenCreated } from '../utils/security-ai';
import type { SecurityAnalysisResult, SecurityCategory, SecurityEndpoint, SecurityEndpointInput, SecurityRule, SecurityOverview, SecurityFinding, FindingStatus, FindingReason, FindingSeverity } from '../utils/security-catalog';

export type TestPayload = {
  name: string;
  url: string;
  steps: Step[];
  testData?: Test['testData'];
  device?: string | null;
  environmentId?: string | null;
  useProjectAuthentication?: boolean;
};

export type SharedBlock = {
  id: string; projectId: string; name: string; description: string; steps: Step[]; version: number;
  usageCount: number; insertionCount: number; createdAt: string; updatedAt: string;
};
export type SharedBlockVersion = { id: string; version: number; name: string; description: string; createdAt: string };
export type SharedBlockDetail = SharedBlock & { versions: SharedBlockVersion[] };
export type SharedBlockUsage = { usageCount: number; insertionCount: number; checks: Array<{ id: string; name: string; updatedAt: string; insertions: number }> };

export type LanguagePackSummary = {
  locale: string;
  displayName: string;
  isBuiltIn: boolean;
  hasCustomPack: boolean;
  translated: number;
  total: number;
  stale: number;
  status: 'built-in' | 'installed' | 'needs-review';
};

export type LanguagePackage = {
  format: 'wrighttest-locale';
  version: 1;
  locale: string;
  messages: Record<string, { source: string; translation: string; sourceHash?: string }>;
};

export type LanguageImportPreview = {
  locale: string;
  displayName: string;
  translated: number;
  total: number;
  missing: number;
  stale: number;
  staleKeys: string[];
  unknown: number;
  unknownKeys: string[];
  invalidParameters: string[];
};

export type PersonalApiToken = {
  id: string;
  name: string;
  tokenPrefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
};

export type CreatedPersonalApiToken = PersonalApiToken & { token: string };

export const getPersonalApiTokens = () =>
  api.get<PersonalApiToken[]>('/auth/api-tokens').then((response) => response.data);

export const createPersonalApiToken = (data: { name: string; expiresInDays?: number }) =>
  api.post<CreatedPersonalApiToken>('/auth/api-tokens', data).then((response) => response.data);

export const revokePersonalApiToken = (id: string) =>
  api.delete(`/auth/api-tokens/${encodeURIComponent(id)}`);

export const api = axios.create({
  baseURL: BACKEND_URL
});

export const getLanguageSettings = () =>
  api.get<{ activeLocale: string; packs: LanguagePackSummary[] }>('/instance/locales').then((r) => r.data);

export const getLanguageTemplate = (locale: string) =>
  api.get<LanguagePackage>(`/instance/locales/template/${encodeURIComponent(locale)}`).then((r) => r.data);

export const exportLanguagePack = (locale: string) =>
  api.get<LanguagePackage>(`/instance/locales/${encodeURIComponent(locale)}/export`).then((r) => r.data);

export const validateLanguagePack = (file: LanguagePackage) =>
  api.post<LanguageImportPreview>('/instance/locales/validate', file).then((r) => r.data);

export const applyLanguagePack = (file: LanguagePackage) =>
  api.put<LanguageImportPreview>(`/instance/locales/${encodeURIComponent(file.locale)}/apply`, file).then((r) => r.data);

export const setInstanceLocale = (locale: string) =>
  api.patch<{ activeLocale: string }>('/instance/settings/language', { locale }).then((r) => r.data);

export const deleteLanguagePack = (locale: string) =>
  api.delete<{ ok: boolean; activeLocale: string }>(`/instance/locales/${encodeURIComponent(locale)}`)
    .then((r) => r.data);

export const getProjects = () =>
  api.get<ProjectSummary[]>('/projects').then((r) => r.data);

export const getDashboard = (days: number, projectId?: string) =>
  api
    .get<DashboardResponse>('/dashboard', {
      params: { days, ...(projectId ? { projectId } : {}) }
    })
    .then((r) => r.data);

export const getRuns = (days: number, projectId?: string, limit = 100) =>
  api
    .get<RunsResponse>('/runs', {
      params: { days, limit, ...(projectId ? { projectId } : {}) }
    })
    .then((r) => r.data);

export const getRunHistory = (
  filters: {
    days: number;
    limit: number;
    projectId?: string;
    status?: 'all' | 'passed' | 'failed';
    trigger?: 'all' | 'manual' | 'schedule';
  }
) =>
  api
    .get<RunsResponse>('/runs', {
      params: {
        days: filters.days,
        limit: filters.limit,
        ...(filters.projectId ? { projectId: filters.projectId } : {}),
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.trigger ? { trigger: filters.trigger } : {})
      }
    })
    .then((r) => r.data);

export const createProject = (name: string) =>
  api.post<Project>('/projects', { name }).then((r) => r.data);

export const deleteProject = (id: string) =>
  api.delete(`/projects/${id}`);

export const updateProject = (id: string, data: { name?: string; description?: string | null }) =>
  api.patch<Project>(`/projects/${id}`, data).then((r) => r.data);

export const getProject = (id: string) =>
  api.get<ProjectWorkspace>(`/projects/${id}`).then((r) => r.data);

export const getProjectMembers = (projectId: string) =>
  api.get<ProjectMember[]>(`/projects/${projectId}/members`).then((r) => r.data);

export const checkUserExists = (email: string) =>
  api.get<{ exists: boolean }>('/users/exists', {
    params: { email }
  }).then((r) => r.data);

export const addProjectMember = (
  projectId: string,
  data: { email: string; password?: string; role: ProjectMember['role'] }
) => api.post<ProjectMember>(`/projects/${projectId}/members`, data).then((r) => r.data);

export const updateProjectMember = (
  projectId: string,
  memberId: string,
  data: { role: ProjectMember['role'] }
) => api.patch<ProjectMember>(`/projects/${projectId}/members/${memberId}`, data).then((r) => r.data);

export const deleteProjectMember = (projectId: string, memberId: string) =>
  api.delete(`/projects/${projectId}/members/${memberId}`);

export const getDevices = () =>
  api.get<{ label: string; value: string }[]>('/devices').then((r) => r.data);

export const getSuites = (projectId: string) =>
  api.get<Suite[]>(`/projects/${projectId}/suites`).then((r) => r.data);

export const createSuite = (
  projectId: string,
  data: { name: string; testIds: string[]; executionMode?: Suite['executionMode']; executionConfig?: Suite['executionConfig'] }
) => api.post<Suite>(`/projects/${projectId}/suites`, data).then((r) => r.data);

export const updateSuite = (
  id: string,
  data: Partial<{ name: string; testIds: string[]; executionMode: Suite['executionMode']; executionConfig: Suite['executionConfig'] }>
) => api.patch<Suite>(`/suites/${id}`, data).then((r) => r.data);

export const deleteSuite = (id: string) =>
  api.delete(`/suites/${id}`);

export const runSuite = (id: string, environmentId?: string) =>
  api.post<{ suiteId: string; suiteRunId: string; queued: number; jobs: { testRunId: string; testId: string }[] }>(
    `/suites/${id}/run`,
    environmentId ? { environmentId } : {}
  ).then((r) => r.data);

export const getSuiteRun = (id: string) => api.get<SuiteRun>(`/suite-runs/${encodeURIComponent(id)}`).then((r) => r.data);
export const cancelSuiteRun = (id: string) => api.post<{ id: string; status: SuiteRun['status'] }>(`/suite-runs/${encodeURIComponent(id)}/cancel`).then((r) => r.data);

export const getSchedules = (projectId: string) =>
  api.get<Schedule[]>(`/projects/${projectId}/schedules`).then((r) => r.data);

export const getWorkspaceScheduleActivation = (id: string, signal?: AbortSignal) =>
  api.get<import('../utils/workspace-schedule').WorkspaceScheduleActivationStatus>('/schedules/'+encodeURIComponent(id)+'/workspace-activation', {timeout:8000,signal}).then(r=>r.data);
export const activateWorkspaceSchedule = (id: string, version: string) =>
  api.post<{id:string;workspaceControlled:true;enabled:boolean;nextRunAt:string|null;oneShot:true}>('/schedules/'+encodeURIComponent(id)+'/workspace-activation', {version,confirmed:true}).then(r=>r.data);

export const getScheduleHistory = (scheduleId: string, page = 1, limit = 20) =>
  api.get<ScheduleHistoryResponse>(`/schedules/${scheduleId}/history`, {
    params: { page, limit }
  }).then((r) => r.data);

export const createSchedule = (
  projectId: string,
  data: {
    name: string;
    cron: string;
    suiteId?: string;
    testId?: string;
    environmentId?: string;
    enabled: boolean;
  }
) => api.post<Schedule>(`/projects/${projectId}/schedules`, data).then((r) => r.data);

export const updateSchedule = (
  id: string,
  data: Partial<{
    name: string;
    cron: string;
    timezone: string;
    suiteId: string | null;
    testId: string | null;
    environmentId: string | null;
    enabled: boolean;
  }>
) => api.patch<Schedule>(`/schedules/${id}`, data).then((r) => r.data);

export const deleteSchedule = (id: string) =>
  api.delete(`/schedules/${id}`);

export const getEnvironments = (projectId: string) =>
  api.get<Environment[]>(`/projects/${projectId}/environments`).then((r) => r.data);

export const getSecurityConfiguration = (projectId: string, environmentId: string) =>
  api.get<SecurityConfiguration>(`/projects/${projectId}/security/environments/${environmentId}`).then((r) => r.data);

export const updateSecurityConfiguration = (projectId: string, environmentId: string, data: SecurityConfigurationInput) =>
  api.put<SecurityConfiguration>(`/projects/${projectId}/security/environments/${environmentId}`, data).then((r) => r.data);

const securityEnvironmentPath = (projectId: string, environmentId: string) => `/projects/${projectId}/security/environments/${environmentId}`;
export const getBrowserIsolation = (projectId: string, environmentId: string) =>
  api.get<import('../utils/browser-isolation').BrowserIsolationConfiguration>(securityEnvironmentPath(projectId, environmentId) + '/browser-isolation').then(r=>r.data);
export const updateBrowserIsolation = (projectId: string, environmentId: string, data: import('../utils/browser-isolation').BrowserIsolationInput) =>
  api.put<import('../utils/browser-isolation').BrowserIsolationConfiguration>(securityEnvironmentPath(projectId, environmentId) + '/browser-isolation',data).then(r=>r.data);
export const revokeBrowserIsolation = (projectId: string, environmentId: string) =>
  api.delete<import('../utils/browser-isolation').BrowserIsolationConfiguration>(securityEnvironmentPath(projectId, environmentId) + '/browser-isolation').then(r=>r.data);
export const getSecurityEndpoints = (projectId: string, environmentId: string) =>
  api.get<SecurityEndpoint[]>(`${securityEnvironmentPath(projectId, environmentId)}/endpoints`).then(r => r.data);
export const addSecurityEndpoint = (projectId: string, environmentId: string, input: SecurityEndpointInput) =>
  api.post<SecurityEndpoint>(`${securityEnvironmentPath(projectId, environmentId)}/endpoints`, input).then(r => r.data);
export const importSecuritySpecification = (projectId: string, environmentId: string, origin: string, spec: Record<string, unknown>) =>
  api.post<{ imported: number; total: number }>(`${securityEnvironmentPath(projectId, environmentId)}/import`, { origin, spec }).then(r => r.data);
export const getSecurityRules = (projectId: string, environmentId: string) =>
  api.get<SecurityRule[]>(`${securityEnvironmentPath(projectId, environmentId)}/rules`).then(r => r.data);
export const analyzeSecurityObservations = (projectId: string, environmentId: string, endpointIds: string[], categories: SecurityCategory[]) =>
  api.post<SecurityAnalysisResult[]>(`${securityEnvironmentPath(projectId, environmentId)}/analyze`, { endpointIds, categories }).then(r => r.data);
export const getSecurityResults = (projectId: string, environmentId: string, endpointId?: string) =>
  api.get<SecurityAnalysisResult[]>(`${securityEnvironmentPath(projectId, environmentId)}/results`, { params: endpointId ? { endpointId } : undefined }).then(r => r.data);

export const getSecurityOverview = (projectId: string, environmentId: string) =>
  api.get<SecurityOverview>(`${securityEnvironmentPath(projectId, environmentId)}/overview`).then(r => r.data);
export const getSecurityFindings = (projectId: string, environmentId: string, params: { severity?: FindingSeverity; status?: FindingStatus; category?: SecurityCategory; q?: string; ruleId?: string; offset: number; limit: number }) =>
  api.get<{ items: SecurityFinding[]; total: number }>(`${securityEnvironmentPath(projectId, environmentId)}/findings`, { params }).then(r => r.data);
export const updateSecurityFinding = (projectId: string, environmentId: string, findingId: string, status: FindingStatus, reason: FindingReason) =>
  api.patch<SecurityFinding>(`${securityEnvironmentPath(projectId, environmentId)}/findings/${encodeURIComponent(findingId)}`, { status, reason }).then(r => r.data);

export const getSecurityAiContext = (projectId: string, environmentId: string, offset: number, limit: number) =>
  api.get<AiContext>(`${securityEnvironmentPath(projectId, environmentId)}/ai/context`, { params: { offset, limit } }).then(r => r.data);
export const getSecurityAiDetails = (projectId: string, environmentId: string, endpointIds: string[]) =>
  api.get<AiDetails>(`${securityEnvironmentPath(projectId, environmentId)}/ai/details`, { params: { endpointIds: endpointIds.join(',') } }).then(r => r.data);
export const applySecurityAiPlan = (projectId: string, environmentId: string, selections: AiSelection[], analysisId?: string) =>
  api.post<SecurityAnalysisResult[]>(`${securityEnvironmentPath(projectId, environmentId)}/ai/apply`, { selections, ...(analysisId ? { analysisId } : {}) }).then(r => r.data);
export const getSecurityReadTokens = (projectId: string, environmentId: string) =>
  api.get<SecurityReadToken[]>(`${securityEnvironmentPath(projectId, environmentId)}/ai/tokens`).then(r => r.data);
export const createSecurityReadToken = (projectId: string, environmentId: string, input: { name: string; expiresInDays: number }) =>
  api.post<SecurityReadTokenCreated>(`${securityEnvironmentPath(projectId, environmentId)}/ai/tokens`, input).then(r => r.data);
export const revokeSecurityReadToken = (projectId: string, environmentId: string, tokenId: string) =>
  api.delete(`${securityEnvironmentPath(projectId, environmentId)}/ai/tokens/${encodeURIComponent(tokenId)}`);

export const createEnvironment = (projectId: string, data: { name: string; variables: Record<string, string>; baseUrl?: string | null }) =>
  api.post<Environment>(`/projects/${projectId}/environments`, data).then((r) => r.data);

export const updateEnvironment = (
  id: string,
  data: Partial<{ name: string; variables: Record<string, string>; baseUrl: string | null }>
) => api.patch<Environment>(`/environments/${id}`, data).then((r) => r.data);

export const deleteEnvironment = (id: string) =>
  api.delete(`/environments/${id}`);

export const getDatabaseConnections = (projectId: string) =>
  api.get<DatabaseConnection[]>(`/projects/${projectId}/connections`).then((r) => r.data);

export type DatabaseConnectionInput = {
  name: string;
  provider: DatabaseProvider;
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  ssl: boolean;
  accessMode: DatabaseAccessMode;
};

export const createDatabaseConnection = (projectId: string, data: DatabaseConnectionInput) =>
  api.post<DatabaseConnection>(`/projects/${projectId}/connections`, data).then((r) => r.data);

export const updateDatabaseConnection = (id: string, data: Partial<DatabaseConnectionInput>) =>
  api.patch<DatabaseConnection>(`/connections/${id}`, data).then((r) => r.data);

export const deleteDatabaseConnection = (id: string) => api.delete(`/connections/${id}`);

export const testDatabaseConnection = (id: string) =>
  api.post<{ status: 'CONNECTED' | 'FAILED'; checkedAt: string; error?: string }>(`/connections/${id}/test`).then((r) => r.data);

export type ProjectVariable = {
  id: string; projectId: string; name: string;
  type: 'string' | 'number' | 'boolean' | 'json' | 'null';
  value?: unknown; secret: boolean; configured: boolean; description: string;
  createdAt: string; updatedAt: string;
};
export type ProjectVariableInput = Pick<ProjectVariable, 'name' | 'type' | 'secret' | 'description'> & { value?: unknown };
export const getProjectVariables = (projectId: string) => api.get<ProjectVariable[]>(`/projects/${projectId}/variables`).then((r) => r.data);
export const createProjectVariable = (projectId: string, data: ProjectVariableInput) => api.post<ProjectVariable>(`/projects/${projectId}/variables`, data).then((r) => r.data);
export const updateProjectVariable = (id: string, data: Partial<ProjectVariableInput>) => api.patch<ProjectVariable>(`/variables/${id}`, data).then((r) => r.data);
export const deleteProjectVariable = (id: string) => api.delete(`/variables/${id}`);

export const getProjectAuthProfiles = (projectId: string) =>
  api.get<ProjectAuthProfile[]>(`/projects/${projectId}/authentication`).then((r) => r.data);

export const configureProjectAuthProfile = (
  projectId: string,
  environmentId: string,
  data: { authCheckId: string; enabled: boolean }
) => api.put<ProjectAuthProfile>(`/projects/${projectId}/authentication/${environmentId}`, data).then((r) => r.data);

export const refreshProjectAuthentication = (projectId: string, environmentId: string) =>
  api.post<{ authStateId: string; testRunId: string; jobId?: string; status: 'REFRESHING' }>(
    `/projects/${projectId}/authentication/${environmentId}/refresh`
  ).then((r) => r.data);

export const deleteProjectAuthProfile = (projectId: string, environmentId: string) =>
  api.delete(`/projects/${projectId}/authentication/${environmentId}`);

export const getChannels = (projectId: string) =>
  api.get<NotificationChannel[]>(`/projects/${projectId}/channels`).then((r) => r.data);

export const createChannel = (
  projectId: string,
  data: {
    type: NotificationChannelType;
    name: string;
    config: Record<string, unknown>;
    onFailed: boolean;
    onRecovered?: boolean;
    onPassed: boolean;
    enabled?: boolean;
    confirmEgress?: boolean;
    revision?: number;
  }
) => api.post<NotificationChannel>(`/projects/${projectId}/channels`, data).then((r) => r.data);

export const updateChannel = (
  id: string,
  data: Partial<{
    name: string;
    config: Record<string, unknown>;
    onFailed: boolean;
    onRecovered: boolean;
    onPassed: boolean;
    enabled: boolean;
    confirmEgress: boolean;
    expectedRevision: number;
  }>
) => api.patch<NotificationChannel>(`/channels/${id}`, data).then((r) => r.data);

export const deleteChannel = (id: string) =>
  api.delete(`/channels/${id}`);

export const testChannel = (id: string, confirm?: boolean) =>
  api.post<{ ok: boolean; status?: string; deliveryId?: string }>(`/channels/${id}/test`,{...(confirm?{confirm:true}:{})}).then((r) => r.data);

export const testChannelDraft = (
  projectId: string,
  data: {
    type: NotificationChannelType;
    name: string;
    config: Record<string, string>;
  }
) => api.post<{ ok: boolean }>(`/projects/${projectId}/channels/test`, data).then((r) => r.data);

export const createTest = (
  projectId: string,
  data: TestPayload
) => api.post<Test>(`/projects/${projectId}/tests`, data).then((r) => r.data);

export const updateTest = (id: string, data: Partial<TestPayload>) =>
  api.patch<Test>(`/tests/${id}`, data).then((r) => r.data);

export const getTest = (id: string) =>
  api.get<Test>(`/tests/${id}`).then((r) => r.data);

export const deleteTest = (id: string) =>
  api.delete(`/tests/${id}`);

export const getSharedBlocks = (projectId: string) => api.get<SharedBlock[]>(`/projects/${projectId}/shared-blocks`).then((r) => r.data);
export const getSharedBlock = (id: string) => api.get<SharedBlockDetail>(`/shared-blocks/${id}`).then((r) => r.data);
export const getSharedBlockUsages = (id: string) => api.get<SharedBlockUsage>(`/shared-blocks/${id}/usages`).then((r) => r.data);
export const createSharedBlock = (projectId: string, data: Pick<SharedBlock, 'name' | 'description' | 'steps'>) => api.post<SharedBlock>(`/projects/${projectId}/shared-blocks`, data).then((r) => r.data);
export const updateSharedBlock = (id: string, data: Partial<Pick<SharedBlock, 'name' | 'description' | 'steps'>>) => api.patch<SharedBlock>(`/shared-blocks/${id}`, data).then((r) => r.data);
export const restoreSharedBlockVersion = (id: string, versionId: string) => api.post<SharedBlock>(`/shared-blocks/${id}/versions/${versionId}/restore`).then((r) => r.data);
export const deleteSharedBlock = (id: string) => api.delete(`/shared-blocks/${id}`);

export const importTestSpec = (projectId: string, code: string, name?: string) =>
  api.post<{ test: Test; parsedSteps: number }>(`/projects/${projectId}/import`, { code, name }).then((r) => r.data);

export const runTest = (testId: string, dataCaseIndex?: number) =>
  api
    .post<{ testRunId: string; jobId?: string; status: string }>(
      `/tests/${testId}/run`,
      dataCaseIndex === undefined ? {} : { dataCaseIndex }
    )
    .then((r) => r.data);

export const runTestWithEnvironment = (testId: string, environmentId?: string, dataCaseIndex?: number, confirmSyntheticUpload?: boolean) =>
  api
    .post<{ testRunId: string; jobId?: string; status: string }>(`/tests/${testId}/run`, {
      ...(environmentId ? { environmentId } : {}),
      ...(confirmSyntheticUpload === true ? { confirmSyntheticUpload: true } : {}),
      ...(dataCaseIndex === undefined ? {} : { dataCaseIndex })
    })
    .then((r) => r.data);

export const runAllEnabledTestCases = (testId: string, environmentId?: string) =>
  api
    .post<{
      batchId: string;
      testId: string;
      totalCases: number;
      queued: number;
      runs: Array<{
        id: string;
        testRunId: string;
        jobId?: string;
        dataCaseName: string;
        dataCaseIndex: number;
        batchOrder: number;
      }>;
    }>(`/tests/${testId}/runs/all-cases`, {
      ...(environmentId ? { environmentId } : {})
    })
    .then((r) => r.data);

export const triggerWebhook = (payload: {
  testId?: string;
  projectId?: string;
  environmentId?: string;
}) => api.post<{ queued: number; jobs: { testRunId: string; testId: string }[] }>(
  '/webhooks/trigger',
  payload
).then((r) => r.data);

export const getRun = (runId: string) =>
  api.get<TestRun>(`/runs/${runId}`).then((r) => r.data);

export const getRunBatch = (batchId: string) =>
  api.get<TestRunBatch>(`/run-batches/${batchId}`).then((r) => r.data);

export const getTestRuns = (testId: string) =>
  api.get<TestRun[]>(`/tests/${testId}/runs`).then((r) => r.data);

export const validateTestSteps = (
  projectId: string,
  url: string,
  steps: Step[],
  device?: string | null,
  environmentId?: string,
  useProjectAuthentication = true
) =>
  api.post<ValidationReport>('/tests/validate', {
    projectId,
    url,
    steps,
    device: device || undefined,
    environmentId,
    useProjectAuthentication
  }).then((r) => r.data);

export const startRecording = (
  url: string,
  projectId: string,
  environmentId?: string,
  device?: string,
  useProjectAuthentication = false
) =>
  api.post<{ sessionId: string; status: string }>('/recordings/start', {
    url,
    projectId,
    environmentId,
    device,
    useProjectAuthentication
  }).then((r) => r.data);

export const stopRecording = (sessionId: string) =>
  api.post<{ steps: Step[] }>(`/recordings/${sessionId}/stop`).then((r) => r.data);

// Instance-wide AI providers; keys are input-only and never part of API responses.
export const getAiProviders = () => api.get<{providers:import('../utils/ai-providers').AiProvider[];defaultId:string|null}>('/instance/ai-providers').then(r=>r.data);
export const createAiProvider = (input:import('../utils/ai-providers').AiProviderInput) => api.post<import('../utils/ai-providers').AiProvider>('/instance/ai-providers',input).then(r=>r.data);
export const updateAiProvider = (id:string,input:import('../utils/ai-providers').AiProviderInput&{revision:number}) => api.put<import('../utils/ai-providers').AiProvider>(`/instance/ai-providers/${encodeURIComponent(id)}`,input).then(r=>r.data);
export const deleteAiProvider = (id:string) => api.delete(`/instance/ai-providers/${encodeURIComponent(id)}`);
export const setDefaultAiProvider = (providerId:string|null) => api.put<{defaultId:string|null}>('/instance/ai-providers/default',{providerId}).then(r=>r.data);
export const listAiProviderModels = (id:string) => api.get<{models:string[]}>(`/instance/ai-providers/${encodeURIComponent(id)}/models`,{timeout:130000}).then(r=>r.data);
export const testAiProvider = (id:string) => api.post<{status:'CONNECTED';durationMs:number}>(`/instance/ai-providers/${encodeURIComponent(id)}/test`,{}, {timeout:130000}).then(r=>r.data);
export const getSecurityAiProvider=(projectId:string,environmentId:string)=>api.get<import('../utils/ai-providers').AiProviderConfig>(`${securityEnvironmentPath(projectId,environmentId)}/ai/provider`).then(r=>r.data);
export const setSecurityAiProvider=(projectId:string,environmentId:string,providerId:string|null)=>api.put(`${securityEnvironmentPath(projectId,environmentId)}/ai/provider`,{providerId}).then(r=>r.data);
export const previewBuiltInAi = (projectId: string, environmentId: string, endpointIds: string[], language: import('../utils/ai-providers').AiInterfaceLanguage) =>
  api.get<import('../utils/ai-providers').BuiltInAiPreview>(`${securityEnvironmentPath(projectId, environmentId)}/ai/analysis-preview`, { params: { endpointIds: endpointIds.join(','), language } }).then(r => r.data);
export const startBuiltInAi = (projectId: string, environmentId: string, input: { requestKey?:string; providerId: string; revision: number; contextVersion: string; offset: number; limit: number; endpointIds: string[]; language: import('../utils/ai-providers').AiInterfaceLanguage; confirmed: true }) =>
  api.post<import('../utils/ai-providers').BuiltInAiAnalysis>(`${securityEnvironmentPath(projectId, environmentId)}/ai/analyses`, input).then(r => r.data);
export const listBuiltInAi=(projectId:string,environmentId:string)=>api.get<import('../utils/ai-providers').BuiltInAiAnalysis[]>(`${securityEnvironmentPath(projectId,environmentId)}/ai/analyses`).then(r=>r.data);
export const cancelBuiltInAi=(projectId:string,environmentId:string,id:string)=>api.post(`${securityEnvironmentPath(projectId,environmentId)}/ai/analyses/${encodeURIComponent(id)}/cancel`,{}).then(r=>r.data);

const workspacePath = (projectId: string, environmentId: string) =>
  '/projects/' + encodeURIComponent(projectId) + '/environments/' + encodeURIComponent(environmentId) + '/ai-workspace';
export const getWorkspaceContext = (projectId: string, environmentId: string) =>
  api.get<import('../utils/ai-workspace').WorkspaceContext>(workspacePath(projectId, environmentId) + '/context').then(r => r.data);
export const getWorkspaceSessions = (projectId: string, environmentId: string) =>
  api.get<import('../utils/ai-workspace').WorkspaceSession[]>(workspacePath(projectId, environmentId) + '/sessions').then(r => r.data);
export const createWorkspaceSession = (projectId: string, environmentId: string, providerId: string | null, title?: string) =>
  api.post<import('../utils/ai-workspace').WorkspaceSession>(workspacePath(projectId, environmentId) + '/sessions', { providerId, ...(title ? { title } : {}) }).then(r => r.data);
export const getWorkspaceSession = (projectId: string, environmentId: string, sessionId: string, signal?: AbortSignal) =>
  api.get<import('../utils/ai-workspace').WorkspaceSessionDetail>(workspacePath(projectId, environmentId) + '/sessions/' + encodeURIComponent(sessionId), {timeout:10000,signal}).then(r => r.data);
export const updateWorkspaceSession = (projectId: string, environmentId: string, sessionId: string, providerId: string | null) =>
  api.patch<import('../utils/ai-workspace').WorkspaceSession>(workspacePath(projectId, environmentId) + '/sessions/' + encodeURIComponent(sessionId), { providerId }).then(r => r.data);
export const revokeWorkspaceConsent = (projectId:string, environmentId:string,sessionId:string) =>
  api.patch<import('../utils/ai-workspace').WorkspaceSession>(workspacePath(projectId,environmentId)+'/sessions/'+encodeURIComponent(sessionId),{revokeContext:true}).then(r=>r.data);
export const startWorkspaceTask = (projectId: string, environmentId: string, sessionId: string, input: import('../utils/ai-workspace').WorkspaceTaskInput) =>
  api.post<import('../utils/ai-workspace').WorkspaceTask>(workspacePath(projectId, environmentId) + '/sessions/' + encodeURIComponent(sessionId) + '/tasks', input).then(r => r.data);
export const getWorkspaceTask = (projectId: string, environmentId: string, taskId: string, signal?: AbortSignal) =>
  api.get<import('../utils/ai-workspace').WorkspaceTask>(workspacePath(projectId, environmentId) + '/tasks/' + encodeURIComponent(taskId), {timeout:8000,signal}).then(r => r.data);
export const confirmWorkspaceTask = (projectId: string, environmentId: string, taskId: string, planVersion: string) =>
  api.post<import('../utils/ai-workspace').WorkspaceTask>(workspacePath(projectId, environmentId) + '/tasks/' + encodeURIComponent(taskId) + '/confirm', { planVersion, confirmed: true }).then(r => r.data);
export const cancelWorkspaceTask = (projectId: string, environmentId: string, taskId: string) =>
  api.post<import('../utils/ai-workspace').WorkspaceTask>(workspacePath(projectId, environmentId) + '/tasks/' + encodeURIComponent(taskId) + '/cancel', {}).then(r => r.data);

export const previewWorkspaceBootstrap = (input: import('../utils/ai-workspace').WorkspaceBootstrapInput) =>
  api.post<import('../utils/ai-workspace').WorkspaceBootstrapIntent>('/ai-workspace/bootstrap/preview', input).then(r => r.data);
export const getWorkspaceBootstrapHistory = (projectId:string) => api.get<import('../utils/ai-workspace').WorkspaceBootstrapIntent[]>('/ai-workspace/bootstrap/history',{params:{projectId}}).then(r=>r.data);
export const getWorkspaceBootstrap = (id: string) =>
  api.get<import('../utils/ai-workspace').WorkspaceBootstrapIntent>('/ai-workspace/bootstrap/' + encodeURIComponent(id)).then(r => r.data);
export const confirmWorkspaceBootstrap = (id: string, planVersion: string) =>
  api.post<import('../utils/ai-workspace').WorkspaceBootstrapIntent>('/ai-workspace/bootstrap/' + encodeURIComponent(id) + '/confirm', { planVersion, confirmed: true }).then(r => r.data);

const diagnosticsPath = (projectId: string, environmentId: string) => workspacePath(projectId, environmentId) + '/diagnostics';
export const getWorkspaceFailedRuns = (projectId: string, environmentId: string) =>
  api.get<{ items: import('../utils/workspace-diagnostics').DiagnosticRun[] }>(diagnosticsPath(projectId, environmentId) + '/runs', { params: { limit: 50 } }).then(r => r.data.items);
export const getWorkspaceDiagnostic = (projectId: string, environmentId: string, runId: string, sessionId?: string | null) =>
  api.get<import('../utils/workspace-diagnostics').DiagnosticPreview>(diagnosticsPath(projectId, environmentId) + '/runs/' + encodeURIComponent(runId), { params: sessionId ? { sessionId } : undefined }).then(r => r.data);
export const analyzeWorkspaceDiagnostic = (projectId: string, environmentId: string, runId: string, input: { contextVersion: string; providerId: string; providerRevision: number; confirmed: true; language: 'ru-RU' | 'en'; sessionId?: string }) =>
  api.post<import('../utils/workspace-diagnostics').DiagnosticAnalysis>(diagnosticsPath(projectId, environmentId) + '/runs/' + encodeURIComponent(runId) + '/analyze', input, { timeout: 130000 }).then(r => r.data);
export const mutateWorkspaceRepair = (projectId: string, environmentId: string, id: string, action: 'confirm' | 'rollback', version: string) =>
  api.post<import('../utils/workspace-diagnostics').DiagnosticRepairResult>(diagnosticsPath(projectId, environmentId) + '/repairs/' + encodeURIComponent(id) + '/' + action, { version, confirmed: true }).then(r => r.data);

export type ProjectHistoryQuery={checkId:string;from:string|null;through:string|null;timeZone:string;sort:'NEWEST'|'OLDEST'|'FASTEST'|'SLOWEST';status:'ALL'|'PASSED'|'FAILED'|'PENDING'|'RUNNING';limit:number|null;asOf:string};
export type ProjectHistoryPage={checkId:string;checkName:string;query:ProjectHistoryQuery;page:number;pageSize:number;total:number;matched:number;rows:Array<{id:string;status:TestRun['status'];startedAt:string;durationMs:number|null}>};
export type ProjectDialogueTurn = {id:string;requestKey:string;prompt:string;answer:string|null;status:string;errorCode:string|null;createdAt:string;draft:{kind:'CREATE'|'EDIT';name:string;url:string;steps:Step[];checkId:string|null}|null;draftVersion:string|null;checkId:string|null;runRequested:boolean;history?:ProjectHistoryQuery|null};
export type ProjectDialogue = {provider:import('../utils/ai-workspace').WorkspaceContext['provider'];providers:import('../utils/ai-workspace').WorkspaceContext['providers'];canSend:boolean;consented:boolean;turns:ProjectDialogueTurn[]};
const projectDialoguePath = (projectId:string) => '/projects/'+encodeURIComponent(projectId)+'/ai-workspace/dialogue';
export const getProjectDialogue = (projectId:string) => api.get<ProjectDialogue>(projectDialoguePath(projectId)).then(r=>r.data);
export const sendProjectDialogue = (projectId:string,input:{prompt:string;requestKey:string;providerId:string;providerRevision:number;destination:string;confirmedContext:boolean;rememberContext?:boolean;selectedCheckId?:string;timeZone?:string}) =>
  api.post<ProjectDialogueTurn>(projectDialoguePath(projectId),input,{timeout:135000}).then(r=>r.data);
export const getProjectDialogueHistory=(projectId:string,turnId:string,page:number)=>api.get<ProjectHistoryPage>(projectDialoguePath(projectId)+'/'+encodeURIComponent(turnId)+'/history',{params:{page}}).then(r=>r.data);
export const revokeProjectDialogue = (projectId:string) => api.patch(projectDialoguePath(projectId),{revokeContext:true}).then(r=>r.data);

export const confirmProjectDialogue = (projectId:string,turnId:string,draftVersion:string) => api.post<ProjectDialogueTurn>(projectDialoguePath(projectId)+'/'+encodeURIComponent(turnId)+'/confirm',{draftVersion,confirmed:true}).then(r=>r.data);

export const bindProjectDialogueCheck = (projectId:string,checkId:string,environmentId:string) => api.post<{checkId:string;bound:boolean}>(projectDialoguePath(projectId)+'/bind-check',{checkId,environmentId,confirmed:true}).then(r=>r.data);

// v0.9 continuous quality project-scoped native endpoints.
import type { FailureFilters, FailureGroup, FailureDetail, FailureRunInfo, FailureState, MonitorDraft, MonitorView, MonitorDetail, MonitorPreview, Delivery, IssueConnector, IssuePreview, IssueLink, IssueSubject, IssueProvider } from '../utils/continuous-quality';
const qualityProject=(projectId:string)=>`/projects/${encodeURIComponent(projectId)}`;
const failurePath=(projectId:string)=>`${qualityProject(projectId)}/failure-intelligence`;
export const getFailureGroups=(projectId:string,params:FailureFilters)=>api.get<{groups:FailureGroup[];nextCursor:string|null;unknownHistoricalRuns:number}>(`${failurePath(projectId)}/groups`,{params}).then(r=>r.data);
export const getFailureGroup=(projectId:string,id:string)=>api.get<FailureDetail>(`${failurePath(projectId)}/groups/${encodeURIComponent(id)}`).then(r=>r.data);
export const updateFailureState=(projectId:string,id:string,input:{state:FailureState;reason:string;expectedRevision:number})=>api.patch(`${failurePath(projectId)}/groups/${encodeURIComponent(id)}/state`,input).then(r=>r.data);
export const getFailureRunInfo=(projectId:string,runId:string)=>api.get<FailureRunInfo>(`${failurePath(projectId)}/runs/${encodeURIComponent(runId)}`).then(r=>r.data);
const monitorPath=(projectId:string,id?:string)=>`${qualityProject(projectId)}/monitors${id?'/'+encodeURIComponent(id):''}`;
export const getMonitors=(projectId:string)=>api.get<{items:MonitorView[]}>(monitorPath(projectId)).then(r=>r.data.items);
export const createMonitor=(projectId:string,payload:MonitorDraft)=>api.post<MonitorView>(monitorPath(projectId),payload).then(r=>r.data);
export const editMonitor=(projectId:string,id:string,payload:MonitorDraft)=>api.patch<MonitorView>(monitorPath(projectId,id),payload).then(r=>r.data);
export const getMonitor=(projectId:string,id:string)=>api.get<MonitorDetail>(monitorPath(projectId,id)).then(r=>r.data);
export const previewMonitor=(projectId:string,id:string)=>api.get<MonitorPreview>(`${monitorPath(projectId,id)}/preview`).then(r=>r.data);
export const activateMonitor=(projectId:string,id:string,version:string)=>api.post(`${monitorPath(projectId,id)}/activate`,{version,confirmed:true}).then(r=>r.data);
export const pauseMonitor=(projectId:string,id:string)=>api.post(`${monitorPath(projectId,id)}/pause`,{}).then(r=>r.data);
export const maintainMonitor=(projectId:string,id:string,until:string|null)=>api.post(`${monitorPath(projectId,id)}/maintenance`,{until}).then(r=>r.data);
export const getDeliveries=(projectId:string,params:{limit:number;cursor?:string})=>api.get<{items:Delivery[];nextCursor:string|null}>(`${qualityProject(projectId)}/deliveries`,{params}).then(r=>r.data);
const issueConnectorPath=(projectId:string,id?:string)=>`${qualityProject(projectId)}/issue-connectors${id?'/'+encodeURIComponent(id):''}`;
export const getIssueConnectors=(projectId:string)=>api.get<IssueConnector[]>(issueConnectorPath(projectId)).then(r=>r.data);
export const createIssueConnector=(projectId:string,input:{name:string;provider:IssueProvider;config:Record<string,unknown>;confirmEgress:true})=>api.post<IssueConnector>(issueConnectorPath(projectId),input).then(r=>r.data);
export const updateIssueConnector=(projectId:string,id:string,input:Record<string,unknown>)=>api.patch<IssueConnector>(issueConnectorPath(projectId,id),input).then(r=>r.data);
export const deleteIssueConnector=(projectId:string,id:string)=>api.delete(issueConnectorPath(projectId,id));
const issuesPath=(projectId:string)=>`${qualityProject(projectId)}/issues`;
export const getIssues=(projectId:string,subjectType:IssueSubject,subjectId:string)=>api.get<IssueLink[]>(issuesPath(projectId),{params:{subjectType,subjectId}}).then(r=>r.data);
export const previewIssue=(projectId:string,input:{connectorId:string;subjectType:IssueSubject;subjectId:string;title?:string;description?:string})=>api.post<IssuePreview>(`${issuesPath(projectId)}/preview`,input).then(r=>r.data);
export const createIssue=(projectId:string,previewId:string,digest:string)=>api.post<IssueLink>(`${issuesPath(projectId)}/create`,{previewId,digest,confirm:true}).then(r=>r.data);
export const linkIssue=(projectId:string,input:{connectorId:string;subjectType:IssueSubject;subjectId:string;externalId:string})=>api.post<IssueLink>(`${issuesPath(projectId)}/link`,{...input,confirm:true}).then(r=>r.data);
