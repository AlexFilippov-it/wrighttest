import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Test } from '@prisma/client';
import { applyLocatorPatch,buildModelDiagnosticContext,checkRevision,diagnosticsDigest,failedStepFacts,repairEligible,repairVersion,validateDiagnosticHypothesis,type DiagnosticRun } from '../src/services/ai-workspace-diagnostics';
import { encryptRunVariablesSnapshot } from '../src/services/project-variable-crypto';
import { RunResultSecretRedactor } from '../src/utils/run-result-secret-redaction';
import { parseLocatorRepairObservation,simpleRepairSelector } from '../src/services/ai-workspace-locator-observation';

const created=new Date('2026-01-01T00:00:00Z'),passed=new Date('2026-01-02T00:00:00Z'),failed=new Date('2026-01-03T00:00:00Z');
const steps=[{action:'click',selector:'#calendar-open',elementTag:'button',elementText:'Open calendar',selectorCandidates:[]},{action:'assertText',selector:'#status',expected:'READY'}];
const check:Test={id:'check',projectId:'project',environmentId:'environment',name:'Calendar',url:'http://127.0.0.1:12345/calendar',device:null,steps,testData:[],useProjectAuthentication:false,createdAt:created,updatedAt:created};
const observation={version:1,scopeRevision:4,oldCount:0,candidates:[{id:'candidate-1',selector:'#show-calendar',kind:'id',evidence:'SAME_TAG_AND_EXACT_RECORDED_LABEL_UNIQUE'}]};
const snapshot=encryptRunVariablesSnapshot({projectVariables:{},environmentVariables:{},testDataVariables:{},secretNames:[]});
const successful:DiagnosticRun={id:'passed',testId:'check',runMode:'NORMAL',environmentId:'environment',status:'PASSED',startedAt:passed,error:null,stepsSnapshot:{steps,groups:[]},stepResults:[{index:0,action:'click',status:'passed'},{index:1,action:'assertText',status:'passed'}],dataCaseIndex:null,dataCaseName:null,variablesSnapshot:snapshot};
const failure:DiagnosticRun={...successful,id:'failed',status:'FAILED',startedAt:failed,error:'private error',stepResults:[{index:0,action:'click',status:'failed',error:'click failed: selector not found. token=super-secret-value',locatorRepairObservation:observation}]};

test('safe locator diagnosis exposes aliases to model, no raw strings, ids, secrets or artifacts',()=>{
 const facts=failedStepFacts(failure)!;
 assert.equal(facts.errorCode,'SELECTOR_MISSING');assert.equal(repairEligible(check,failure,successful,4,facts),true);
 const context=buildModelDiagnosticContext(facts,true,false,0,true),json=JSON.stringify(context);
 assert.match(json,/candidate-1/);for(const data of ['super-secret-value','private error','calendar-open','show-calendar','127.0.0.1','READY','Open calendar'])assert.ok(!json.includes(data),data);
});
test('application mismatch never becomes locator repair even with candidate metadata',()=>{
 const run={...failure,stepResults:[{index:1,action:'assertText',status:'failed',error:'Expected string: READY\nReceived string: WRONG',locatorRepairObservation:observation}]};
 const facts=failedStepFacts(run)!;assert.equal(facts.errorCode,'ASSERTION_MISMATCH');assert.equal(facts.candidates.length,0);assert.equal(repairEligible(check,run,successful,4,facts),false);
});
test('no repair on foreign/unbound scope, stale definition, changed data or no previous successful exact run',()=>{
 assert.equal(repairEligible(check,failure,successful,5),false);
 assert.equal(repairEligible({...check,environmentId:null},failure,successful,4),false);
 assert.equal(repairEligible({...check,steps:[...steps,{action:'assertText',selector:'#other',expected:'YES'}]},failure,successful,4),false);
 assert.equal(repairEligible({...check,updatedAt:failed},failure,successful,4),false);
 assert.equal(repairEligible(check,{...failure,dataCaseIndex:1},successful,4),false);
 assert.equal(repairEligible(check,{...failure,variablesSnapshot:encryptRunVariablesSnapshot({projectVariables:{X:'new'},secretNames:[]})},successful,4),false);
 assert.equal(repairEligible(check,failure,null,4),false);
});
test('exact patch and inverse retain all step definitions, expected values, actions and options',()=>{
 const patch=applyLocatorPatch(steps,0,'#calendar-open','#show-calendar');assert.deepEqual(patch,[{...steps[0],selector:'#show-calendar'},steps[1]]);
 assert.deepEqual(applyLocatorPatch(patch,0,'#show-calendar','#calendar-open'),steps);
 for(const invalid of ['page.locator("#x").nth(0)','*','button','#password-token','#x123456'])assert.equal(simpleRepairSelector(invalid),false);
 assert.throws(()=>applyLocatorPatch(steps,0,'#wrong','#show-calendar'));
 assert.throws(()=>applyLocatorPatch(steps,0,'#calendar-open','page.getByText("READY")'));
 assert.notEqual(checkRevision(check),checkRevision({...check,steps:patch}));
});
test('repair plan version ignores Prisma lifecycle metadata but binds exact patch and scope',()=>{
 const base={id:'repair',checkId:'check',projectId:'project',environmentId:'environment',actorId:'user',sourceRunId:'failed',stepIndex:0,before:'#calendar-open',after:'#show-calendar',beforeVersion:checkRevision(check),appliedVersion:null,status:'PROPOSED',scopeRevision:4,expiresAt:failed};
 const row={...base,createdAt:created,appliedAt:null,rolledBackAt:null,planVersion:repairVersion(base)};
 assert.equal(repairVersion(row),repairVersion(base));assert.notEqual(repairVersion({...row,stepIndex:1}),repairVersion(base));
 assert.notEqual(repairVersion({...row,status:'APPLIED'}),repairVersion(base));assert.equal(diagnosticsDigest({a:1,b:2}),diagnosticsDigest({b:2,a:1}));
});
test('candidate validation rejects arbitrary and sensitive selectors, extra untrusted properties',()=>{
 assert.ok(parseLocatorRepairObservation(observation));
 assert.equal(parseLocatorRepairObservation({...observation,candidates:[{...observation.candidates[0],selector:'#secret-token'}]}),null);
 assert.equal(parseLocatorRepairObservation({...observation,rawPage:'private'}),null);
});

test('AI cannot misclassify actual mismatch as locator change or propose an invented candidate',()=>{
 const run={...failure,stepResults:[{index:1,action:'assertText',status:'failed',error:'Expected string: READY\nReceived string: WRONG',locatorRepairObservation:observation}]};
 const context=buildModelDiagnosticContext(failedStepFacts(run),true,false,0,false);
 const hypothesis={category:'LOCATOR_CHANGE' as const,confidence:'HIGH' as const,explanation:'Change locator',proposedCandidateId:'candidate-1'};
 const safe=validateDiagnosticHypothesis(hypothesis,context,'en');assert.equal(safe.category,'INSUFFICIENT_DATA');assert.equal(safe.proposedCandidateId,null);
 const actual=validateDiagnosticHypothesis({...hypothesis,category:'APPLICATION_DEFECT',explanation:'Observed assertion mismatch; defect is plausible.',proposedCandidateId:null},context,'en');assert.equal(actual.category,'APPLICATION_DEFECT');assert.equal(actual.proposedCandidateId,null);
});

test('credentials observed after a failed step remove its optional locator observation entirely',()=>{
 const redactor=new RunResultSecretRedactor();const result={index:0,action:'click',target:'#calendar-open',status:'failed',locatorRepairObservation:observation};
 assert.ok(redactor.stepResults([result])[0].locatorRepairObservation);
 redactor.observe('late-credential');assert.equal(redactor.stepResults([result])[0].locatorRepairObservation,undefined);
});
