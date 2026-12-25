import test from 'node:test';
import assert from 'node:assert/strict';
import { groupFindingRows, parseLocalSpecification, safeEvidence, validSecurityPath, type SecurityFinding } from '../src/utils/security-catalog';

test('local OpenAPI JSON parses without resolving references or external URLs', () => {
  const spec = { openapi: '3.0.0', paths: { '/items': { get: { responses: { '200': { $ref: 'https://example.invalid/never-fetch.json' } } } } } };
  assert.deepEqual(parseLocalSpecification(JSON.stringify(spec)), { openapi: '3.0.0', paths: { '/items': { get: {} } } });
  assert.throws(() => parseLocalSpecification('[]'));
  assert.throws(() => parseLocalSpecification('{"paths":{}}'));
  assert.throws(() => parseLocalSpecification(JSON.stringify({ swagger: '2.0', paths: Object.fromEntries(Array.from({ length: 101 }, (_, index) => [`/item${index}`, { get: {} }])) })));
  assert.equal(validSecurityPath('/items/{id}'), true);
  assert.equal(validSecurityPath('/items?x=1'), false);
  assert.throws(() => parseLocalSpecification(JSON.stringify({ swagger: '2.0', paths: {}, data: 'x'.repeat(512 * 1024) })));
});
test('safe evidence permits only compact code and documented numerical fields', () => {
  assert.deepEqual(safeEvidence({ code: 'HEADER_ABSENT', count: 2, total: 3 }), { code: 'HEADER_ABSENT', values: [['count', 2], ['total', 3]] });
  const unexpected = { code: 'Bearer value', count: Infinity, details: 'sensitive placeholder' };
  assert.deepEqual(safeEvidence(unexpected), { code: '', values: [] });
});

test('findings group by endpoint and category without losing identities or rows', () => {
  const fixture = (id: string, endpointId: string, category: SecurityFinding['category']) => ({ id, endpoint: {id:endpointId}, category }) as SecurityFinding;
  const rows = groupFindingRows([fixture('a','1','headers'),fixture('b','2','headers'),fixture('c','1','headers'),fixture('d','1','cors')]);
  assert.deepEqual(rows.map(row => [row.id,row.groupSpan,row.groupCount]), [['a',2,2],['c',0,2],['b',1,1],['d',1,1]]);
  assert.deepEqual(groupFindingRows([]), []);
});
