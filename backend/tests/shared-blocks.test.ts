import test from 'node:test';
import assert from 'node:assert/strict';
import { countSharedBlockUsages, expandSharedBlockReferences } from '../src/services/shared-blocks';

test('Shared Block usage counts unique Checks and separately counts repeated insertions', () => {
  const result = countSharedBlockUsages([
    { id: 'check-a', name: 'A', updatedAt: new Date(0), steps: [
      { action: 'sharedBlockRef', sharedBlockId: 'block-1' },
      { action: 'click' },
      { action: 'sharedBlockRef', sharedBlockId: 'block-1' }
    ] },
    { id: 'check-b', name: 'B', updatedAt: new Date(0), steps: [{ action: 'sharedBlockRef', sharedBlockId: 'block-1' }] },
    { id: 'check-c', name: 'C', updatedAt: new Date(0), steps: [{ action: 'sharedBlockRef', sharedBlockId: 'other' }] }
  ], 'block-1');
  assert.equal(result.usageCount, 2);
  assert.equal(result.insertionCount, 3);
  assert.deepEqual(result.checks.map(({ id, insertions }) => [id, insertions]), [['check-a', 2], ['check-b', 1]]);
});

test('run snapshots expand block references and retain the block version grouping', () => {
  const expanded = expandSharedBlockReferences([
    { action: 'goto', value: 'https://example.test' },
    { action: 'sharedBlockRef', sharedBlockId: 'block-1' },
    { action: 'assertTitle', expected: 'Done' }
  ], [{ id: 'block-1', name: 'Sign in', version: 3, steps: [{ action: 'fill', selector: '#email' }, { action: 'click', selector: 'button' }] }]);
  assert.deepEqual(expanded.steps.map((step) => (step as { action: string }).action), ['goto', 'fill', 'click', 'assertTitle']);
  assert.deepEqual(expanded.groups, [{ blockId: 'block-1', name: 'Sign in', version: 3, startIndex: 1, stepCount: 2, instanceIndex: 1 }]);
});

test('the same Shared Block can be inserted repeatedly in one Check and expands at each position', () => {
  const expanded = expandSharedBlockReferences([
    { action: 'goto', value: 'https://example.test/start' },
    { action: 'sharedBlockRef', sharedBlockId: 'block-1', stepInstanceId: 'instance-a' },
    { action: 'assertTitle', expected: 'Middle' },
    { action: 'sharedBlockRef', sharedBlockId: 'block-1', stepInstanceId: 'instance-b' }
  ], [{
    id: 'block-1', name: 'Sign in', version: 3,
    steps: [{ action: 'fill', selector: '#email' }, { action: 'click', selector: 'button' }]
  }]);

  assert.deepEqual(expanded.steps.map((step) => (step as { action: string }).action), [
    'goto', 'fill', 'click', 'assertTitle', 'fill', 'click'
  ]);
  assert.deepEqual(expanded.groups, [
    { blockId: 'block-1', name: 'Sign in', version: 3, startIndex: 1, stepCount: 2, instanceId: 'instance-a', instanceIndex: 1 },
    { blockId: 'block-1', name: 'Sign in', version: 3, startIndex: 4, stepCount: 2, instanceId: 'instance-b', instanceIndex: 2 }
  ]);
});

test('snapshot expansion rejects missing and nested block references', () => {
  assert.throws(() => expandSharedBlockReferences([{ action: 'sharedBlockRef', sharedBlockId: 'missing' }], []), /missing or belongs to another project/);
  assert.throws(() => expandSharedBlockReferences([{ action: 'sharedBlockRef', sharedBlockId: 'block-1' }], [{ id: 'block-1', name: 'nested', version: 1, steps: [{ action: 'sharedBlockRef', sharedBlockId: 'block-2' }] }]), /Nested Shared Block/);
});
