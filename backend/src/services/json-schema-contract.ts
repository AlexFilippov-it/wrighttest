import Ajv, { type ErrorObject } from 'ajv';
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { Worker } from 'node:worker_threads';
import { join } from 'node:path';

export type JsonSchemaDialect = 'draft-07' | '2020-12';
export type JsonSchemaContract = { type: 'jsonSchema'; dialect?: JsonSchemaDialect; schema: Record<string, unknown> };
export type JsonSchemaResult = { passed: boolean; path: string; keyword: string };
export const MAX_SCHEMA_ASSERTIONS = 4;
export const JSON_SCHEMA_LIMITS = Object.freeze({ bytes: 32 * 1024, depth: 24, nodes: 1_500, schemas: 160, expandedSchemas: 512, refs: 32, regex: 256, dataDepth: 32, dataNodes: 20_000, dataBytes: 1024 * 1024, deadlineMs: 2_000 });

// AJV exception strings/params may contain schema literals and arbitrary response property names.
// Never propagate them verbatim.
export class JsonSchemaContractError extends Error {
  constructor(message = 'JSON Schema configuration is invalid or unsupported.') { super(message); this.name = 'JsonSchemaContractError'; }
}
const reject = (reason?: string): never => { throw new JsonSchemaContractError(reason); };
const dangerousKey = new Set(['__proto__', 'prototype', 'constructor']);
const sensitiveKey = /password|passwd|secret|token|api[-_]?key|credential|authorization|cookie|private[-_]?key|session[-_]?id/i;
const schemaObject = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value)));
const pointer = (value: string) => value.replace(/~/g, '~0').replace(/\//g, '~1');
const COMMON = new Set(['$schema', '$ref', '$comment', 'title', 'description', 'default', 'examples', 'readOnly', 'writeOnly', 'deprecated', 'type', 'enum', 'const', 'multipleOf', 'maximum', 'exclusiveMaximum', 'minimum', 'exclusiveMinimum', 'maxLength', 'minLength', 'pattern', 'format', 'maxItems', 'minItems', 'uniqueItems', 'items', 'contains', 'maxProperties', 'minProperties', 'required', 'properties', 'patternProperties', 'additionalProperties', 'propertyNames', 'allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else']);
const DRAFT7 = new Set(['definitions', 'additionalItems', 'dependencies']);
const DRAFT2020 = new Set(['$defs', 'definitions', 'prefixItems', 'minContains', 'maxContains', 'dependentRequired', 'dependentSchemas', 'unevaluatedItems', 'unevaluatedProperties']);
const FORMATS = ['date', 'time', 'date-time', 'email', 'uuid', 'uri', 'uri-reference', 'hostname', 'ipv4', 'ipv6', 'int32', 'int64', 'float', 'double'] as const;
const formatSet = new Set<string>(FORMATS);
const MAP_KEYWORDS = new Set(['properties', 'patternProperties', 'definitions', '$defs', 'dependentSchemas']);
const ARRAY_KEYWORDS = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems']);
const SCHEMA_KEYWORDS = new Set(['additionalProperties', 'additionalItems', 'propertyNames', 'contains', 'not', 'if', 'then', 'else', 'unevaluatedItems', 'unevaluatedProperties']);
const DIAGNOSTIC_KEYWORDS = new Set([...COMMON, ...DRAFT7, ...DRAFT2020, 'false schema', 'invalidJson']);

function checkJson(value: unknown, limits: { depth: number; nodes: number; bytes: number }, schema = false) {
  const pending: Array<[unknown, number]> = [[value, 1]];
  let nodes = 0;
  const seen = new WeakSet<object>();
  while (pending.length) {
    const [item, depth] = pending.pop()!;
    if (++nodes > limits.nodes || depth > limits.depth) reject(schema ? 'JSON Schema exceeds the size or nesting limit.' : 'JSON response exceeds the schema validation limits.');
    if (item === null || typeof item === 'boolean' || typeof item === 'string') continue;
    if (typeof item === 'number' && Number.isFinite(item)) continue;
    if (Array.isArray(item)) {
      if (seen.has(item) || item.length > limits.nodes) reject();
      seen.add(item);
      for (const child of item) pending.push([child, depth + 1]);
    } else if (schemaObject(item)) {
      if (seen.has(item)) reject();
      seen.add(item);
      const entries = Object.entries(item);
      if (entries.length > limits.nodes) reject();
      for (const [key, child] of entries) {
        if (schema && dangerousKey.has(key)) reject('JSON Schema contains a prohibited property name.');
        pending.push([child, depth + 1]);
      }
    } else reject(schema ? 'JSON Schema must be a plain JSON object.' : 'JSON response exceeds the schema validation limits.');
  }
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > limits.bytes) reject(schema ? 'JSON Schema exceeds the size limit.' : 'JSON response exceeds the schema validation limits.');
}
function regexValue(value: unknown) {
  if (typeof value !== 'string' || value.length > JSON_SCHEMA_LIMITS.regex) reject('JSON Schema pattern exceeds the allowed length.');
  try { new RegExp(value as string, 'u'); } catch { reject('JSON Schema pattern is invalid.'); }
}

function inspectSchema(value: unknown, dialect: JsonSchemaDialect) {
  if (!schemaObject(value)) reject('JSON Schema root must be a JSON object.');
  if (dialect !== 'draft-07' && dialect !== '2020-12') reject('JSON Schema dialect is unsupported.');
  checkJson(value, JSON_SCHEMA_LIMITS, true);
  const schema = value as Record<string, unknown>;
  const nodes = new Map<string, { children: string[]; ref?: string }>();
  const propertyNames = new Set<string>();
  let refs = 0;
  const visit = (item: unknown, path: string) => {
    if (nodes.size >= JSON_SCHEMA_LIMITS.schemas) reject('JSON Schema has too many schema nodes.');
    const node: { children: string[]; ref?: string } = { children: [] };
    nodes.set(path, node);
    if (typeof item === 'boolean') return;
    if (!schemaObject(item)) reject();
    const object = item as Record<string, unknown>;
    if ('if' in object && !('then' in object) && !('else' in object) || ('then' in object || 'else' in object) && !('if' in object)) reject('JSON Schema conditionals require if and then or else.');
    if (('minContains' in object || 'maxContains' in object) && !('contains' in object)) reject('JSON Schema contains bounds require contains.');
    if ('additionalItems' in object && !Array.isArray(object.items)) reject('Draft-07 additionalItems requires tuple items.');
    const append = (child: unknown, childPath: string) => { node.children.push(childPath); visit(child, childPath); };
    for (const [key, child] of Object.entries(object)) {
      if (!COMMON.has(key) && !(dialect === 'draft-07' ? DRAFT7 : DRAFT2020).has(key)) reject('JSON Schema contains an unsupported keyword.');
      if (key === '$schema') {
        const allowed = dialect === 'draft-07' ? ['http://json-schema.org/draft-07/schema#','http://json-schema.org/draft-07/schema','https://json-schema.org/draft-07/schema#','https://json-schema.org/draft-07/schema'] : ['https://json-schema.org/draft/2020-12/schema','https://json-schema.org/draft/2020-12/schema#'];
        if (path !== '#' || typeof child !== 'string' || !allowed.includes(child)) reject('JSON Schema declares a different or unsupported dialect.');
      }
      if (key === '$ref') {
        if (++refs > JSON_SCHEMA_LIMITS.refs || typeof child !== 'string' || child.length > 512 || !/^#\/(?:definitions|\$defs)\/(?:[^/%#~]|~[01]|\/)+$/.test(child)) reject('JSON Schema references must be bounded local definition pointers.');
        if (dialect === 'draft-07' && Object.keys(object).some(k => !['$ref', '$schema', 'title', 'description', '$comment', 'definitions'].includes(k))) reject('Draft-07 reference siblings are unsupported; use allOf.');
        node.ref = child as string;
      } else if (key === 'required' && Array.isArray(child)) {
        for (const name of child) if (typeof name === 'string') propertyNames.add(name);
      } else if (key === 'format') {
        if (typeof child !== 'string' || !formatSet.has(child)) reject('JSON Schema format is unsupported.');
      } else if (key === 'pattern') regexValue(child);
      else if (MAP_KEYWORDS.has(key)) {
        if (!schemaObject(child)) reject();
        for (const [name, nested] of Object.entries(child as Record<string, unknown>)) {
          if (key === 'properties') propertyNames.add(name);
          if (key === 'patternProperties') regexValue(name);
          append(nested, path + '/' + pointer(key) + '/' + pointer(name));
        }
      } else if (ARRAY_KEYWORDS.has(key) || key === 'items' && Array.isArray(child)) {
        if (!Array.isArray(child) || child.length > 32) reject('JSON Schema contains too many alternatives or tuple items.');
        (child as unknown[]).forEach((nested, index) => append(nested, path + '/' + pointer(key) + '/' + index));
      } else if (SCHEMA_KEYWORDS.has(key) || key === 'items') append(child, path + '/' + pointer(key));
      else if (key === 'dependencies') {
        if (!schemaObject(child)) reject();
        for (const [name, nested] of Object.entries(child as Record<string, unknown>)) if (!Array.isArray(nested)) append(nested, path + '/dependencies/' + pointer(name));
      }
    }
  };
  visit(schema, '#');
  // Bounded reference DAG: expansion limit catches repeated combinator/ref fan-out.
  const visiting = new Set<string>(); const cost = new Map<string, number>();
  function expanded(path: string): number {
    if (visiting.has(path)) reject('Recursive JSON Schema references are unsupported.');
    const known = cost.get(path); if (known !== undefined) return known;
    const node = nodes.get(path); if (!node) reject('JSON Schema contains an unresolved local reference.');
    visiting.add(path);
    let total = 1;
    for (const child of [...node!.children, ...(node!.ref ? [node!.ref] : [])]) {
      total += expanded(child);
      if (total > JSON_SCHEMA_LIMITS.expandedSchemas) reject('JSON Schema reference expansion exceeds the limit.');
    }
    visiting.delete(path); cost.set(path, total); return total;
  }
  for (const path of nodes.keys()) expanded(path);
  return { schema, propertyNames };
}

function createAjv(dialect: JsonSchemaDialect) {
  // No network loader, custom keywords, coercion or mutations.
  const opts = { strictSchema: true, strictTypes: false, strictTuples: false, strictRequired: false, allowMatchingProperties: true, allErrors: false, verbose: false, messages: false, logger: false as const, ownProperties: true, coerceTypes: false as const, useDefaults: false as const, removeAdditional: false as const, $data: false, validateFormats: true, addUsedSchema: false };
  const ajv = dialect === 'draft-07' ? new Ajv(opts) : new Ajv2020(opts);
  addFormats(ajv, [...FORMATS]);
  return ajv;
}
function schemaDefinition(schema: Record<string, unknown>) {
  const { $schema: _dialect, ...definition } = schema;
  return definition;
}
function compileContract(schema: Record<string, unknown>, dialect: JsonSchemaDialect) {
  try { return createAjv(dialect).compile(schemaDefinition(schema)); } catch { return reject(); }
}
const metaValidators = new Map<JsonSchemaDialect, ReturnType<typeof createAjv>>();
/** Validate bounded shape, dialect and meta-schema at save/import. Full compilation of user schemas is time-boxed in a worker before execution. */
export function validateJsonSchemaContract(schema: unknown, dialect: JsonSchemaDialect = 'draft-07'): void {
  const { schema: checked } = inspectSchema(schema, dialect);
  try {
    let validator = metaValidators.get(dialect);
    if (!validator) { validator = createAjv(dialect); metaValidators.set(dialect, validator); }
    if (!validator.validateSchema(schemaDefinition(checked))) reject();
  } catch { reject(); }
}
export function compileJsonSchemaContract(contract: JsonSchemaContract): JsonSchemaResult {
  const dialect = contract.dialect ?? 'draft-07';
  const { schema } = inspectSchema(contract.schema, dialect);
  compileContract(schema, dialect);
  return { passed: true, path: '/', keyword: 'valid' };
}

function safePath(error: ErrorObject | undefined, names: Set<string>) {
  const path = (error?.instancePath ?? '').split('/').slice(1);
  const missing = error?.keyword === 'required' ? error.params?.missingProperty : undefined;
  if (typeof missing === 'string' && names.has(missing)) path.push(pointer(missing));
  const segments = path.slice(0, 12).map(raw => {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    // Dynamic response keys are data and can contain secrets. Report only known declared names.
    if (/^\d{1,5}$/.test(key)) return '*';
    return names.has(key) && /^[A-Za-z_][A-Za-z0-9_.-]{0,47}$/.test(key) && !sensitiveKey.test(key) ? pointer(key) : '*';
  });
  return ('/' + segments.join('/')).slice(0, 160);
}

/** Runs only in the short-lived validation worker; response values never return. */
export function evaluateJsonSchemaContract(contract: JsonSchemaContract, data: unknown): JsonSchemaResult {
  const dialect = contract.dialect ?? 'draft-07';
  const { schema, propertyNames } = inspectSchema(contract.schema, dialect);
  const validate = compileContract(schema, dialect);
  const result = validate(data);
  if (typeof result !== 'boolean') reject('JSON Schema validator did not produce a result.');
  const error = validate.errors?.[0];
  return { passed: result as boolean, path: result ? '/' : safePath(error, propertyNames), keyword: result ? 'valid' : error?.keyword && DIAGNOSTIC_KEYWORDS.has(error.keyword) ? error.keyword : 'schema' };
}

/** Limit data and wall-clock validation time, including pathological regex/combinators. */
export async function evaluateJsonSchemaContracts(contracts: JsonSchemaContract[], data: unknown): Promise<JsonSchemaResult[]> {
  checkJson(data, { bytes: JSON_SCHEMA_LIMITS.dataBytes, depth: JSON_SCHEMA_LIMITS.dataDepth, nodes: JSON_SCHEMA_LIMITS.dataNodes });
  return runSchemaWorker(contracts, data, 'evaluate');
}
/** Full compilation in a bounded worker before any network side effect. */
export async function preflightJsonSchemaContracts(contracts: JsonSchemaContract[]): Promise<void> {
  if (contracts.length && (await runSchemaWorker(contracts, undefined, 'compile')).some(result => !result.passed)) reject('JSON Schema validator could not compile the contract.');
}
function runSchemaWorker(contracts: JsonSchemaContract[], data: unknown, operation: 'compile' | 'evaluate'): Promise<JsonSchemaResult[]> {
  if (!contracts.length || contracts.length > MAX_SCHEMA_ASSERTIONS) reject('Too many JSON Schema assertions.');
  const typescript = __filename.endsWith('.ts');
  return new Promise((resolve, rejectPromise) => {
    let completed = false;
    const worker = new Worker(join(__dirname, `json-schema-contract-worker.${typescript ? 'ts' : 'js'}`), {
      workerData: { contracts, data, operation },
      env: {}, execArgv: typescript ? ['--require', require.resolve('tsx/cjs')] : [],
      resourceLimits: { maxOldGenerationSizeMb: 64, stackSizeMb: 4 }
    });
    const finish = (result?: JsonSchemaResult[]) => {
      if (completed) return;
      completed = true; clearTimeout(timer);
      void worker.terminate().catch(() => undefined);
      if (result) resolve(result); else rejectPromise(new JsonSchemaContractError('JSON Schema validator failed or exceeded its time limit.'));
    };
    const timer = setTimeout(() => finish(), JSON_SCHEMA_LIMITS.deadlineMs);
    worker.once('message', (message: unknown) => {
      if (Array.isArray(message) && message.length === contracts.length && message.every(x => schemaObject(x) && typeof x.passed === 'boolean' && typeof x.path === 'string' && typeof x.keyword === 'string')) finish(message as JsonSchemaResult[]);
      else finish();
    });
    worker.once('error', () => finish());
    worker.once('exit', () => finish());
  });
}
