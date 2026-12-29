import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Test} from '@prisma/client';
import {projectDialogueContext} from '../src/services/ai-workspace-project-context';
const destination={id:'provider-one',revision:4,baseUrl:'https://fixture.invalid/v1'};
const row={providerId:destination.id,providerRevision:destination.revision,destination:destination.baseUrl,prompt:'Ordinary prior question',answer:'Ordinary prior answer'};
test('current project-only Check context omits stored literal secret and input/assertion values while preserving safe step indices',()=>{
 const marker='SYNTHETIC-CANARY-ALPHA';const current={id:'check-safe',name:'Draft',url:'https://fixture.invalid/product?q=PRIVATE-QUERY-CANARY',steps:[{action:'fill',selector:'#customer-reference',value:marker,secret:true},{action:'fill',selector:'#search',value:'PRIVATE-STORED-INPUT'},{action:'assertText',selector:'#status',expected:'PRIVATE-EXPECTED-TEXT'}]} as unknown as Test;
 const result=projectDialogueContext([], 'Add ordinary label',current,destination),serialized=JSON.stringify(result);
 for(const value of [marker,'PRIVATE-STORED-INPUT','PRIVATE-EXPECTED-TEXT','PRIVATE-QUERY-CANARY','#customer-reference'])assert(!serialized.includes(value),value);
 assert.deepEqual(result.currentCheck?.steps.map(s=>({index:s.index,action:s.action})),[{index:0,action:'fill'},{index:1,action:'fill'},{index:2,action:'assertText'}]);assert.equal(result.currentCheck?.steps[0].redacted,true);assert.equal(result.currentCheck?.steps[1].selector,'#search');assert.equal(result.currentCheck?.steps[2].expectedRedacted,true);
});
test('project dialogue sends history only to same exact provider id, revision and destination',()=>{
 const history=[row,{...row,providerId:'provider-two',prompt:'SYNTHETIC-OTHER-PROVIDER'},{...row,providerRevision:3,prompt:'SYNTHETIC-OLD-REVISION'},{...row,destination:'https://other.invalid/v1',prompt:'SYNTHETIC-OTHER-DESTINATION'}];
 const result=projectDialogueContext(history,'New request',undefined,destination);assert.deepEqual(result.history,[{question:row.prompt,answer:row.answer}]);assert(!/SYNTHETIC-(OTHER|OLD)/.test(JSON.stringify(result)));assert.deepEqual(projectDialogueContext(history,'New request').history,[]);
});
