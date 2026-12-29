import { isSecretVariableName, type VariableEntry } from './variable-context';
import type { RunVariableSnapshot } from './run-output-privacy';

// Bounded per-run diagnostics policy. If the set cannot be represented, omit
// user-derived diagnostics rather than silently ignoring additional secrets.
const MAX_LITERALS = 512;
const MAX_LITERAL_CHARS = 65_536;
const MAX_DEPTH = 64;
const MAX_NODES = 20_000;
const MAX_TEXT_CHARS = 262_144;
// All WrightTest bearer profiles have 32 random bytes encoded as 43 base64url chars.
const TOKEN_LITERAL = /wt[msc]_[A-Za-z0-9_-]{43}/g;
const MASKS = ['••••••', '[REDACTED]', '<hidden>'];

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function escapePattern(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Persists neither the set of known values nor cleartext aliases. This is
 * exact-literal protection, not general taint inference: encoded, truncated,
 * transformed, or unknown target data cannot be inferred. No change to
 * execution inputs; a matching Suite output keeps its value, marked secret.
 */
export class RunResultSecretRedactor {
  private readonly literals = new Set<string>();
  private literalChars = 0;
  private incomplete = false;
  private patterns?: { has: RegExp; replace: RegExp };
  private replacement?: string;

  constructor(snapshot: RunVariableSnapshot = {}) {
    const names = new Set(snapshot.secretNames);
    for (const source of [snapshot.projectVariables, snapshot.environmentVariables, snapshot.testDataVariables, snapshot.runInputs]) {
      for (const [name, value] of Object.entries(source ?? {})) {
        if (names.has(name) || isSecretVariableName(name) || /session[_-]?id/i.test(name)) this.observe(value);
        this.observeTokenLiterals(value);
      }
    }
  }

  get hasSensitiveValues(): boolean {
    return this.incomplete || this.literals.size > 0;
  }

  /** For values already known by the caller to be credentials. */
  observe(value: unknown): void {
    let count = 0;
    const collect = (item: unknown, depth: number) => {
      if (this.incomplete) return;
      if (++count > MAX_NODES || depth > MAX_DEPTH) {
        this.incomplete = true;
        return;
      }
      if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') {
        const literal = String(item);
        if (!literal || this.literals.has(literal)) return;
        if (this.literals.size >= MAX_LITERALS || this.literalChars + literal.length > MAX_LITERAL_CHARS) {
          this.incomplete = true;
          return;
        }
        this.literals.add(literal);
        this.literalChars += literal.length;
        this.patterns = undefined;
        this.replacement = undefined;
        return;
      }
      if (Array.isArray(item)) {
        for (const child of item) collect(child, depth + 1);
      } else {
        for (const [key, child] of Object.entries(object(item) ?? {})) {
          collect(key, depth + 1);
          collect(child, depth + 1);
        }
      }
    };
    collect(value, 0);
  }

  /** Scan only already captured values/structured diagnostics for exact token
   * shapes. Bounded failure is conservative; no DOM, network or filesystem reads. */
  observeTokenLiterals(value: unknown): void {
    let nodes=0;
    const visit=(item:unknown,depth:number)=>{
      if(this.incomplete)return;
      if(++nodes>MAX_NODES||depth>MAX_DEPTH){this.incomplete=true;return;}
      if(typeof item==='string'){
        if(item.length>MAX_TEXT_CHARS){this.incomplete=true;return;}
        for(const match of item.matchAll(TOKEN_LITERAL))this.observe(match[0]);
      }else if(Array.isArray(item)){for(const child of item)visit(child,depth+1);}
      else for(const [key,child] of Object.entries(object(item)??{})){visit(key,depth+1);visit(child,depth+1);}
    };
    visit(value,0);
  }

  observeRuntime(entries: readonly Pick<VariableEntry, 'secret' | 'value'>[]): void {
    for (const entry of entries) {if(entry.secret)this.observe(entry.value);this.observeTokenLiterals(entry.value);}
  }

  /** Use only actually loaded/captured browser storage, never request metadata. */
  observeStorageState(state: unknown): void {
    const storage = object(state);
    for (const cookie of list(storage?.cookies)) this.observe(object(cookie)?.value);
    for (const origin of list(storage?.origins)) {
      const item = object(origin);
      for (const entry of list(item?.localStorage)) this.observe(object(entry)?.value);
      for (const database of list(item?.indexedDB)) {
        for (const store of list(object(database)?.stores)) {
          for (const record of list(object(store)?.records)) {
            const row = object(record);
            this.observe(row?.key);
            this.observe(row?.value);
          }
        }
      }
    }
  }

  private matcher() {
    if (!this.patterns && this.literals.size && !this.incomplete) {
      const escaped = [...this.literals].sort((a, b) => b.length - a.length).map(escapePattern).join('|');
      try {
        this.patterns = { has: new RegExp(escaped), replace: new RegExp(escaped, 'g') };
        this.replacement = MASKS.find((mask) => !this.patterns!.has.test(mask)) ?? '';
      } catch {
        this.incomplete = true;
      }
    }
    return this.patterns;
  }

  text(value: string): string {
    this.observeTokenLiterals(value);
    if (!this.literals.size && !this.incomplete) return value;
    const matcher = this.matcher();
    if (this.incomplete || value.length > MAX_TEXT_CHARS) return '';
    if (!matcher?.has.test(value)) return value;
    const mask = this.replacement;
    if (!mask) return '';
    const redacted = value.replace(matcher.replace, () => mask);
    return matcher.has.test(redacted) ? mask : redacted;
  }

  private consistsOfKnownData(value: unknown): boolean {
    if (!this.literals.size && !this.incomplete) return false;
    const matcher = this.matcher();
    let count = 0;
    const contains = (item: unknown, depth: number): boolean => {
      if (this.incomplete || ++count > MAX_NODES || depth > MAX_DEPTH) return true;
      if (typeof item === 'string') return item.length > MAX_TEXT_CHARS || Boolean(matcher?.has.test(item));
      if (typeof item === 'number' || typeof item === 'boolean') return this.literals.has(String(item));
      if (Array.isArray(item)) return item.some((child) => contains(child, depth + 1));
      return Object.entries(object(item) ?? {}).some(([key, child]) => contains(key, depth + 1) || contains(child, depth + 1));
    };
    return contains(value, 0);
  }

  /** Mark literal aliases on the copy used by downstream Suite steps. */
  handoffEntries(entries: VariableEntry[]): VariableEntry[] {
    this.observeRuntime(entries);
    if (!this.literals.size && !this.incomplete) return entries;
    return entries.map((entry) => !entry.secret && this.consistsOfKnownData(entry.value)
      ? { ...entry, secret: true } : entry);
  }

  /**
   * Only scrub application data/diagnostics. Keep the step status, HTTP
   * status codes, counts, timings, artifact references and enums intact.
   */
  stepResults<T extends object>(steps: T[]): T[] {
    this.observeTokenLiterals(steps);
    if (!this.literals.size && !this.incomplete) return steps;
    const cleanText = (value: unknown) => typeof value === 'string' ? this.text(value) : value;
    const cleanCapture = (value: unknown) => {
      const row = object(value);
      if (!row) return value;
      const clean = { ...row, variableName: cleanText(row.variableName) };
      if (row.secret === true || this.consistsOfKnownData(row.value)) {
        const { value: _value, ...metadata } = clean as Record<string, unknown>;
        return { ...metadata, secret: true };
      }
      return clean;
    };
    return steps.map((step) => {
      const row = step as Record<string, unknown>;
      const result = { ...row };
      // A late-observed credential or session can invalidate earlier optional
      // locator diagnostics. Do not retain candidate identifiers on that run.
      delete result.locatorRepairObservation;
      delete result.smartHealingBaseline;
      // Quality summaries are structured metrics only in sensitive runs; no
      // visual profile/locator or screenshot capability is carried forward.
      const visual=object(row.visual);if(visual){const {profile:_profile,candidateId:_candidate,...safe}=visual;result.visual={...safe,imageEvidence:'RESTRICTED'};}
      const accessibility=object(row.accessibility);if(accessibility){const scrub=(value:unknown)=>list(value).map(item=>{const entry=object(item);return entry?{...entry,description:cleanText(entry.description),paths:this.incomplete?[]:list(entry.paths).map(cleanText)}:item;});result.accessibility={...accessibility,violations:scrub(accessibility.violations),passes:scrub(accessibility.passes),incomplete:scrub(accessibility.incomplete),inapplicable:scrub(accessibility.inapplicable)};}

      if ('target' in row) result.target = cleanText(row.target);
      if ('error' in row) result.error = cleanText(row.error);
      if ('captured' in row) result.captured = cleanCapture(row.captured);
      if ('generated' in row) result.generated = cleanCapture(row.generated);

      const variableError = object(row.variableError);
      if (variableError) result.variableError = {
        ...variableError,
        ...('variableName' in variableError ? { variableName: cleanText(variableError.variableName) } : {}),
        ...('expectedType' in variableError ? { expectedType: cleanText(variableError.expectedType) } : {}),
      };

      const database = object(row.database);
      if (database) result.database = {
        ...database,
        connectionName: cleanText(database.connectionName),
        ...(Array.isArray(database.columns) ? {
          columns: this.incomplete ? [] : database.columns.map(cleanText),
        } : {}),
        ...(Array.isArray(database.rows) ? {
          rows: this.incomplete ? [] : database.rows.map((item) => Object.fromEntries(
            Object.entries(object(item) ?? {}).map(([name, value]) => [
              this.text(name),
              typeof value === 'string' ? (value.endsWith('…') ? null : this.text(value))
                : this.consistsOfKnownData(value) ? null : value,
            ])
          )),
        } : {})
      };

      const http = object(row.http);
      if (http) result.http = {
        ...http,
        url: cleanText(http.url),
        requestHeaderNames: list(http.requestHeaderNames).map(cleanText),
        responseHeaderNames: list(http.responseHeaderNames).map(cleanText),
        assertions: list(http.assertions).map((item) => {
          const assertion = object(item);
          return assertion ? { ...assertion, message: cleanText(assertion.message) } : item;
        }),
        captures: list(http.captures).map(cleanCapture)
      };
      return result as T;
    });
  }
}
