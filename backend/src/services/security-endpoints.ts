import { z } from 'zod';
import { exactOrigin } from './security-scope';

export const methods = ['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS','TRACE'] as const;
export type SecurityEndpointKey = {origin:string; method:string; path:string};
export const endpointSchema = z.strictObject({
  origin: z.string().max(512), method: z.enum(methods), path: z.string().max(1000),
});
export const MAX_ENDPOINTS = 2000;
const segment = /^(?:[A-Za-z0-9][A-Za-z0-9_.-]{0,80}|\{[A-Za-z][A-Za-z0-9_]{0,39}\})$/;
function authoredPath(path: string) {
  if (path === '/') return path;
  if (!path.startsWith('/') || path.length > 1000) throw new Error('Invalid endpoint');
  const parts = path.slice(1).replace(/\/$/, '').split('/');
  if (!parts.length || parts.length > 30 || parts.some(p => !segment.test(p) || p === '.' || p === '..')) throw new Error('Invalid endpoint');
  return '/' + parts.map(part=>part.startsWith('{')?'{value}':part).join('/') + (path.endsWith('/') ? '/' : '');
}
export function normalizeEndpoint(value: unknown): SecurityEndpointKey {
  const {origin,method,path} = endpointSchema.parse(value);
  return { origin: exactOrigin(origin, true), method, path: authoredPath(path) };
}

// Raw URLs are not a trustworthy source of static route names. Match only
// explicitly authored templates; otherwise keep a tiny fixed public vocabulary.
const safeSegments = new Set(['api','health','status','v1','v2','v3','v4','v5','public','catalog','products','items','users','orders','search','login','logout','auth','settings']);
export function normalizeObservedEndpoint(value: SecurityEndpointKey, authored: readonly string[]): SecurityEndpointKey {
  const origin = exactOrigin(value.origin, true), method = z.enum(methods).parse(value.method);
  const raw = value.path;
  if (!raw.startsWith('/') || raw.length > 2048 || /[?#\\\x00-\x1f\x7f]/.test(raw)) throw new Error('Invalid observed path');
  if (raw === '/') return {origin,method,path:'/'};
  const trailing = raw.endsWith('/');
  const parts = raw.slice(1).replace(/\/$/,'').split('/');
  if (parts.length > 30 || parts.some(p => !p || p === '.' || p === '..')) throw new Error('Invalid observed path');
  const candidates = authored.filter(path => {
    try { authoredPath(path); } catch { return false; }
    const template = path.slice(1).replace(/\/$/,'').split('/');
    return path.endsWith('/') === trailing && template.length === parts.length &&
      template.every((p,i) => p.startsWith('{') || p === parts[i]);
  }).sort((a,b) => (a.match(/\{/g)?.length ?? 0) - (b.match(/\{/g)?.length ?? 0) || a.localeCompare(b));
  const path = candidates[0] ? authoredPath(candidates[0]) : '/' + parts.map(p => safeSegments.has(p) ? p : '{value}').join('/') + (trailing ? '/' : '');
  return {origin,method,path};
}

type Dict = Record<string,unknown>;
function object(v: unknown): Dict | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Dict : undefined;
}
export function parseOpenApi(origin: string, value: unknown): SecurityEndpointKey[] {
  const normalizedOrigin = exactOrigin(origin, true);
  const spec = object(value), paths = object(spec?.paths);
  if (!spec || !paths || !(typeof spec.openapi === 'string' && /^3\./.test(spec.openapi) || spec.swagger === '2.0')) throw new Error('Invalid specification');
  if (spec.swagger === '2.0' && spec.basePath !== undefined && spec.basePath !== '/') throw new Error('Unsupported base path');
  const result = new Map<string,SecurityEndpointKey>();
  for (const [path, value] of Object.entries(paths)) {
    const item = object(value);
    if (!item || '$ref' in item) continue;
    for (const method of methods) {
      const op = object(item[method.toLowerCase()]);
      if (!op || '$ref' in op) continue;
      const key = normalizeEndpoint({origin: normalizedOrigin, method, path});
      result.set(method + ' ' + key.path, key);
      if (result.size > 100) throw new Error('Too many operations');
    }
  }
  if (!result.size) throw new Error('No supported operations');
  return [...result.values()];
}
