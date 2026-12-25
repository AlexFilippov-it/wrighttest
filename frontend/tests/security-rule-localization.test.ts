import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { safeEvidence } from '../src/utils/security-catalog';

test('all server rule titles, descriptions and remediation have deterministic RU/EN keys', () => {
  const source = readFileSync(new URL('../../backend/src/services/security-rules.ts', import.meta.url), 'utf8');
  const ids = [...source.matchAll(/\{id:'([^']+)',category:/g)].map(match => match[1]);
  assert.equal(ids.length, 20);
  for (const locale of ['en', 'ru-RU']) {
    const messages = JSON.parse(readFileSync(new URL(`../../shared/locales/${locale}.json`, import.meta.url), 'utf8'));
    for (const id of ids) for (const field of ['title', 'description', 'remediation']) assert.ok(messages[`security.rules.${id}.${field}`], `${locale}: ${id}.${field}`);
  }
});
test('safe TLS metadata allows only UTC dates and known protocol enums', () => {
  assert.deepEqual(safeEvidence({ code: 'TLS_CERT_VALID_AT_OBSERVATION', validFrom: '2026-01-01T00:00:00.000Z', validTo: '2027-01-01T00:00:00.000Z', protocol: 'TLSv1.3' }), { code: 'TLS_CERT_VALID_AT_OBSERVATION', values: [['validFrom', '2026-01-01T00:00:00.000Z'], ['validTo', '2027-01-01T00:00:00.000Z'], ['protocol', 'TLSv1.3']] });
  assert.deepEqual(safeEvidence({ code: 'TLS_PROTOCOL_MODERN', validFrom: 'unexpected', protocol: 'unexpected' }), { code: 'TLS_PROTOCOL_MODERN', values: [] });
});
