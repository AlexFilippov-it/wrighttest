export type DiagnosticRun = { runId: string; checkId: string; checkName: string; status: string; startedAt: string; failedStep: number | null };
export type DiagnosticCandidate = { id: string; selector: string; kind: string; evidence: string };
export type DiagnosticHistory = { id: string; stepIndex: number; before: string; after: string; status: string; createdAt: string; evidenceSource?: 'LIVE_ISOLATED_V2'|'RECORDED_V1'; expiresAt?: string; version?: string; canMutate?: boolean };
export type DiagnosticFacts = {
  runId: string; checkId: string; checkName: string; startedAt: string; status: string;
  failedStep: { index: number; action: string; errorCode?: string | null; errorMessage?: string | null; expected?: unknown; actual?: unknown; locator: string | null; candidates: DiagnosticCandidate[]; oldCount?: number | null; evidenceSource?: 'LIVE_ISOLATED_V2'; observedAt?: string } | null;
  previousSuccess: { runId: string; startedAt: string } | null;
  history: DiagnosticHistory[]; limits: string[]; changedSinceRun?: boolean; dataCaseIndex?: number | null; checkUpdatedAt?: string;
  environmentEvidence?: { bound: boolean; scopeCurrent: boolean; previousDefinitionSame: boolean; previousInputsSame: boolean };
};
export type DiagnosticPreview = { contextVersion: string; facts: DiagnosticFacts; provider: { id: string; revision: number; name: string; model: string; baseUrl: string } | null; canRepair: boolean; canAnalyze?: boolean };
export const DIAGNOSIS_CATEGORIES = ['APPLICATION_DEFECT', 'LOCATOR_CHANGE', 'TEST_DATA', 'ENVIRONMENT', 'CONNECTION', 'INSUFFICIENT_DATA'] as const;
export type DiagnosticAnalysis = { facts: DiagnosticFacts; diagnosis: { category: string; explanation: string; confidence: string | number; proposedCandidateId: string | null }; proposal: DiagnosticRepair | null };
export type DiagnosticRepair = { id: string; before: string; after: string; stepIndex: number; version: string; status?: string };
export type DiagnosticRepairResult = { id: string; status: string; checkId: string; version?: string; runId?: string | null };
export function diagnosticCategoryKey(category: string): string {
  return (DIAGNOSIS_CATEGORIES as readonly string[]).includes(category) ? category : 'INSUFFICIENT_DATA';
}


// Translate only known, server-authored and explicitly allow-listed facts, never
// arbitrary Check content, local selector literals or model-generated explanations.
const factTextKeys: Readonly<Record<string, string>> = {
  'Configured assertion (value omitted)': 'EXPECTED_VALUE_OMITTED',
  'Assertion mismatch (value omitted)': 'ACTUAL_MISMATCH_OMITTED',
  'No raw application data or artifacts. Facts are observations, not proof of cause. No active requests. Candidate identity is an exact recorded label/tag match, not proof of business correctness.': 'PASSIVE_EVIDENCE_ONLY',
  'No raw application data or artifacts. Facts are observations, not proof of cause. No active requests. Candidate identity is an exact recorded label/tag or previously verified semantic anchor, not proof of business correctness.': 'PASSIVE_EVIDENCE_V2',
  'EXACT_PREVIOUS_SEMANTIC_ANCHOR_CURRENT_UNIQUE':'EXACT_PREVIOUS_SEMANTIC_ANCHOR_CURRENT_UNIQUE',
  'Locator repair requires a previously passing identical Check, a unique current candidate, current scope and explicit confirmation. Rollback restores only the locator and requires an unchanged version.': 'REPAIR_REQUIREMENTS',
  'SAME_TAG_AND_EXACT_RECORDED_LABEL_UNIQUE': 'SAME_TAG_AND_EXACT_RECORDED_LABEL_UNIQUE',
};
export const diagnosticFactTextKey = (value: unknown): string | undefined => typeof value === 'string' && Object.hasOwn(factTextKeys, value) ? factTextKeys[value] : undefined;
const errorCodes = ['SELECTOR_MISSING', 'SELECTOR_AMBIGUOUS', 'ASSERTION_MISMATCH', 'VARIABLE_ERROR', 'CONNECTION_ERROR', 'TIMEOUT', 'UNKNOWN'] as const;
export const diagnosticErrorTextKey = (value: unknown): string | undefined => typeof value === 'string' && (errorCodes as readonly string[]).includes(value) ? value : undefined;

/** Route an explicit failure-diagnosis request to the existing protected
 * diagnostic workflow, not the general planner which lacks failure facts. */
export function workspaceWantsFailureDiagnosis(prompt: string): boolean {
  const text = prompt.trim().toLocaleLowerCase();
  if (!text || /(?:не\s+(?:анализируй|диагностируй|разбирай)|do not diagnose)/iu.test(text)) return false;
  // Do not mistake authored test metadata (e.g. "для будущей диагностики")
  // or a compound create/edit command for a request about a recorded failure.
  if (/^(?:создай|добавь|измени|вставь|create|add|edit)\s/iu.test(text)) return false;
  return /(?:^(?:нужна|нужен|открой|проведи|выполни)\s+диагностик[ауи]|^диагностируй|объясни[^.!?]{0,80}(?:причин[ауые]\s+падения|падени[ея]|почему[^.!?]{0,40}(?:упал|провалил|падает))|почему[^.!?]{0,80}(?:упал|провалил|падает)|разбер[ии][^.!?]{0,80}(?:падени|упавш)|проанализируй[^.!?]{0,80}(?:падени|неуспешн|упавш)|предложи[^.!?]{0,80}исправлени[ея][^.!?]{0,80}локатор|diagnose[^.!?]{0,80}(?:fail|run)|explain[^.!?]{0,80}(?:failure|failed run)|why[^.!?]{0,80}failed)/iu.test(text);
}
