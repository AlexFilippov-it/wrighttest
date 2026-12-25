export const SECURITY_LIMIT_MAX = {
  projectConcurrency: 4,
  originConcurrency: 2,
  projectRequestsPerMinute: 120,
  originRequestsPerMinute: 60,
  requestBudget: 200,
  runTimeoutMs: 300000,
  requestTimeoutMs: 30000
} as const;

export type SecurityLimit = keyof typeof SECURITY_LIMIT_MAX;
export type SecurityLimits = Record<SecurityLimit, number>;
export type SecurityConfigurationInput = {
  enabled: boolean;
  collectTraffic: boolean;
  sessionCookieNames?: string[];
  origins: string[];
  expiresAt: string | null;
  limits: SecurityLimits;
};
export type SecurityConfiguration = SecurityConfigurationInput & {
  projectId: string;
  environmentId: string;
  updatedAt: string | null;
};

export type SecurityDraft = {
  enabled: boolean;
  collectTraffic: boolean;
  sessionCookieNamesText: string;
  originsText: string;
  expiresAtText: string;
  limits: Record<SecurityLimit, number | null>;
};
export type SecurityDraftErrors = Partial<Record<SecurityLimit | 'origins' | 'expiresAt' | 'sessionCookieNames', 'range' | 'relation' | 'origin' | 'future' | 'date' | 'cookieNames'>>;

export function toSecurityDraft(config: SecurityConfigurationInput): SecurityDraft {
  return {
    enabled: config.enabled,
    collectTraffic: config.collectTraffic === true,
    sessionCookieNamesText: (config.sessionCookieNames ?? []).join('\n'),
    originsText: config.origins.join('\n'),
    expiresAtText: config.expiresAt ?? '',
    limits: { ...config.limits }
  };
}

export function configurationStatus(config: SecurityConfigurationInput, now: number): 'disabled' | 'expired' | 'configured' {
  if (!config.enabled) return 'disabled';
  if (!config.expiresAt || !Number.isFinite(Date.parse(config.expiresAt)) || Date.parse(config.expiresAt) <= now) return 'expired';
  return 'configured';
}

function canonicalOrigin(raw: string): string | null {
  if (raw.length > 512 || /[\s\\\u0000-\u001f\u007f]/u.test(raw)) return null;
  const authority = /^https?:\/\/([a-z0-9.-]+|\[[0-9a-f:]+\])(?::([1-9]\d{0,4}))?\/?$/i.exec(raw);
  if (!authority) return null;
  try {
    const url = new URL(raw);
    if (url.hostname !== authority[1].toLowerCase()) return null;
    if (!url.hostname.startsWith('[') && (url.hostname.length > 253 || url.hostname.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))) return null;
    return url.origin;
  } catch { return null; }
}

export function validateSecurityDraft(draft: SecurityDraft, now: number): { errors: SecurityDraftErrors; input?: SecurityConfigurationInput } {
  const errors: SecurityDraftErrors = {};
  const rawOrigins = draft.originsText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const origins = rawOrigins.map(canonicalOrigin);
  if ((draft.enabled && !origins.length) || origins.length > 32 || origins.includes(null) || new Set(origins).size !== origins.length) errors.origins = 'origin';
  const sessionCookieNames = draft.sessionCookieNamesText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (sessionCookieNames.length > 16 || new Set(sessionCookieNames).size !== sessionCookieNames.length || sessionCookieNames.some(name => !/^[!#$%&'\*+\-.^_`|~0-9A-Za-z]{1,80}$/.test(name))) errors.sessionCookieNames = 'cookieNames';
  let expiresAt: string | null = null;
  if (draft.expiresAtText.trim()) {
    const raw = draft.expiresAtText.trim();
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(raw) || !Number.isFinite(Date.parse(raw))) errors.expiresAt = 'date';
    else {
      expiresAt = new Date(raw).toISOString();
      if (expiresAt.slice(0, 19) !== raw.slice(0, 19)) errors.expiresAt = 'date';
    }
  }
  if (draft.enabled && !errors.expiresAt && (!expiresAt || Date.parse(expiresAt) <= now)) errors.expiresAt = 'future';
  for (const key of Object.keys(SECURITY_LIMIT_MAX) as SecurityLimit[]) {
    const value = draft.limits[key];
    if (value === null || !Number.isInteger(value) || value < 1 || value > SECURITY_LIMIT_MAX[key]) errors[key] = 'range';
  }
  for (const [dependent, base] of [['originConcurrency', 'projectConcurrency'], ['originRequestsPerMinute', 'projectRequestsPerMinute'], ['requestTimeoutMs', 'runTimeoutMs']] as const) {
    if (!errors[dependent] && !errors[base] && draft.limits[dependent]! > draft.limits[base]!) errors[dependent] = 'relation';
  }
  if (Object.keys(errors).length) return { errors };
  return { errors, input: { enabled: draft.enabled, collectTraffic: draft.collectTraffic === true, sessionCookieNames, origins: origins as string[], expiresAt, limits: draft.limits as SecurityLimits } };
}
