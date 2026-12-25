import type { WorkspaceTask } from './ai-workspace';

export const DRAFT_PHASES = ['VALIDATING', 'REPAIRING', 'READY', 'BLOCKED'] as const;
export type DraftPhase = typeof DRAFT_PHASES[number];
export type DraftRequirement = {
  id: string; kind: string; quote: string; description: string; sectionId: string; status: 'COVERED' | 'UNMET';
};
export type DraftSection = {
  id: string; kind: string; title: string; status: 'VALID' | 'ERROR'; reasonCodes: string[]; requirementIds: string[]; preview?: unknown;
};
export type WorkspacePlanningDraft = {
  version: 1; phase: DraftPhase; attempts: 1 | 2; requirements: DraftRequirement[]; sections: DraftSection[];
  reasonCodes: string[]; question?: string;
};

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string';
const id = (value: unknown): value is string => text(value) && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const code = (value: unknown): value is string => text(value) && /^[A-Z0-9_]{1,80}$/.test(value);
const list = (value: unknown, predicate: (row: unknown) => boolean, max = 100): value is unknown[] => Array.isArray(value) && value.length <= max && value.every(predicate);

/** A draft is exclusively a validated server projection, not a local inference from the prompt. */
export function readWorkspacePlanningDraft(value: unknown): WorkspacePlanningDraft | undefined {
  if (!record(value) || value.version !== 1 || !DRAFT_PHASES.includes(value.phase as DraftPhase) || (value.attempts !== 1 && value.attempts !== 2)) return undefined;
  if (!list(value.requirements, row => record(row) && id(row.id) && code(row.kind) && text(row.quote) && text(row.description) && id(row.sectionId) && ['COVERED','UNMET'].includes(String(row.status)))) return undefined;
  if (!list(value.sections, row => record(row) && id(row.id) && code(row.kind) && text(row.title) && ['VALID','ERROR'].includes(String(row.status)) && list(row.reasonCodes,code,50) && list(row.requirementIds,id,100))) return undefined;
  if (!list(value.reasonCodes,code,50) || value.question !== undefined && value.question !== null && !text(value.question)) return undefined;
  const draft = value as unknown as WorkspacePlanningDraft;
  if (new Set(draft.sections.map(section=>section.id)).size !== draft.sections.length || new Set(draft.requirements.map(requirement=>requirement.id)).size !== draft.requirements.length) return undefined;
  return draft;
}

/** The immutable plan details, not a provisional task draft, are authoritative at approval. */
export function workspacePlanningDraft(task: Pick<WorkspaceTask,'planningDraft'|'plan'>): WorkspacePlanningDraft | undefined {
  return readWorkspacePlanningDraft(task.plan?.details?.planningDraft ?? task.planningDraft);
}
export function workspaceHasPlanningDraft(task: Pick<WorkspaceTask,'planningDraft'|'plan'>): boolean {
  return task.planningDraft != null || task.plan?.details?.planningDraft != null;
}
export function workspaceDraftComplete(draft: WorkspacePlanningDraft | undefined): boolean {
  if (!draft || draft.phase !== 'READY' || !draft.requirements.length || !draft.sections.length || draft.reasonCodes.length || draft.question) return false;
  const requirements = new Map(draft.requirements.map(row=>[row.id,row]));
  const sections = new Map(draft.sections.map(row=>[row.id,row]));
  return draft.requirements.every(row=>row.status === 'COVERED' && sections.get(row.sectionId)?.requirementIds.includes(row.id))
    && draft.sections.every(row=>row.status === 'VALID' && !row.reasonCodes.length && row.requirementIds.length>0 && row.requirementIds.every(requirementId=>requirements.get(requirementId)?.sectionId===row.id));
}
/** Legacy tasks have no draft projection. New draft tasks are never confirmable until the immutable plan is fully validated. */
export function workspaceCanConfirmPlan(task: Pick<WorkspaceTask,'status'|'plan'|'planVersion'|'planningDraft'>): boolean {
  if (task.status !== 'AWAITING_CONFIRMATION' || !task.planVersion || !task.plan?.operation || task.plan.operation.kind === 'CLARIFY') return false;
  if (!workspaceHasPlanningDraft(task)) return true;
  if (!workspaceDraftComplete(readWorkspacePlanningDraft(task.plan.details?.planningDraft))) return false;
  return task.planningDraft == null || workspaceDraftComplete(readWorkspacePlanningDraft(task.planningDraft));
}
