import type { AiContext, AiPlan, AiPriority } from './security-ai';
import type { SecurityEndpoint, SecurityStatus } from './security-catalog';
export const AI_PRESETS = ['OLLAMA','LM_STUDIO','CUSTOM'] as const;
export type AiPreset = typeof AI_PRESETS[number];
export type AiDestination = {id:string;name:string;baseUrl:string;model:string;revision:number;timeoutMs:number;maxTokens:number};
export type AiProvider = AiDestination & {preset:AiPreset;hasApiKey:boolean;updatedAt:string};
export type AiProviderInput = {name:string;preset:AiPreset;baseUrl:string;model:string;apiKey?:string|null;timeoutMs:number;maxTokens:number};
export type AiProviderConfig = {overrideId:string|null;source:'PROJECT'|'DEFAULT'|'NONE';effective:AiDestination|null;providers:AiDestination[]};
export const MAX_AI_ENDPOINTS = 20;
export const AI_ADVICE_DIRECTIONS = ['ANALYSIS', 'REMEDIATION', 'COVERAGE'] as const;
export type AiAdviceDirection = typeof AI_ADVICE_DIRECTIONS[number];
export type AiInterfaceLanguage = 'ru' | 'en';
type AiEvidenceBasis = { latestStatus?: SecurityStatus | null; observedAt?: string | null; evidenceCode?: string | null; observationState?: 'NEW' | 'SAME' | 'NONE' };
export type BuiltInAiCandidate = AiEvidenceBasis & { id: string; endpointId: string; ruleId: string; direction: AiAdviceDirection };
export type BuiltInAiAdvice = Omit<BuiltInAiCandidate, 'id'> & {
  priority: AiPriority; rationale: string; action: string; draft?: { goal: string; expectedResult: string } | null;
  path?: string; method?: string; origin?: string;
};
export type BuiltInAiPreview = {
  provider: AiDestination; context: AiContext & { candidates?: BuiltInAiCandidate[] }; contextVersion: string;
  language: AiInterfaceLanguage; endpointIds: string[]; requestKey?:string;
};
export type BuiltInAiResult = { summary: string; recommendations: string[]; plan: AiPlan; advice?: BuiltInAiAdvice[] };

export function aiInterfaceLanguage(locale?: string): AiInterfaceLanguage {
  return locale?.trim().toLowerCase().split(/[-_]/, 1)[0] === 'ru' ? 'ru' : 'en';
}
export function normalizeAiEndpointSelection(ids: readonly string[], inScope: ReadonlySet<string>): string[] {
  return [...new Set(ids.filter(id => inScope.has(id)))].slice(0, MAX_AI_ENDPOINTS);
}
export function scopeAiEndpoints(endpoints: readonly SecurityEndpoint[], origins: readonly string[]): SecurityEndpoint[] {
  const allowed = new Set(origins);
  return endpoints.filter(endpoint => allowed.has(endpoint.origin));
}
export function aiScopeMatchesConfiguration(scope: AiContext['scope'], config: Pick<AiContext['scope'], 'enabled' | 'collectTraffic' | 'origins' | 'expiresAt'>, selectedOriginsOnly = false): boolean {
  const expiry = (value: string | null) => value === null ? null : Date.parse(value);
  const allowed = new Set(config.origins);
  const shown = new Set(scope.origins);
  return scope.enabled === config.enabled && scope.collectTraffic === config.collectTraffic &&
    expiry(scope.expiresAt) === expiry(config.expiresAt) && (selectedOriginsOnly ? shown.size > 0 : shown.size === allowed.size) &&
    [...shown].every(origin => allowed.has(origin));
}
export function aiPreviewMatchesSelection(preview: BuiltInAiPreview, selected: readonly string[], language: AiInterfaceLanguage): boolean {
  const ids = new Set(selected);
  return preview.language === language && Array.isArray(preview.endpointIds) && preview.endpointIds.length === ids.size &&
    new Set(preview.endpointIds).size === ids.size && preview.endpointIds.every(id => ids.has(id)) &&
    preview.context.items.length === ids.size && new Set(preview.context.items.map(item => item.id)).size === ids.size &&
    preview.context.items.every(item => ids.has(item.id));
}
export function groupBuiltInAiAdvice(advice: readonly BuiltInAiAdvice[]) {
  const weight = { LOW: 0, MEDIUM: 1, HIGH: 2 };
  return AI_ADVICE_DIRECTIONS.map(direction => ({
    direction,
    items: advice.filter(item => item.direction === direction).sort((a, b) => weight[b.priority] - weight[a.priority]),
  }));
}
export type BuiltInAiAnalysis = {id:string;status:'RUNNING'|'SUCCEEDED'|'FAILED'|'CANCELLED';providerName:string;model:string;destination:string;contextOffset:number;endpointCount:number;createdAt:string;finishedAt:string|null;errorCode:string|null;providerStatus?:number;providerCode?:string;providerParam?:string;result:BuiltInAiResult|null;canCancel:boolean};
export const AI_PRESET_URLS:Record<AiPreset,string>={OLLAMA:'http://127.0.0.1:11434/v1',LM_STUDIO:'http://127.0.0.1:1234/v1',CUSTOM:''};
export function aiErrorCode(error:unknown):string {
  const e = error as { response?: { status?: number; data?: { code?: string } }; code?: string };
  const code = normalizeAiErrorCode(e?.response?.data?.code ?? e?.code);
  if (code !== 'UNAVAILABLE') return code;
  switch (e?.response?.status) {
    case 400: return 'INVALID_INPUT';
    case 403: return 'FORBIDDEN';
    case 404: return 'NOT_FOUND';
    case 409: return 'CONFLICT';
    case 429: return 'LIMIT';
    default: return 'UNAVAILABLE';
  }
}
/** Preserve the exact confirmed preview after an uncertain submission; retry
 * remains manual and uses the same server-issued key, never a new paid request. */
export function keepSecurityAiPreviewAfterStartFailure(error:unknown):boolean {
  const status=(error as {response?:{status?:number}})?.response?.status;
  return status===undefined||status>=500||status===409||status===429;
}
export function normalizeAiErrorCode(code?:string|null):string {
  const known=['INVALID_INPUT','INVALID_URL','DESTINATION_DENIED','KEY_UNAVAILABLE','TIMEOUT','CANCELLED','UNREACHABLE','HTTP_ERROR','RESPONSE_LIMIT','INVALID_RESPONSE','MODEL_NOT_AVAILABLE','KEY_REENTRY_REQUIRED','CONFLICT','NOT_FOUND','LIMIT','INVALID_PLAN','PLAN_TOO_LARGE','PLAN_SENSITIVE','PLAN_JSON_INVALID','PLAN_SCHEMA_INVALID','PLAN_SUMMARY_INVALID','PLAN_RECOMMENDATIONS_INVALID','PLAN_ITEMS_INVALID','PLAN_ITEM_FIELDS_INVALID','PLAN_ITEM_ENDPOINT_INVALID','PLAN_ITEM_RULES_INVALID','PLAN_ITEM_PRIORITY_INVALID','PLAN_ITEM_RATIONALE_INVALID','PLAN_OBSERVATIONS_INVALID','PLAN_UNKNOWN_ENDPOINT','PLAN_UNKNOWN_RULE','PLAN_UNKNOWN_CANDIDATE','PLAN_CATEGORY_MISMATCH','NO_RECOMMENDATIONS','PLAN_STALE','RESPONSE_TRUNCATED','RESPONSE_REFUSED','RESPONSE_EMPTY','ANALYSIS_INTERNAL','CONTEXT_CHANGED','BUSY','FORBIDDEN'];
  return known.includes(code??'')?String(code):'UNAVAILABLE';
}

export function destinationKind(baseUrl:string):'LOCAL'|'REMOTE' {
  try {const host=new URL(baseUrl).hostname.replace(/^\[|\]$/g,'');
    if(host==='localhost'||host==='::1')return 'LOCAL';
    if(/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)){const [a,b,...rest]=host.split('.').map(Number);if([a,b,...rest].every(n=>n>=0&&n<=255)&&(a===127||a===10||a===192&&b===168||a===172&&b>=16&&b<=31))return 'LOCAL';}
  }catch{/* invalid saved configuration is never used */}return 'REMOTE';
}
