export type WorkspaceScheduleActivationPreview = {
  scheduleId: string; version: string; cron: string; timezone: string; nextRunAt: string; expiresAt: string;
  scopeRevision: number; checks: {id:string;name:string}[]; oneShot: true;
};
export type WorkspaceScheduleActivationStatus = {
  workspaceControlled:boolean; eligible: boolean; enabled:boolean; code?: string; state:'DRAFT'|'ARMED'|'CONSUMED'|'REVOKED'|null;
  cron?:string; timezone?:string|null; preview?: WorkspaceScheduleActivationPreview; nextRunAt?: string|null; expiresAt?: string|null;
  consumedAt?: string|null; lastRunAt?: string|null;
};
export function workspaceSchedulePreviewReady(preview: WorkspaceScheduleActivationPreview|undefined, scheduleId:string, now=Date.now()): preview is WorkspaceScheduleActivationPreview {
  return !!preview && preview.scheduleId === scheduleId && preview.oneShot === true && typeof preview.version === 'string' && /^[a-f0-9]{64}$/.test(preview.version)
    && Number.isSafeInteger(preview.scopeRevision) && preview.scopeRevision > 0 && Date.parse(preview.nextRunAt) > now && Date.parse(preview.expiresAt) > now
    && Date.parse(preview.nextRunAt) <= Date.parse(preview.expiresAt) && typeof preview.cron === 'string' && !!preview.cron && typeof preview.timezone === 'string' && !!preview.timezone && Array.isArray(preview.checks) && preview.checks.length > 0
    && preview.checks.every(check=>!!check && typeof check.id==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(check.id) && typeof check.name==='string' && !!check.name)
    && new Set(preview.checks.map(check=>check.id)).size===preview.checks.length;
}
const allowedCodes = new Set(['NOT_FOUND','FORBIDDEN','SCOPE_DENIED','PLAN_STALE','CONTEXT_CHANGED','CHECK_CHANGED','BUSY','LIMIT','INVALID_INPUT','INVALID_RESPONSE','WORKSPACE_UNAVAILABLE','UNSUPPORTED_TASK','ALREADY_ENABLED','NOT_WORKSPACE_CONTROLLED','NOT_ELIGIBLE','SCHEDULE_CHANGED','ACTIVATION_EXPIRED','SCHEDULE_DISABLED','SCHEDULE_CONSUMED','SCHEDULE_ACTIVE','FIXTURE_REQUIRED','ACTIVATION_DENIED','SCHEDULE_ACTIVATION_DENIED']);
export function workspaceScheduleError(value:unknown):string {
  const code = typeof value === 'string' ? value : (value as {response?:{data?:{code?:unknown}}})?.response?.data?.code;
  return typeof code === 'string' && allowedCodes.has(code) ? code : 'WORKSPACE_UNAVAILABLE';
}

/** The backend returns INVALID_INPUT for a valid bound fixture draft whose
 * next occurrence is not within the one-shot horizon. Scope-denied/external
 * schedules never gain time-edit controls from this UI. */
export function workspaceScheduleCanEdit(status:WorkspaceScheduleActivationStatus|undefined):boolean {
  return !!status && status.workspaceControlled && status.state==='DRAFT' && !status.enabled && (status.eligible || status.code==='INVALID_INPUT') && typeof status.cron==='string' && typeof status.timezone==='string';
}
