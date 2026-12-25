// Output from the WrightTest API and the tested page is data, never authority.
const MARKER = '[REDACTED]';
const SENSITIVE = /^(?:password|passwd|(?:access|refresh|api)[_-]?token|token|api[_-]?key(?:value)?|authorization|proxy[_-]?authorization|(?:set[_-]?)?cookies?|auth[_-]?code|verification[_-]?code|otp|credential(?:s)?|private[_-]?key|session[_-]?id|storage[_-]?key|storage[_-]?state|auth[_-]?state|encrypted[_-]?credentials)$/i;
const SECRET_NAME = /password|passwd|secret|token|api[_-]?key|authorization|auth[_-]?code|verification[_-]?code|otp|cookie|credential|private[_-]?key|session[_-]?id/i;
const REFERENCE = /^\{\{[A-Z][A-Z0-9_]*\}\}$/i;

export function safeDiagnosticText(value: string) {
  return value
    .replace(/(https?:\/\/)[^/\s@]+@/gi, '$1')
    .replace(/((?:ticket|trace)(?:=|%3d|%253d))[^\s&"'<>]*/gi, '$1' + MARKER)
    .replace(/([?&#])([^=&#\s]+)=([^&#\s"'<>]*)/g, (original, separator: string, key: string) => {
      let name = key;
      try { name = decodeURIComponent(key); } catch { /* malformed input remains data */ }
      return SENSITIVE.test(name) || SECRET_NAME.test(name) ? `${separator}${key}=${MARKER}` : original;
    })
    .replace(/\b(?:wtm|wts)_[a-zA-Z0-9_-]{20,}\b/g, MARKER)
    .replace(/\b(Bearer|Basic) [a-zA-Z0-9._+/=-]{6,}/gi, '$1 ' + MARKER)
    .replace(/(\b(?:set-cookie|cookie|authorization|proxy-authorization)\s*:\s*)[^\r\n]+/gi, '$1' + MARKER);
}

export function sanitizeToolOutput<T>(value: T): T {
  function visit(item: unknown): unknown {
    if (typeof item === 'string') return safeDiagnosticText(item);
    if (Array.isArray(item)) return item.map(visit);
    if (!item || typeof item !== 'object') return item;
    const record = item as Record<string, unknown>;
    const declaredSensitive = record.secret === true || record.generator === 'password'
      || (typeof record.variableName === 'string' && SECRET_NAME.test(record.variableName));
    const namedSensitive = typeof record.key === 'string' && SECRET_NAME.test(record.key);
    const credentialEntry = record.action === 'fill'
      && typeof record.selector === 'string' && SECRET_NAME.test(record.selector);
    return Object.fromEntries(Object.entries(record).flatMap(([key, child]) => {
      if (/^(?:downloadUrl|viewerUrl|tracePath|runInputsSnapshot|variablesSnapshot)$/i.test(key)) return [];
      if (key === 'value' && (declaredSensitive || namedSensitive || credentialEntry) || SENSITIVE.test(key)) {
        return typeof child === 'string' && (REFERENCE.test(child) || child === '••••••' || child === MARKER)
          ? [[key, child]] : [];
      }
      return [[safeDiagnosticText(key), visit(child)]];
    }));
  }
  return visit(value) as T;
}
