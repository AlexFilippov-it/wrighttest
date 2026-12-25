import { isIP } from 'node:net';
import { z } from 'zod';
import type { Prisma, BrowserIsolationConfiguration, SecurityConfiguration } from '@prisma/client';
import { exactOrigin } from './security-scope';
import { isCurrentScope } from './security-observations';

export type BrowserIsolationNamespace = { projectId: string; environmentId: string };
export const DEFAULT_BROWSER_ISOLATION_LIMITS = Object.freeze({
  requestBudget: 20, requestTimeoutMs: 5000, runTimeoutMs: 60_000, maxConcurrency: 1
});
const integer = (max: number) => z.number().int().min(1).max(max);
const configurationSchema = z.strictObject({
  enabled: z.boolean(),
  origins: z.array(z.string().max(512)).max(16),
  dependencyOrigins: z.array(z.string().max(512)).max(16),
  expiresAt: z.iso.datetime().nullable(),
  requestBudget: integer(200), requestTimeoutMs: integer(30_000), runTimeoutMs: integer(300_000),
  maxConcurrency: z.literal(1),
  allowSavedAuthentication: z.boolean(),
  revision: z.number().int().min(0).max(2_147_483_646)
});
export type BrowserIsolationInput = z.infer<typeof configurationSchema>;

function deny(): never { throw new Error('Invalid browser isolation configuration'); }

/** Test-only gate controls declaration of fixture IPs, not reachability.
 * The independently isolated runtime must verify owned network membership
 * and pinned destinations. No DNS resolution or connections occur here. */
export function browserIsolationFixtureMode(env: NodeJS.ProcessEnv = process.env) {
  return env.NODE_ENV === 'test' && (env.WRIGHTTEST_ISOLATED_BROWSER_RUNTIME==='compose'?Boolean(env.WT_COMPOSE_TEST_ORIGINS):/^wt-isobrowser-fixture-[a-zA-Z0-9][a-zA-Z0-9_.-]{0,40}$/.test(env.WRIGHTTEST_ISOLATED_BROWSER_TEST_NETWORK ?? ''));
}
function privateIpv4(host: string) {
  if (isIP(host) !== 4) return false;
  const [a,b] = host.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
export function normalizeBrowserIsolationOrigin(value: string, env: NodeJS.ProcessEnv = process.env) {
  let origin: string;
  try { origin = exactOrigin(value, true); } catch { return deny(); }
  const url = new URL(origin), host = url.hostname;
  if (browserIsolationFixtureMode(env) && privateIpv4(host) && (env.WRIGHTTEST_ISOLATED_BROWSER_RUNTIME!=='compose'||env.WT_COMPOSE_TEST_ORIGINS?.split(',').includes(origin))) return origin;
  // Production accepts exact HTTPS DNS origins only. DNS pinning and
  // public-address checks remain mandatory at runtime; no trust in DNS here.
  if (url.protocol !== 'https:' || url.port !== '' || host.startsWith('[') || isIP(host) ||
      !host.includes('.') || /(?:^|\.)(?:localhost|local|internal|intranet|lan|home|test|invalid|example|onion|arpa)$/i.test(host)) deny();
  return origin;
}

export function normalizeBrowserIsolation(input: unknown, now = new Date(), env: NodeJS.ProcessEnv = process.env): BrowserIsolationInput {
  const result = configurationSchema.safeParse(input);
  if (!result.success) deny();
  const data = result.data;
  if (data.requestTimeoutMs > data.runTimeoutMs) deny();
  const origins = data.origins.map(value => normalizeBrowserIsolationOrigin(value, env));
  const dependencyOrigins = data.dependencyOrigins.map(value => normalizeBrowserIsolationOrigin(value, env));
  const both = [...origins, ...dependencyOrigins];
  if (new Set(both).size !== both.length) deny();
  const expiry = data.expiresAt === null ? null : new Date(data.expiresAt);
  if (expiry !== null && !Number.isFinite(expiry.getTime())) deny();
  if (data.enabled && (!origins.length || !expiry || expiry <= now)) deny();
  return { ...data, origins, dependencyOrigins, expiresAt: expiry?.toISOString() ?? null };
}

type Permission = Pick<BrowserIsolationConfiguration,'enabled'|'origins'|'expiresAt'>;
export function currentBrowserIsolation(row: Permission | null | undefined, now = new Date()) {
  return Boolean(row?.enabled && row.origins.length && row.expiresAt && row.expiresAt > now);
}

type Constraints = {
  origins: string[]; dependencyOrigins: string[]; expiresAt: Date | null;
  requestBudget: number; requestTimeoutMs: number; runTimeoutMs: number; maxConcurrency: number;
};
/** Browser permission may only narrow the separately approved Security Scope.
 * Existing generic request/per-origin limits remain enforced independently. */
export function browserIsolationWithinScope(row: Constraints, scope: SecurityConfiguration | null, now = new Date()) {
  return Boolean(scope && isCurrentScope(scope, now) && row.expiresAt && scope.expiresAt &&
    row.expiresAt > now && row.expiresAt <= scope.expiresAt &&
    row.origins.length && [...row.origins, ...row.dependencyOrigins].every(origin => scope.origins.includes(origin)) &&
    row.requestBudget <= scope.requestBudget && row.requestTimeoutMs <= scope.requestTimeoutMs &&
    row.runTimeoutMs <= scope.runTimeoutMs && row.maxConcurrency <= Math.min(scope.originConcurrency, scope.projectConcurrency));
}

/** Validate persisted origin syntax and all bounds before presenting or using a current permission. */
export function validStoredBrowserIsolation(row: BrowserIsolationConfiguration | null, now = new Date()) {
  if (!row) return false;
  try {
    normalizeBrowserIsolation({
      enabled: row.enabled, origins: row.origins, dependencyOrigins: row.dependencyOrigins,
      expiresAt: row.expiresAt?.toISOString() ?? null, requestBudget: row.requestBudget,
      requestTimeoutMs: row.requestTimeoutMs, runTimeoutMs: row.runTimeoutMs,
      maxConcurrency: row.maxConcurrency, allowSavedAuthentication: row.allowSavedAuthentication, revision: row.revision
    }, now);
    return true;
  } catch { return false; }
}

/** Read the CURRENT permission for runtime use, never a request-supplied snapshot.
 * Stale/invalid configurations fail closed; revocation and newly reduced
 * separate Security Scope take effect without changing this row. */
export async function readBrowserIsolation(tx: Prisma.TransactionClient, namespace: BrowserIsolationNamespace) {
  const [row, scope] = await Promise.all([
    tx.browserIsolationConfiguration.findUnique({ where: { projectId_environmentId: namespace } }),
    tx.securityConfiguration.findUnique({ where: { projectId_environmentId: namespace } })
  ]);
  if (!row || !currentBrowserIsolation(row) || !browserIsolationWithinScope(row, scope)) return null;
  return validStoredBrowserIsolation(row) ? row : null;
}
