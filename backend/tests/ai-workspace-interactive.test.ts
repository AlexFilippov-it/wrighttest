import {test} from 'node:test';
import assert from 'node:assert/strict';
import {workspaceConsent, hasWorkspaceConsent} from '../src/services/ai-workspace-consent';
import {localInteractiveIntent,applyInteractiveEdits,validateAuthoredDraftSteps,hasBusinessAssertion,draftUrl} from '../src/services/ai-workspace-interactive-policy';
import {bootstrapPreviewSchema,bootstrapPlanVersion,sameBootstrapIntent} from '../src/services/ai-workspace-bootstrap-policy';
test('consent is bound to provider revision, destination and scope revision',()=>{
 const provider={id:'a',revision:1,baseUrl:'https://example.test/v1'},contextConsent=workspaceConsent(provider,2);
 assert.equal(hasWorkspaceConsent({contextConsent},provider,2),true);assert.equal(hasWorkspaceConsent({contextConsent},provider,3),false);assert.equal(hasWorkspaceConsent({contextConsent},{...provider,revision:2},2),false);assert.equal(hasWorkspaceConsent({contextConsent},{...provider,baseUrl:'https://other.test/v1'},2),false);assert.equal(hasWorkspaceConsent({contextConsent:null},provider,2),false);
});
test('project-only preview and environment base URL are immutable',()=>{
 const input=bootstrapPreviewSchema.parse({kind:'PROJECT_ONLY',projectName:'LogicRadar',clientRequestId:'req'});const plan={id:'id',actorId:'u',requestKey:'req',kind:'PROJECT_ONLY',projectId:null,projectName:'LogicRadar',environmentName:'',expiresAt:new Date()};assert(sameBootstrapIntent(plan,input));
 assert.notEqual(bootstrapPlanVersion({...plan,baseUrl:'https://fixture.test'}),bootstrapPlanVersion({...plan,baseUrl:'https://other.test'}));assert(!bootstrapPreviewSchema.safeParse({kind:'ENVIRONMENT',projectId:'p',environmentName:'local',baseUrl:'https://user:pass@example.com',clientRequestId:'req'}).success);
});
test('empty draft and explicit incremental edits preserve the existing check',()=>{
 const initial=localInteractiveIntent('Создай черновик Browser Check Demo');assert.equal(initial?.kind,'CREATE_DRAFT');assert.deepEqual(initial?.kind==='CREATE_DRAFT'?initial.steps:null,[]);
 let steps:any[]=[];for(const prompt of ['Добавь шаг открыть http://127.0.0.1:1234/workspace/sample','Нажми кнопку «Show report»','Вставь перед шагом 2: Проверь видимый текст «Dashboard»']){const op=localInteractiveIntent(prompt,'same-check');assert(op?.kind==='EDIT_DRAFT');steps=applyInteractiveEdits(steps,op,[prompt]);}
 assert.equal(steps.length,3);assert.deepEqual(steps.map(x=>x.action),['goto','assertVisible','click']);assert.equal(steps[2].selector,'role=button[name="Show report"]');assert(hasBusinessAssertion(steps));
 const op=localInteractiveIntent('Перемести шаг 3 на позицию 2','same-check');assert(op?.kind==='EDIT_DRAFT');const moved=applyInteractiveEdits(steps,op,['Перемести шаг 3 на позицию 2']);assert.deepEqual(moved.map(x=>x.action),['goto','click','assertVisible']);assert.deepEqual(steps.map(x=>x.action),['goto','assertVisible','click']);assert.equal(localInteractiveIntent('Запусти его','same-check')?.kind,'RUN_CHECK');
});
test('draft authoring rejects guessed locators, URLs with credentials and executable SQL',()=>{
 assert.throws(()=>validateAuthoredDraftSteps([{action:'click',selector:'#invented'}],['нажми кнопку']));assert.throws(()=>draftUrl('https://user:pass@example.test'));assert.throws(()=>validateAuthoredDraftSteps([{action:'executeSql',sql:'SELECT 1',databaseConnectionId:'x'}],['SELECT 1']));assert(!hasBusinessAssertion([{action:'goto',value:'https://example.test'}]));
});
test('locator and assertion patches preserve surrounding steps; remove requires explicit consent text',()=>{
 const original:any[]=[{action:'goto',value:'https://example.test/'},{action:'click',selector:'#old',selectorCandidates:['#old-alt'],options:{timeout:2000}},{action:'assertText',selector:'#actual',expected:'old'}];
 const op={kind:'EDIT_DRAFT' as const,checkId:'check',edits:[{kind:'PATCH' as const,index:1,patch:{selector:'#new'}},{kind:'PATCH' as const,index:2,patch:{expected:'new'}}]};
 const changed=applyInteractiveEdits(original,op,['Измени локатор #new и ожидаемый текст new']);assert.equal(changed[1].selector,'#new');assert.equal(changed[1].selectorCandidates,undefined);assert.equal(changed[1].options?.timeout,2000);assert.equal(changed[2].expected,'new');assert.equal(original[1].selector,'#old');assert.equal(original[2].expected,'old');
 const remove={kind:'EDIT_DRAFT' as const,checkId:'check',edits:[{kind:'REMOVE' as const,index:1}]};assert.throws(()=>applyInteractiveEdits(original,remove,['Покажи шаги']));assert.deepEqual(applyInteractiveEdits(original,remove,['Удали шаг 2']),[original[0],original[2]]);
});

test('diagnostic rerun button exact prompt uses existing Check and data case without model',()=>{
 assert.deepEqual(localInteractiveIntent('Запусти один раз существующий Check с ID check-1, не изменяя assertions и другие шаги. Покажи фактический результат.'),{kind:'RUN_CHECK',checkId:'check-1',passive:false});
 assert.deepEqual(localInteractiveIntent('Run the existing Check with ID check-1 once, without changing its assertions or other steps. Report the factual outcome. Use exactly the existing data case index 3.'),{kind:'RUN_CHECK',checkId:'check-1',passive:false,dataCaseIndex:3});
 assert.equal(localInteractiveIntent('Run the existing Check with ID check-1 once, without changing its assertions or other steps. Report the factual outcome. Delete it.'),null);
});
