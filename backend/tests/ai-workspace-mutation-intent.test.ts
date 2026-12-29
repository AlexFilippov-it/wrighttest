import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exactBrowserMutationMention,exactSyntheticMutationMention} from '../src/services/ai-workspace-mutation-intent';
const url='https://fixture.invalid/orders';
test('model-supplied browser mutation metadata requires exact positive human method and full URL',()=>{
 assert(exactBrowserMutationMention('Approve exactly one POST '+url,'POST',url));assert(exactBrowserMutationMention('Разрешён только POST '+url,'POST',url));
 for(const prompt of ['Run read-only Check', 'Do not allow POST '+url, 'Never POST '+url,'Example: POST '+url,'Approve POST https://fixture.invalid/other', 'Approve GET '+url,'Read metadata, POST elsewhere and open '+url,'Run POST /orders'])assert.equal(exactBrowserMutationMention(prompt,'POST',url),false,prompt);
 assert.equal(exactBrowserMutationMention('Approve exactly one POST '+url,'POST',url+'?danger=1'),false);
});
test('existing synthetic suite may authorize exact saved path and method, never a denied or unrelated path',()=>{
 assert(exactSyntheticMutationMention('Run the authorized isolated synthetic staging suite. I explicitly approve exactly one POST /orders. Do not retry or repeat writes.','POST',url));
 assert(!exactSyntheticMutationMention('Run synthetic suite. Do not POST /orders.','POST',url));assert(!exactSyntheticMutationMention('Approve POST /orders/other','POST',url));assert(!exactSyntheticMutationMention('Approve GET /orders','POST',url));
});
