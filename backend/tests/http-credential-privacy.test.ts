import assert from 'node:assert/strict';
import test from 'node:test';
import { observeHttpCredentialFields } from '../src/services/http-request';
import { RunResultSecretRedactor } from '../src/utils/run-result-secret-redaction';

test('known credentials in HTTP query and structured body are omitted from later persisted diagnostics', () => {
  const redactor = new RunResultSecretRedactor();
  const observe = (value: unknown) => redactor.observe(value);
  const marker = 'synthetic-query-local';
  observeHttpCredentialFields(new URLSearchParams({ q: 'sample catalog', AUTH_CODE: marker }), 'json',
    JSON.stringify({ username: 'ordinary-user', rows: [{ password: 'synthetic-json-local' }, { item: 'ordinary-item' }] }), observe);
  observeHttpCredentialFields(new URLSearchParams(), 'form-urlencoded',
    new URLSearchParams({ session_id: 'synthetic-form-local', kind: 'ordinary-kind' }).toString(), observe);
  for (const value of [marker, 'synthetic-json-local', 'synthetic-form-local']) {
    assert.ok(!redactor.text(`Diagnostic ${value}`).includes(value));
  }
  for (const value of ['sample catalog', 'ordinary-user', 'ordinary-item', 'ordinary-kind']) {
    assert.equal(redactor.text(value), value);
  }
});
