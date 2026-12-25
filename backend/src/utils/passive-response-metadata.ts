import type { SecurityObservationMetadata } from '../services/security-observation-schema';

type Headers = Readonly<Record<string, string | string[] | undefined>>;

// Only fixed field names enter the output. It is intentionally not a security
// policy parser. Presence of a header is not evidence that it is effective.
function hasHeader(headers: Headers, name: string) {
  return typeof headers[name] === 'string' || (Array.isArray(headers[name]) && headers[name].length > 0);
}

function singleHeader(headers: Headers, name: string): string | undefined {
  const value = headers[name];
  if (typeof value !== 'string' || value.length > 1024) return undefined;
  return value.trim();
}

type CookieSummary = NonNullable<SecurityObservationMetadata['cookies']>;
function emptyCookieSummary(): CookieSummary {
  return {
    count: 0, secureCount: 0, httpOnlyCount: 0, sameSiteStrictCount: 0,
    sameSiteLaxCount: 0, sameSiteNoneCount: 0, sameSiteUnspecifiedCount: 0, sameSiteNoneWithoutSecureCount: 0
  };
}
function incrementCookie(target: CookieSummary, secure: boolean, httpOnly: boolean, sameSite?: 'strict' | 'lax' | 'none') {
  target.count++;
  if (secure) target.secureCount++;
  if (httpOnly) target.httpOnlyCount++;
  if (sameSite === 'strict') target.sameSiteStrictCount++;
  else if (sameSite === 'lax') target.sameSiteLaxCount++;
  else if (sameSite === 'none') {
    target.sameSiteNoneCount++;
    if (!secure) target.sameSiteNoneWithoutSecureCount = (target.sameSiteNoneWithoutSecureCount ?? 0) + 1;
  } else target.sameSiteUnspecifiedCount++;
}
function cookieAttributes(headers: Headers, sessionNames: readonly string[]) {
  const raw = headers['set-cookie'];
  if (raw !== undefined && !Array.isArray(raw)) return undefined;
  const items = raw ?? [];
  if (items.length > 32 || items.some((item) => typeof item !== 'string' || item.length > 4096)) return undefined;
  const cookies = emptyCookieSummary(), sessionCookies = emptyCookieSummary();
  for (const item of items) {
    const [pair, ...attributes] = item.split(';');
    const equals = pair.indexOf('=');
    const name = equals > 0 ? pair.slice(0, equals).trim() : '';
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) return undefined;
    let secure = false, httpOnly = false;
    let sameSite: 'strict' | 'lax' | 'none' | undefined;
    for (const attribute of attributes) {
      const match = /^\s*([^=]+?)(?:=(.*))?\s*$/.exec(attribute);
      if (!match) continue;
      switch (match[1].trim().toLowerCase()) {
        case 'secure': secure = true; break;
        case 'httponly': httpOnly = true; break;
        case 'samesite': {
          const value = match[2]?.trim().toLowerCase();
          sameSite = value === 'strict' || value === 'lax' || value === 'none' ? value : undefined;
          break;
        }
      }
    }
    incrementCookie(cookies, secure, httpOnly, sameSite);
    if (sessionNames.includes(name)) incrementCookie(sessionCookies, secure, httpOnly, sameSite);
  }
  return { cookies, ...(sessionCookies.count ? { sessionCookies } : {}) };
}

export type ObservedTls = { validFrom?: unknown; validTo?: unknown; trusted?: unknown; protocol?: unknown };
function isoDate(raw: unknown) {
  const time = typeof raw === 'number' && Number.isFinite(raw) ? raw * 1000
    : typeof raw === 'string' && raw.length <= 64 ? Date.parse(raw) : NaN;
  if (!Number.isFinite(time)) return undefined;
  try {
    const value = new Date(time).toISOString();
    return /^\d{4}-\d{2}-\d{2}T/.test(value) ? value : undefined;
  } catch { return undefined; }
}
export function projectNegotiatedTls(raw: ObservedTls | undefined): SecurityObservationMetadata['tls'] | undefined {
  if (!raw) return undefined;
  let validFrom = isoDate(raw.validFrom), validTo = isoDate(raw.validTo);
  if (validFrom && validTo && Date.parse(validFrom) > Date.parse(validTo)) {
    // Invalid ordering is not certificate evidence. Preserve other facts.
    validFrom = undefined; validTo = undefined;
  }
  const versions = {
    'TLSv1':'TLSv1','TLSv1.0':'TLSv1','TLS 1.0':'TLSv1',
    'TLSv1.1':'TLSv1.1','TLS 1.1':'TLSv1.1',
    'TLSv1.2':'TLSv1.2','TLS 1.2':'TLSv1.2',
    'TLSv1.3':'TLSv1.3','TLS 1.3':'TLSv1.3',
    'SSLv2':'SSLv2','SSLv3':'SSLv3'
  } as const;
  const protocol = typeof raw.protocol === 'string' && raw.protocol.length > 0 && raw.protocol.length <= 32
    ? (Object.hasOwn(versions, raw.protocol) ? versions[raw.protocol as keyof typeof versions] : 'unknown') : undefined;
  const trusted = typeof raw.trusted === 'boolean' ? raw.trusted : undefined;
  const safe = {
    ...(validFrom ? { validFrom } : {}), ...(validTo ? { validTo } : {}),
    ...(protocol ? { protocol } : {}), ...(trusted === undefined ? {} : { trusted })
  } as NonNullable<SecurityObservationMetadata['tls']>;
  return Object.keys(safe).length ? safe : undefined;
}

export function projectPassiveResponse(input: {
  scheme: 'http' | 'https';
  status?: number;
  headers?: Headers;
  completeHeaders: boolean;
  // A missing Set-Cookie in a partial map does not prove absence.
  completeCookieHeaders: boolean;
  sessionCookieNames?: readonly string[];
  tls?: ObservedTls;
  contract?: { expectedStatus: number; passed: boolean };
  jsonContract?: { count: number; passedCount: number };
}): SecurityObservationMetadata {
  const { headers } = input;
  const output: SecurityObservationMetadata = { scheme: input.scheme };
  if (Number.isInteger(input.status) && input.status! >= 100 && input.status! <= 599) output.status = input.status;
  if (headers) {
    const contentType = singleHeader(headers, 'content-type')?.split(';', 1)[0].toLowerCase();
    if (contentType) output.contentType = contentType === 'text/html' || contentType === 'application/xhtml+xml' ? 'html'
      : contentType === 'application/json' || contentType.endsWith('+json') ? 'json'
      : contentType.startsWith('text/') ? 'text' : 'other';
    const corsOrigin = singleHeader(headers, 'access-control-allow-origin');
    const credentials = singleHeader(headers, 'access-control-allow-credentials');
    const known = (name: string) => hasHeader(headers, name) || input.completeHeaders;
    output.headers = {
      ...(known('strict-transport-security') ? { hsts: hasHeader(headers, 'strict-transport-security') } : {}),
      ...(known('content-security-policy') ? { contentSecurityPolicy: hasHeader(headers, 'content-security-policy') } : {}),
      ...(known('x-content-type-options') ? { xContentTypeOptions: hasHeader(headers, 'x-content-type-options') } : {}),
      ...(known('x-frame-options') ? { xFrameOptions: hasHeader(headers, 'x-frame-options') } : {}),
      ...(known('referrer-policy') ? { referrerPolicy: hasHeader(headers, 'referrer-policy') } : {}),
      ...(!hasHeader(headers, 'access-control-allow-origin') ? (input.completeHeaders ? { accessControlAllowOrigin: 'absent' } : {})
        : corsOrigin ? { accessControlAllowOrigin: corsOrigin === '*' ? 'wildcard' : 'specific' } : {}),
      ...(!hasHeader(headers, 'access-control-allow-credentials') ? (input.completeHeaders ? { accessControlAllowCredentials: false } : {})
        : credentials === 'true' || credentials === 'false' ? { accessControlAllowCredentials: credentials === 'true' } : {})
    };
    if (input.completeCookieHeaders) {
      const aggregates = cookieAttributes(headers, input.sessionCookieNames ?? []);
      if (aggregates) {
        output.cookies = aggregates.cookies;
        if (aggregates.sessionCookies) output.sessionCookies = aggregates.sessionCookies;
      }
    }
  }
  if (input.scheme === 'https') {
    const tls = projectNegotiatedTls(input.tls);
    if (tls) output.tls = tls;
  }
  if (input.contract && Number.isInteger(input.contract.expectedStatus) && input.contract.expectedStatus >= 100 &&
      input.contract.expectedStatus <= 599 && typeof input.contract.passed === 'boolean') output.contract = {
    expectedStatus: input.contract.expectedStatus, passed: input.contract.passed
  };
  const summary = input.jsonContract;
  if (summary && Number.isInteger(summary.count) && Number.isInteger(summary.passedCount) &&
      summary.count > 0 && summary.count <= 100 && summary.passedCount >= 0 && summary.passedCount <= summary.count) {
    output.jsonContract = { count: summary.count, passedCount: summary.passedCount };
  }
  return output;
}

// Do not accept credentials, non-HTTP schemes, malformed or oversized URLs.
// A path is transient until the backend resolves a declared template or
// replaces unknown segments; raw URL and query are not handed to persistence.
export function candidateObservation(raw: string, method: string, origins: readonly string[]) {
  if (typeof raw !== 'string' || !/^https?:\/\//i.test(raw) || raw.length > 8192 || /[\s\\\u0000-\u001f\u007f]/u.test(raw) ||
    !['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(method)) return undefined;
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !origins.includes(url.origin)) return undefined;
    return {
      origin: url.origin, path: url.pathname, method: method as 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS',
      scheme: url.protocol === 'https:' ? 'https' as const : 'http' as const
    };
  } catch { return undefined; }
}
