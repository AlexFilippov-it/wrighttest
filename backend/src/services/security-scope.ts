import { z } from 'zod';
import type { ProjectAccess } from '../utils/project-access';

// Pure validation only: no executor, transport or runtime hook is installed.
const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const action = z.enum(['inspect-response-headers', 'inspect-cookie-attributes']);
const bounded = (ceiling: number) => z.number().int().min(1).max(ceiling);
const limitsSchema = z.strictObject({
  projectConcurrency: bounded(4), originConcurrency: bounded(2),
  projectRequestsPerMinute: bounded(120), originRequestsPerMinute: bounded(60),
  requestBudget: bounded(200), runTimeoutMs: bounded(300_000), requestTimeoutMs: bounded(30_000),
});
const policySchema = z.strictObject({
  enabled: z.literal(true),
  projectId: id,
  environmentId: id,
  origins: z.array(z.string().max(512)).min(1).max(32),
  actions: z.array(action).min(1).max(2),
  limits: limitsSchema,
});

export const DEFAULT_SECURITY_LIMITS = Object.freeze({
  projectConcurrency: 1, originConcurrency: 1,
  projectRequestsPerMinute: 10, originRequestsPerMinute: 5,
  requestBudget: 20, runTimeoutMs: 60_000, requestTimeoutMs: 5_000,
});
export const sessionCookieNamesSchema = z.array(z.string().regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,80}$/)).max(16)
  .refine(names=>new Set(names).size===names.length);
const configurationSchema = z.strictObject({
  enabled: z.boolean(),
  collectTraffic: z.boolean().default(false),
  sessionCookieNames: sessionCookieNamesSchema.default([]),
  origins: z.array(z.string().max(512)).max(32),
  expiresAt: z.iso.datetime().nullable(),
  limits: limitsSchema,
});
export type SecurityConfiguration = z.infer<typeof configurationSchema>;
type SecurityLimits = SecurityConfiguration['limits'];

function validLimits(l: SecurityLimits) {
  return l.originConcurrency <= l.projectConcurrency &&
    l.originRequestsPerMinute <= l.projectRequestsPerMinute &&
    l.requestTimeoutMs <= l.runTimeoutMs;
}

const checkpoint = z.discriminatedUnion('phase', [
  z.strictObject({ phase: z.literal('start'), url: z.string() }),
  z.strictObject({ phase: z.literal('action'), url: z.string() }),
  z.strictObject({ phase: z.literal('redirect'), fromUrl: z.string(), url: z.string() }),
]);
export type ScopeCheckpoint = z.infer<typeof checkpoint>;
export type ScopeAction = z.infer<typeof action>;

function deny(): never { throw new Error('Security scope denied'); }

// Accept explicit HTTP(S) authorities only; never let URL repair a malformed origin.
export function exactOrigin(raw: string, originOnly = false) {
  if (raw.length > 8192 || /[\s\\\u0000-\u001f\u007f]/u.test(raw)) deny();
  const authority = /^https?:\/\/([a-z0-9.-]+|\[[0-9a-f:]+\])(?::([1-9]\d{0,4}))?(?=[/?#]|$)/i.exec(raw);
  if (!authority || (originOnly && !['', '/'].includes(raw.slice(authority[0].length)))) deny();
  try {
    const url = new URL(raw);
    if (url.hostname !== authority[1].toLowerCase()) deny();
    if (!url.hostname.startsWith('[') && (url.hostname.length > 253 ||
        url.hostname.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))) deny();
    return url.origin;
  } catch { return deny(); }
}

/** Declarative configuration only. No target is resolved or contacted. */
export function normalizeSecurityConfiguration(input: unknown, now = new Date()): SecurityConfiguration {
  const parsed = configurationSchema.safeParse(input);
  if (!parsed.success) deny();
  const config = parsed.data;
  if (!validLimits(config.limits)) deny();
  const origins = config.origins.map(value => exactOrigin(value, true));
  if (new Set(origins).size !== origins.length) deny();
  const expiry = config.expiresAt === null ? null : new Date(config.expiresAt);
  if (expiry !== null && !Number.isFinite(expiry.getTime())) deny();
  if (config.enabled && (!origins.length || !expiry || expiry.getTime() <= now.getTime())) deny();
  return { ...config, origins, expiresAt: expiry?.toISOString() ?? null };
}

/** Internal trust boundary. Pass the server-authenticated actor and fresh project membership,
 * never request-body role / source / project claims. MCP, API tokens and AI are not owner sessions. */
export function assertScopeOwner(
  auth: { source: string; userId: string }, access: Pick<ProjectAccess, 'member'> | null, projectId: string,
): void {
  if (auth?.source !== 'human-session' || !id.safeParse(auth.userId).success || !id.safeParse(projectId).success ||
      access?.member?.status !== 'ACTIVE' || access.member.role !== 'OWNER' ||
      access.member.userId !== auth.userId || access.member.projectId !== projectId) deny();
}

/** Call with the CURRENT server-stored policy at every checkpoint, not a queued policy snapshot.
 * This only verifies bounds. A matching origin MUST still pass the independent transport checks. */
export function assertWithinSecurityScope(
  policy: unknown,
  context: { projectId: string; environmentId: string; action: ScopeAction },
  point: ScopeCheckpoint,
): void {
  const p = policySchema.safeParse(policy), step = checkpoint.safeParse(point);
  if (!p.success || !step.success) deny();
  const s = p.data;
  if (s.projectId !== context?.projectId || s.environmentId !== context?.environmentId ||
      !s.actions.includes(context.action)) deny();
  const l = s.limits;
  if (!validLimits(l)) deny();
  const allowed = new Set(s.origins.map(value => exactOrigin(value, true)));
  if (allowed.size !== s.origins.length || new Set(s.actions).size !== s.actions.length) deny();
  const to = exactOrigin(step.data.url);
  if (!allowed.has(to)) deny();
  if (step.data.phase === 'redirect') {
    const from = exactOrigin(step.data.fromUrl);
    if (!allowed.has(from) || (from.startsWith('https:') && !to.startsWith('https:'))) deny();
  }
}
