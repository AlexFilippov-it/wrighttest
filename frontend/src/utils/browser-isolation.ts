import type { SecurityConfiguration } from './security-configuration';

export type BrowserIsolationInput = {
  enabled: boolean; origins: string[]; dependencyOrigins: string[]; expiresAt: string | null;
  requestBudget: number; requestTimeoutMs: number; runTimeoutMs: number; maxConcurrency: 1;
  allowSavedAuthentication: boolean; revision: number;
};
export type BrowserIsolationConfiguration = BrowserIsolationInput & {
  projectId: string; environmentId: string; updatedAt: string | null;
  permissionCurrent: boolean; fixtureOriginsAllowed: boolean;
};
export const BROWSER_LIMIT_MAX = { requestBudget:200, requestTimeoutMs:30_000, runTimeoutMs:300_000 } as const;
export type BrowserIsolationDraft = Omit<BrowserIsolationInput,'expiresAt'|'requestBudget'|'requestTimeoutMs'|'runTimeoutMs'> & {
  expiresAtText: string; requestBudget: number | null; requestTimeoutMs: number | null; runTimeoutMs: number | null;
};
export function toBrowserIsolationDraft(config: BrowserIsolationConfiguration): BrowserIsolationDraft {
  return {
    enabled: config.enabled, origins:[...config.origins], dependencyOrigins:[...config.dependencyOrigins],
    expiresAtText:config.expiresAt ?? '', requestBudget: config.requestBudget,
    requestTimeoutMs:config.requestTimeoutMs, runTimeoutMs:config.runTimeoutMs,
    maxConcurrency:1, allowSavedAuthentication:config.allowSavedAuthentication, revision:config.revision
  };
}
export function eligibleBrowserOrigin(value:string, fixtureOriginsAllowed=false) {
  try {
    const url = new URL(value), host=url.hostname;
    if (url.origin !== value) return false;
    const ipv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host);
    if (fixtureOriginsAllowed && ipv4 && ['http:','https:'].includes(url.protocol)) {
      const [a,b]=host.split('.').map(Number);
      if (a===10 || a===172&&b>=16&&b<=31 || a===192&&b===168) return true;
    }
    return url.protocol==='https:' && !url.port && !ipv4 && !host.startsWith('[') && host.includes('.') &&
      !/(?:^|\.)(?:localhost|local|internal|intranet|lan|home|test|invalid|example|onion|arpa)$/i.test(host);
  } catch { return false; }
}
export function browserIsolationStatus(config:BrowserIsolationConfiguration, now:number) {
  if (!config.enabled) return 'disabled';
  if (!config.expiresAt || Date.parse(config.expiresAt)<=now) return 'expired';
  return config.permissionCurrent ? 'permitted' : 'scopeMismatch';
}
export function validateBrowserIsolationDraft(draft:BrowserIsolationDraft, scope:SecurityConfiguration, fixtureOriginsAllowed:boolean, now:number):
  { error?:'origins'|'expiry'|'limits'|'scope'; input?:BrowserIsolationInput } {
  const values = [...draft.origins,...draft.dependencyOrigins];
  if (draft.origins.length>16 || draft.dependencyOrigins.length>16 || new Set(values).size!==values.length ||
      values.some(x=>!eligibleBrowserOrigin(x,fixtureOriginsAllowed)) || draft.enabled&&!draft.origins.length) return {error:'origins'};
  let expiresAt:string|null=null;
  if (draft.expiresAtText) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(draft.expiresAtText) ||
        !Number.isFinite(Date.parse(draft.expiresAtText))) return {error:'expiry'};
    expiresAt = new Date(draft.expiresAtText).toISOString();
    if (expiresAt.slice(0,19)!==draft.expiresAtText.slice(0,19)) return {error:'expiry'};
  }
  if (draft.enabled && (!expiresAt || Date.parse(expiresAt)<=now)) return {error:'expiry'};
  for (const key of Object.keys(BROWSER_LIMIT_MAX) as Array<keyof typeof BROWSER_LIMIT_MAX>) {
    const value = draft[key];
    if (value===null || !Number.isInteger(value) || value<1 || value>BROWSER_LIMIT_MAX[key]) return {error:'limits'};
  }
  if (draft.requestTimeoutMs!>draft.runTimeoutMs!) return {error:'limits'};
  if (draft.enabled && (!scope.enabled || !scope.expiresAt || Date.parse(scope.expiresAt)<=now ||
      Date.parse(expiresAt!)>Date.parse(scope.expiresAt) || values.some(x=>!scope.origins.includes(x)) ||
      (Object.keys(BROWSER_LIMIT_MAX) as Array<keyof typeof BROWSER_LIMIT_MAX>).some(key=>draft[key]!>scope.limits[key]))) return {error:'scope'};
  const {expiresAtText,...valuesToSave}=draft;
  return {input:{...valuesToSave,requestBudget:draft.requestBudget!,requestTimeoutMs:draft.requestTimeoutMs!,runTimeoutMs:draft.runTimeoutMs!,expiresAt}};
}
