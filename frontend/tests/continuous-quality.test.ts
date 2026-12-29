import assert from 'node:assert/strict';
import test from 'node:test';
import {failureStates,failureCategories,failureSources,finiteCount,safeIssueUrl} from '../src/utils/continuous-quality';
import {GENERIC_OPERATION_KINDS} from '../src/utils/ai-workspace';

test('external issue link is HTTPS only and never permits embedded credentials or script URLs',()=>{
 assert.equal(safeIssueUrl('https://example.atlassian.net/browse/TEST-1'),'https://example.atlassian.net/browse/TEST-1');
 for(const value of ['javascript:alert(1)','data:text/html,test','http://example.test/issue','https://user:password@example.test/issue','//example.test/issue','not a URL'])assert.equal(safeIssueUrl(value),undefined);
});
test('continuous UI state, category and source enums preserve unknown explicitly',()=>{
 assert.deepEqual(failureStates,['OPEN','ACKNOWLEDGED','RESOLVED']);
 assert(failureCategories.includes('UNKNOWN'));assert(failureSources.includes('UNKNOWN'));
 assert.equal(finiteCount(-1),0);assert.equal(finiteCount(Infinity),0);assert.equal(finiteCount(undefined),0);assert.equal(finiteCount(3),3);
});
test('AI frontend recognizes four native typed continuous operations without removing prior execution types',()=>{
 for(const operation of ['ANALYZE_FAILURE','FAILURE_TRENDS','DRAFT_ISSUE','CREATE_MONITOR','RUN_CHECK','RUN_SUITE','CREATE_SCHEDULE'])assert(GENERIC_OPERATION_KINDS.includes(operation as typeof GENERIC_OPERATION_KINDS[number]));
});
