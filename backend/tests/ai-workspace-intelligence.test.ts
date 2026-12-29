import {test} from 'node:test';
import assert from 'node:assert/strict';
import {intelligenceIntent} from '../src/services/ai-workspace-intelligence-policy';
import {monitorIntentFields,monitorTarget,validateMonitorAuthoring,hasExactReference,intelligenceOperation,explicitCheckReference} from '../src/services/ai-workspace-intelligence-policy';
const choices=[{id:'check-exact',name:'Product Check',kind:'check' as const},{id:'check-other',name:'Other Check',kind:'check' as const},{id:'suite-1',name:'Read-only Suite',kind:'suite' as const}];
const dest=[{id:'tg-safe',name:'QA alerts'},{id:'hook-other',name:'Other alerts'}];
const prompt='Create monitor Product Check every 15 minutes UTC, after 2 consecutive failures, recover after 1 successful run, in-app only.';
test('AI intelligence distinct intents do not authorize actions or history noise',()=>{
 assert.equal(intelligenceIntent('Explain the last FAIL'), 'ANALYZE_FAILURE');assert.equal(intelligenceIntent('Разбери последнее падение'),'ANALYZE_FAILURE');assert.equal(intelligenceIntent('Show repeated failures this week'),'FAILURE_TRENDS');assert.equal(intelligenceIntent('Покажи повторяющиеся падения за неделю'),'FAILURE_TRENDS');assert.equal(intelligenceIntent('Draft an issue for this failure'),'DRAFT_ISSUE');assert.equal(intelligenceIntent(prompt),'CREATE_MONITOR');assert.equal(intelligenceIntent('Настрой мониторинг текущей проверки каждые 15 минут UTC после 2 падений после 1 успешного запуска только в приложении'),'CREATE_MONITOR');assert.equal(intelligenceIntent('Show history'),null);assert.equal(intelligenceIntent('How does a monitor work?'),null);assert.equal(intelligenceIntent('Last comparable pass?',true),'ANALYZE_FAILURE');
});
test('monitor target and exact cadence, threshold and destination are independently grounded',()=>{
 const t=monitorTarget(prompt,choices);assert.equal(t?.id,'check-exact');assert(t);const f=monitorIntentFields(prompt,dest);assert.deepEqual(f,{intervalMinutes:15,timezone:'UTC',failureThreshold:2,recoveryThreshold:1,destinationIds:[]});
 const op=intelligenceOperation.parse({kind:'CREATE_MONITOR',name:'Product Check monitor',targetKind:'check',targetId:'check-exact',...f});assert(op.kind==='CREATE_MONITOR');assert.deepEqual(validateMonitorAuthoring(op,t,f,prompt),op);
 for(const patch of [{targetId:'check-other'},{intervalMinutes:5},{failureThreshold:4},{timezone:'America/New_York'},{destinationIds:['tg-safe']}])assert.throws(()=>validateMonitorAuthoring({...op,...patch},t,f,prompt));
 assert.equal(monitorTarget('Create monitor for Product Check and Other Check',choices),null);assert.equal(monitorTarget('Create monitor for missing target',choices,'check-exact'),null);assert.equal(monitorTarget('Create monitor this check',choices,'check-exact')?.id,'check-exact');
 assert.equal(monitorIntentFields(prompt.replace('in-app only','send to QA alerts'),dest).destinationIds?.[0],'tg-safe');assert.equal(monitorIntentFields(prompt.replace('in-app only','send to unknown'),dest).destinationIds,null);assert.equal(monitorIntentFields(prompt.replace('15 minutes','15 minutes every 20 minutes'),dest).intervalMinutes,null);assert(!hasExactReference('Product Check2','Product Check'));
});
test('typed intelligence rejects unsafe actions, mutable issue data and invented facts',()=>{
 assert.throws(()=>intelligenceOperation.parse({kind:'DRAFT_ISSUE',runId:'run-1',submit:true}));assert.throws(()=>intelligenceOperation.parse({kind:'ANALYZE_FAILURE',runId:'run-1',hypothesis:'APPLICATION_DEFECT',nextAction:'REVIEW_APPLICATION',expected:'changed'}));assert.throws(()=>intelligenceOperation.parse({kind:'FAILURE_TRENDS',days:30,nextAction:'REVIEW_HISTORY'}));assert.throws(()=>intelligenceOperation.parse({kind:'CREATE_MONITOR',name:'monitor',targetKind:'check',targetId:'x',intervalMinutes:5,timezone:'UTC',failureThreshold:1,recoveryThreshold:1,destinationIds:[],enabled:true}));
});

test('explicit unavailable Check name or ID remains a reference, never broadens to latest project failure',()=>{
 assert.deepEqual(explicitCheckReference('Explain the last FAIL for Check "Unknown product"'),{requested:true,name:'Unknown product'});
 assert.deepEqual(explicitCheckReference('Explain the last FAIL for Check ID cmy1234567890123456789'),{requested:true,id:'cmy1234567890123456789'});
 assert.deepEqual(explicitCheckReference('Explain the last FAIL for Check missing product'),{requested:true});
 assert.deepEqual(explicitCheckReference('Покажи последнее падение по проверке «Незнакомая»'),{requested:true,name:'Незнакомая'});
 assert.deepEqual(explicitCheckReference('Explain the last FAIL of this selected Check.'),{requested:false});
 assert.deepEqual(explicitCheckReference('Show the last FAIL in this environment'),{requested:false});
 assert.deepEqual(explicitCheckReference('Show Check "A" and Check "B" failures'),{requested:true,ambiguous:true});
});
