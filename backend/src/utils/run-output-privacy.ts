import { isSecretVariableName } from './variable-context';

const MASK = '••••••';
const VARIABLE_REFERENCE = /^\{\{[A-Z][A-Z0-9_]*\}\}$/i;
const PROTECTED_FIELDS = /^(?:password|passwd|(?:access|refresh|api)[_-]?token|token|api[_-]?key(?:value)?|secret|authorization|proxy[_-]?authorization|(?:set[_-]?)?cookies?|auth[_-]?code|verification[_-]?code|otp|credential(?:s)?|private[_-]?key|session[_-]?id|storage[_-]?key|storage[_-]?state|auth[_-]?state|encrypted[_-]?credentials)$/i;

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function safeField(value: unknown): unknown {
  if (typeof value === 'string' && VARIABLE_REFERENCE.test(value)) return value;
  return MASK;
}

function sensitiveName(name: unknown): boolean {
  return typeof name === 'string' && (isSecretVariableName(name) || /session[_-]?id/i.test(name));
}

function redactSecrets(text: string, secrets: readonly string[]): string {
  let safe = text;
  for (const secret of secrets) if (secret) safe = safe.split(secret).join(MASK);
  return safe
    .replace(/(https?:\/\/)[^/\s@]+@/gi, '$1')
    .replace(/([?&#])([^=&#\s]+)=([^&#\s"'<>]*)/g, (original, separator: string, key: string) => {
      let name = key;
      try { name = decodeURIComponent(key); } catch { /* leave malformed names unchanged */ }
      return PROTECTED_FIELDS.test(name) || sensitiveName(name) ? `${separator}${key}=${MASK}` : original;
    })
    .replace(/\bwt[ms]_[a-zA-Z0-9_-]{20,}\b/g, MASK)
    .replace(/\b(Bearer|Basic) [a-zA-Z0-9._+/=-]{6,}/gi, '$1 ' + MASK)
    .replace(/(\b(?:set-cookie|cookie|authorization|proxy-authorization)\s*:\s*)[^\r\n]+/gi, '$1' + MASK);
}

export function sanitizeRunDiagnostic(value: unknown, secrets: readonly string[] = []): unknown {
  if (typeof value === 'string') return redactSecrets(value, secrets);
  if (Array.isArray(value)) return value.map((item) => sanitizeRunDiagnostic(item, secrets));
  const object = record(value);
  if (!object) return value;
  const namedSecret = object.secret === true || object.generator === 'password' || sensitiveName(object.variableName);
  return Object.fromEntries(Object.entries(object).flatMap(([key, child]) => {
    if (key === 'value' && namedSecret) return [];
    if (PROTECTED_FIELDS.test(key) && key !== 'secret') return [[key, safeField(child)]];
    // Output data can contain user-controlled labels. Redact secrets found in
    // values and keys without treating the labels as trusted configuration.
    return [[redactSecrets(key, secrets), sanitizeRunDiagnostic(child, secrets)]];
  }));
}

export function hasCredentialBrowserStep(step: unknown): boolean {
  const item = record(step);
  if (!item) return false;
  return item.action === 'fill' && (
    item.secret === true || [item.selector, item.elementText, ...(Array.isArray(item.selectorCandidates) ? item.selectorCandidates : [])]
      .some(sensitiveName)
  );
}

/** Artifact classification is conservative when execution is known to use
 * credentials/secret values. This is not a scanner of arbitrary target data. */
export function hasArtifactSensitiveUrl(value: unknown): boolean {
  return typeof value === 'string' && sanitizeRunDiagnostic(value) !== value;
}

export function hasArtifactSensitiveStep(step: unknown): boolean {
  const item = record(step);
  if (!item) return false;
  return hasCredentialBrowserStep(item) || item.secret === true ||
    item.action === 'captureValue' || item.action === 'httpRequest' || item.action === 'uploadFile' || item.action === 'downloadAssert' ||
    (item.action === 'executeSql' && Boolean(item.saveResultAs)) ||
    (item.action === 'goto' && hasArtifactSensitiveUrl(item.value));
}

export function sanitizeReadOnlyStepDefinition(step: unknown, secrets: readonly string[] = []): Record<string, unknown> | undefined {
  const input = record(step);
  if (!input) return undefined;
  const clean = sanitizeRunDiagnostic(input, secrets) as Record<string, unknown>;
  if (hasCredentialBrowserStep(input) && 'value' in input) clean.value = safeField(input.value);

  const http = record(clean.http);
  const originalHttp = record(input.http);
  if (http && originalHttp) {
    for (const listName of ['headers', 'queryParams'] as const) {
      if (Array.isArray(http[listName])) http[listName] = http[listName].map((item) => {
        const field = record(item);
        return field && (field.secret === true || sensitiveName(field.key))
          ? { ...field, value: safeField(field.value) } : item;
      });
    }
    const body = record(http.body);
    const originalBody = record(originalHttp.body);
    if (body && originalBody && Array.isArray(body.fields)) {
      body.fields = body.fields.map((item) => {
        const field = record(item);
        return field && sensitiveName(field.key) ? { ...field, value: safeField(field.value) } : item;
      });
    }
    if (body?.type === 'json' && typeof originalBody?.value === 'string') {
      try { body.value = JSON.stringify(sanitizeRunDiagnostic(JSON.parse(originalBody.value), secrets)); }
      catch { body.value = safeField(originalBody.value); }
    }
    if (body?.type === 'text' && originalBody?.value !== undefined) body.value = safeField(originalBody.value);
    const auth = record(http.auth);
    if (auth?.type === 'basic') auth.username = safeField(auth.username);
  }
  return clean;
}

export function sanitizeRunStepDefinition(step: unknown, secrets: readonly string[] = []): unknown {
  const input = record(step);
  if (!input) return undefined;
  const clean = sanitizeRunDiagnostic(input, secrets) as Record<string, unknown>;
  if (hasCredentialBrowserStep(input) && 'value' in input) clean.value = safeField(input.value);

  // The result page displays a request's method/target and separate response
  // metadata; it never needs the stored outbound headers, credentials or body.
  const http = record(clean.http);
  if (http) clean.http = { method: http.method, url: http.url };

  if (record(input.parameters)) {
    clean.parameters = Object.fromEntries(Object.entries(record(input.parameters)!).map(([name, value]) => [name, safeField(value)]));
  }
  return clean;
}

export type RunVariableSnapshot = {
  projectVariables?: Record<string, unknown>;
  environmentVariables?: Record<string, unknown>;
  testDataVariables?: Record<string, unknown>;
  runInputs?: Record<string, unknown>;
  secretNames?: string[];
  sources?: Record<string, string>;
};

export function collectRunSecrets(snapshot: RunVariableSnapshot, includeProtectedSources = false) {
  const names = new Set(snapshot.secretNames);
  const values = new Set<string>();
  const collect = (value: unknown) => {
    if (typeof value === 'string' && value) values.add(value);
    else if (typeof value === 'number' || typeof value === 'boolean') values.add(String(value));
    else if (Array.isArray(value)) value.forEach(collect);
    else if (record(value)) Object.values(record(value)!).forEach(collect);
  };
  const sourceMaps = [
    { values: snapshot.projectVariables, protected: true },
    { values: snapshot.environmentVariables, protected: true },
    { values: snapshot.testDataVariables, protected: false },
    { values: snapshot.runInputs, protected: false }
  ];
  for (const source of sourceMaps) {
    for (const [name, value] of Object.entries(source.values ?? {})) {
      const protectedSource = source.protected || ['environment', 'project'].includes(snapshot.sources?.[name] ?? '');
      if (names.has(name) || sensitiveName(name) || (includeProtectedSources && protectedSource)) collect(value);
    }
  }
  return [...values].sort((a, b) => b.length - a.length);
}

export function maskRunVariables(value: unknown, secretNames: readonly string[] = [], secrets: readonly string[] = []) {
  const object = record(value);
  if (!object) return null;
  const names = new Set(secretNames);
  return Object.fromEntries(Object.entries(object).map(([name, item]) => [
    redactSecrets(name, secrets),
    names.has(name) || sensitiveName(name) ? MASK : sanitizeRunDiagnostic(item, secrets)
  ]));
}
