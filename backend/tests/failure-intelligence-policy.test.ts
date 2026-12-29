import {test} from 'node:test';
import assert from 'node:assert/strict';
import {actualRunVerdict,classifyFailure,fingerprintFailure,potentialFlake} from '../src/services/failure-intelligence-policy';
const canary='SENSITIVE_WT09_CANARY_a1c2';
const classify=(status:number,index=1)=>classifyFailure([{index,action:'httpRequest',status:'failed',error:canary,http:{status,url:'https://fixture.test/'+canary,assertions:[{type:'statusEquals',passed:false,message:canary}],captures:[{variableName:canary}]} }],'FAIL');
test('safe deterministic failure fingerprints distinguish scope, revision, step and actual typed assertion',()=>{
 const c=classify(500);assert.equal(c.code,'HTTP_ASSERTION');assert.equal(c.facts.httpStatus,500);assert.equal(c.category,'APPLICATION');assert.equal(c.confidence,'HYPOTHESIS');assert(!JSON.stringify(c).includes(canary));
 const input={projectId:'p1',environmentId:'e1',checkId:'check1',comparisonKey:'rev1',runId:'run1',classification:c};const f=fingerprintFailure(input);
 assert.equal(f,fingerprintFailure({...input,runId:'run2'}));for(const patch of [{projectId:'p2'},{environmentId:'e2'},{comparisonKey:'rev2'},{classification:classify(500,2)},{classification:classify(404)}])assert.notEqual(f,fingerprintFailure({...input,...patch}));
 const unknown=classifyFailure([{index:1,action:'click',status:'failed',error:canary}],'ERROR');assert.equal(unknown.known,false);assert.notEqual(fingerprintFailure({...input,classification:unknown}),fingerprintFailure({...input,runId:'run2',classification:unknown}));assert(!JSON.stringify(unknown).includes(canary));
});
test('actual a11y rule identifiers and visual baseline identity only; no raw DOM or dynamic image values',()=>{
 const a=classifyFailure([{index:2,action:'accessibilityAudit',status:'failed',accessibility:{verdict:'FAIL',code:'A11Y_VIOLATION',violations:[{id:'label',impact:'critical',count:1,paths:[canary],description:canary},{id:canary,impact:'critical',count:1}]}}],'FAIL');assert.equal(a.code,'A11Y_VIOLATION');assert.deepEqual(a.facts.rules,[{id:'label',impact:'critical',count:1}]);assert(!JSON.stringify(a).includes(canary));
 const v=classifyFailure([{index:2,action:'compareScreenshot',status:'failed',visual:{status:'FAIL',baselineVersionId:'b1',diffPixels:12,totalPixels:1000,profile:{selector:canary},image:canary}}],'FAIL');assert.equal(v.code,'VISUAL_MISMATCH');assert.equal(v.signature.baselineVersionId,'b1');assert.equal(v.signature.diffPixels,undefined);assert(!JSON.stringify(v).includes(canary));
});
test('Potentially flaky requires >=4 comparable functional attempts, both outcomes and two transitions',()=>{
 const a=(outcomes:Array<'PASS'|'FAIL'>)=>outcomes.map((outcome,i)=>({runId:'r'+i,outcome,finishedAt:new Date(1000+i)})).reverse();
 const mixed=potentialFlake(a(['PASS','FAIL','PASS','FAIL']),3);assert.equal(mixed.potentiallyFlaky,true);assert.equal(mixed.switches,3);assert.equal(mixed.excludedCount,3);assert.equal(mixed.passCount,2);
 assert.equal(potentialFlake(a(['FAIL','FAIL','FAIL','FAIL'])).potentiallyFlaky,false);assert.equal(potentialFlake(a(['PASS','FAIL','PASS'])).potentiallyFlaky,false);assert.equal(potentialFlake(a(['PASS','PASS','FAIL','FAIL'])).potentiallyFlaky,false);
 assert.equal(actualRunVerdict({status:'FAILED',failureKind:'ASSERTION'}),'FAIL');assert.equal(actualRunVerdict({status:'FAILED',failureKind:'INFRASTRUCTURE'}),'ERROR');assert.equal(actualRunVerdict({status:'FAILED',failureKind:'ASSERTION',suiteRun:{status:'CANCELLED'}}),'CANCELLED');assert.equal(actualRunVerdict({status:'RUNNING'}),null);
});
