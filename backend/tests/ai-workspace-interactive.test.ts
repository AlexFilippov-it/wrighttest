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

test('untrusted model cannot patch or weaken assertions when the human asks only to add a step',()=>{
 const original=[{action:'assertText' as const,selector:'#status',expected:'original assertion',options:{exact:true}},{action:'click' as const,selector:'#settings'}];
 const patch=(expected:string,exact?:boolean)=>({kind:'EDIT_DRAFT' as const,checkId:'check-safe',edits:[{kind:'PATCH' as const,index:0,patch:{expected,...(exact===undefined?{}:{options:{exact}})}}]});
 assert.throws(()=>applyInteractiveEdits(original,patch('invented alternative',false),['Add a step to click Settings; preserve existing assertions']));
 assert.throws(()=>applyInteractiveEdits(original,patch('invented alternative'),['Change the expected text to "requested value"']));
 assert.throws(()=>applyInteractiveEdits(original,patch('requested value',false),['Change step 1 expected text to "requested value"']));
 assert.throws(()=>applyInteractiveEdits(original,patch('requested value'),['Change step 2 expected text to "requested value"']));
 const explicit=applyInteractiveEdits(original,patch('requested value'),['Change step 1 expected text to "requested value" and keep all other assertions unchanged']);assert.equal(explicit[0].expected,'requested value');assert.equal(explicit[0].options?.exact,true);assert.equal(original[0].expected,'original assertion');
 assert.throws(()=>applyInteractiveEdits([{...original[0],secret:true}],patch('requested value'),['Change step 1 expected text to "requested value"']));
 assert.throws(()=>applyInteractiveEdits(original,{kind:'EDIT_DRAFT',checkId:'check-safe',edits:[{kind:'REMOVE',index:0}]},['Remove step 2']));
 assert.throws(()=>applyInteractiveEdits(original,{kind:'EDIT_DRAFT',checkId:'check-safe',edits:[{kind:'MOVE',from:0,to:1}]},['Add a step']));
});

test('explicit numeric timeout wording and denied edit clauses respect exact selected step',()=>{
 const original=[{action:'fill' as const,selector:'#search',value:'sample'},{action:'assertText' as const,selector:'#result',expected:'expected result',options:{exact:true}}];
 const timeout={kind:'EDIT_DRAFT' as const,checkId:'check-safe',edits:[{kind:'PATCH' as const,index:0,patch:{options:{timeout:10000}}}]};
 for(const prompt of ['Edit step 1 in the current Check: only change its timeout to 10000 milliseconds. Do not execute.','Измени шаг 1: установи таймаут на 10000','Измени шаг 1: установи таймаут до 10000','Edit step 1 timeout: 10000']){
  const steps=applyInteractiveEdits(original,timeout,[prompt]);assert.deepEqual(steps,[{...original[0],options:{timeout:10000}},original[1]]);
 }
 assert.throws(()=>applyInteractiveEdits(original,timeout,['Do not change timeout to 10000 for step 1']));
 assert.throws(()=>applyInteractiveEdits(original,timeout,['Измени шаг 1, но не меняй таймаут на 10000']));
 const expected={kind:'EDIT_DRAFT' as const,checkId:'check-safe',edits:[{kind:'PATCH' as const,index:1,patch:{expected:'requested value'}}]};
 assert.throws(()=>applyInteractiveEdits(original,expected,['Do not change expected text in step 2 to "requested value"']));
 assert.throws(()=>applyInteractiveEdits(original,{kind:'EDIT_DRAFT',checkId:'check-safe',edits:[{kind:'REMOVE',index:0}]},['Do not remove step 1']));
 assert.throws(()=>applyInteractiveEdits(original,{kind:'EDIT_DRAFT',checkId:'check-safe',edits:[{kind:'MOVE',from:0,to:1}]},['Do not move step 1 to 2']));
});
