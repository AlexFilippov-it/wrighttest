import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseGenericModelOutput,genericOperationSchema,genericModelContract,genericScopedUrl,genericSafeLocator,validateGenericSteps,applyGenericEdit,explicitHttpAssertionReplacement,isHttpAssertionReplacementIntent,genericReadOnlySql,genericPlanSchema,genericAssertionSemantics} from '../src/services/ai-workspace-generic-policy';
import {workspaceJobSchema,workspacePlanSchema,workspacePlanVersion} from '../src/services/ai-workspace-policy';
const origin='http://127.0.0.1:8123';
const payload={kind:'CREATE_CHECK',name:'Availability',url:origin+'/api/availability',steps:[{action:'httpRequest',http:{method:'GET',url:origin+'/api/availability',assertions:[{type:'statusEquals',expected:200},{type:'jsonPathEquals',path:'$.available',expected:true}],capture:[{source:'jsonPath',path:'$.id',saveAs:'ITEM_ID'}]}}],run:true,passive:true};
test('real Step schema drives generic plan; no special business workflow or fallback',()=>{
 const result=parseGenericModelOutput({operationJson:JSON.stringify(payload),explanation:'Check API contract.'});
 assert.deepEqual(result.operation,payload);
 assert(genericModelContract().includes('sharedBlockRef'));
 assert(genericModelContract().includes('assertDatabaseResult'));
 assert(genericModelContract().includes('captureValue'));
 assert(workspaceJobSchema.safeParse({prompt:'Check inventory availability',language:'en',providerId:'provider',providerRevision:1,confirmedContext:true,workflow:{kind:'GENERIC'}}).success);
 assert.throws(()=>parseGenericModelOutput({operationJson:JSON.stringify({...payload,steps:[{...payload.steps[0],shell:'echo x'}]}),explanation:'bad'}));
 assert.throws(()=>parseGenericModelOutput({operationJson:JSON.stringify({kind:'SHELL',script:'echo x'}),explanation:'bad'}));
});
test('generic plan binds exact operation, assertions and object revisions',()=>{
 const plan=genericPlanSchema.parse({targetUrl:origin+'/',expectedStatus:200,checkId:null,timeoutMs:5000,explanation:'Check contract',operation:payload,
 binding:'a'.repeat(64),details:{},steps:[{kind:'PREPARE',title:'Prepare'},{kind:'EXECUTE',title:'Run'},{kind:'REPORT',title:'Report'}]});
 assert(workspacePlanSchema.safeParse(plan).success);
 const version=workspacePlanVersion('task',1,'provider',1,plan);
 assert.notEqual(version,workspacePlanVersion('task',1,'provider',1,{...plan,binding:'b'.repeat(64)}));
 assert.notEqual(version,workspacePlanVersion('task',1,'provider',1,{...plan,operation:genericOperationSchema.parse({...payload,run:false})}));
});
test('scope checks literal approved origin and rejects dynamic host and external origin',()=>{
 assert.equal(genericScopedUrl(origin+'/items/{{ITEM_ID}}',[origin],true).origin,origin);
 assert.equal(genericScopedUrl(origin+'/items/22?view=detail',[origin]).origin,origin);
 for(const bad of ['https://outside.test/items','http://127.0.0.2:8123/items','http://{{HOST}}:8123/items','http://user:pass@127.0.0.1:8123/items','file:///tmp/x','javascript:alert(1)'])
   assert.throws(()=>genericScopedUrl(bad,[origin],true));
});
test('CSS locators cannot invoke the ordinary page expression evaluator',()=>{
 for(const bad of ['', "page.getByText('x')", "page.getByRole('button');process.exit()", "page1.locator('x')", "text=hidden", "#id;foo"])assert.equal(genericSafeLocator(bad),false);
 for(const good of ['#calendar-open','button[data-test="save"]','main .row > input'])assert(genericSafeLocator(good));
});
test('generic edits append or add actual HTTP assertions without deleting old expectations',()=>{
 const original=validateGenericSteps(payload.steps,[origin],5000);
 const op=genericOperationSchema.parse({kind:'EDIT_CHECK',checkId:'check',httpAssertions:[{stepIndex:0,assertions:[{type:'headerExists',name:'content-type'}]}],run:false,passive:false});
 assert(op.kind==='EDIT_CHECK');
 const next=applyGenericEdit(original,op);
 assert.equal(original[0].http?.assertions?.length,2);
 assert.equal(next[0].http?.assertions?.length,3);
 assert.deepEqual(next[0].http?.assertions?.slice(0,2),original[0].http?.assertions);
 assert.throws(()=>applyGenericEdit(original,{...op,httpAssertions:[{stepIndex:1,assertions:[{type:'statusEquals',expected:201}]}]}));
});
test('read-only SQL supports ordinary SELECT with parameters and blocks unknown functions or writes',()=>{
 for(const good of ['SELECT id FROM events WHERE id=:ITEM_ID','SELECT COUNT(*) AS count FROM events','SELECT * FROM events WHERE id IN (1,2)'])assert(genericReadOnlySql(good));
 for(const bad of ['DELETE FROM events','SELECT pg_sleep(30)','SELECT dblink(1)','SELECT "dblink"(1)','SELECT id; UPDATE events SET id=2','SELECT /*comment*/ id FROM events'])assert(!genericReadOnlySql(bad));
});

test('ordinary assertText preserves numeric display text separately from DOM element count',()=>{
 assert(genericAssertionSemantics.includes('assertCount counts matching DOM elements'));
 assert(genericAssertionSemantics.includes('numeric display text'));
 const text=validateGenericSteps([{action:'assertText',selector:'#result',expected:'2',options:{exact:false}}],[origin],5000);
 assert.equal(text[0].action,'assertText');assert.equal(text[0].expected,'2');assert.equal(text[0].options?.exact,false);
 const count=validateGenericSteps([{action:'assertCount',selector:'.result-row',expected:'2'}],[origin],5000);
 assert.equal(count[0].action,'assertCount');
 for(const expected of ['two','-2','2.1','9007199254740992'])assert.throws(()=>validateGenericSteps([{action:'assertCount',selector:'.result-row',expected}],[origin],5000));
});

test('compound workflow authoring uses arbitrary check keys, immutable plan, forward consumed mappings and disabled draft contract',async()=>{
 const {compoundReferenceConfig}=await import('../src/services/ai-workspace-generic-policy');
 const operation=genericOperationSchema.parse({
  kind:'CREATE_WORKFLOW',name:'Inventory assurance',
  checks:[{key:'api',name:'Inventory API',url:origin,steps:[{action:'httpRequest',http:{method:'GET',url:origin+'/inventory',capture:[{source:'jsonPath',path:'$.id',saveAs:'ITEM_ID'}]}}]},
    {key:'db',name:'Database persistence',url:'about:blank',steps:[{action:'assertDatabaseResult',databaseConnectionId:'safe-db',sql:'SELECT id FROM items WHERE id=:ITEM_ID',parameters:{ITEM_ID:'{{ITEM_ID}}'},assertion:{type:'rowCountEquals',expected:'1'}}]}],
  mappings:[{sourceKey:'api',outputVariable:'ITEM_ID',targetKey:'db',targetVariable:'ITEM_ID',required:true,expectedType:'string'}],
  run:true,passive:false,schedule:{name:'Daily',cron:'0 9 * * *',timezone:'Europe/Moscow'}
 });
 assert(operation.kind==='CREATE_WORKFLOW');
 const result=compoundReferenceConfig(operation,{api:'first',db:'second'});
 assert.deepEqual(result.orderedTestIds,['first','second']);assert.equal(result.mappings[0].sourceTestId,'first');assert.equal(result.mappings[0].targetTestId,'second');
 assert.throws(()=>compoundReferenceConfig({...operation,mappings:[{...operation.mappings[0],sourceKey:'db',targetKey:'api'}]},{api:'first',db:'second'}));
 assert.throws(()=>compoundReferenceConfig({...operation,mappings:[{...operation.mappings[0],targetVariable:'UNUSED'}]},{api:'first',db:'second'}));
 assert.throws(()=>compoundReferenceConfig(operation,{api:'same',db:'same'}));
 assert.throws(()=>parseGenericModelOutput({operationJson:JSON.stringify({...operation,checks:[operation.checks[0],operation.checks[0]]}),explanation:'invalid'}));
 assert.throws(()=>parseGenericModelOutput({operationJson:JSON.stringify({kind:'CREATE_SCHEDULE',name:'x',cron:'0 9 * * *',timezone:'UTC',testId:'x',suiteId:'y'}),explanation:'invalid'}));
 const plan=genericPlanSchema.parse({targetUrl:origin+'/',expectedStatus:200,checkId:null,timeoutMs:5000,explanation:'compound',operation,binding:'a'.repeat(64),details:{},steps:[{kind:'PREPARE',title:'Prepare'},{kind:'EXECUTE',title:'Run'},{kind:'REPORT',title:'Report'}]});
 assert.notEqual(workspacePlanVersion('task',1,'provider',1,plan),workspacePlanVersion('task',1,'provider',1,{...plan,operation:{...operation,schedule:{...operation.schedule!,cron:'0 10 * * *'}}}));
});

test('semantic selectors are exact single built-in engines grounded in user language; no arbitrary chains or executable expressions',async()=>{
 const {genericAuthoredLocatorsGrounded}=await import('../src/services/ai-workspace-generic-policy');
 for(const good of ['role=button[name="Открыть книгу"]','text="Готово"'])assert(genericSafeLocator(good));
 for(const bad of ['role=button[name=/x/]','role=button[name="x"] >> css=button','role=button[name="x"i]','text="x" >> page.locator("y")','text="x\\\"y"','css=button','#one >> #two','role=button[name="x"][disabled]'])assert(!genericSafeLocator(bad));
 assert(genericAuthoredLocatorsGrounded([{action:'click',selector:'role=button[name="Открыть книгу"]'}],['Нажми «Открыть книгу»']));
 assert(!genericAuthoredLocatorsGrounded([{action:'click',selector:'#invented'}],['Нажми кнопку']));
 assert(!genericAuthoredLocatorsGrounded([{action:'click',selector:'role=button[name="Новая книга"]'}],['Нажми «Открыть книгу»']));
});

test('generic planner privacy: omit confidential authored path and historical prompts for changed provider',async()=>{
 const {genericAiEndpoint,genericDialogueProjection}=await import('../src/services/ai-workspace-generic-policy');
 const projected=genericAiEndpoint({id:'local-id',method:'GET',origin,path:'/api/customer_private_identifier'});
 assert.equal(projected?.path,'/api/{value}');assert(!JSON.stringify(projected).includes('customer_private_identifier'));
 const task={id:'task',status:'SUCCEEDED',prompt:'private earlier request',providerId:'provider',providerRevision:1,destination:'https://example.test',modelCalls:1,
  plan:null,checkId:'check',runId:'run',suiteId:'suite',suiteRunId:'run2',scheduleId:null,steps:[{kind:'PREPARE',result:{checkIds:['created'],raw:'not projected'}}]};
 const provider={id:'provider',revision:1,baseUrl:'https://example.test'};
 const same=genericDialogueProjection(task,provider);
 assert.equal(same.request,'private earlier request');assert.deepEqual(same.createdCheckIds,['created']);assert(!JSON.stringify(same).includes('not projected'));
 for(const changed of [{...provider,revision:2},{...provider,baseUrl:'https://other.test'},{...provider,id:'other'}]){
  assert(!JSON.stringify(genericDialogueProjection(task,changed)).includes(task.prompt));
  assert.equal(genericDialogueProjection(task,changed).suiteId,'suite');
 }
 assert(!JSON.stringify(genericDialogueProjection({...task,modelCalls:0},provider)).includes(task.prompt));
});

test('first-dialogue title is safe, concise and never splits a surrogate pair',async()=>{
 const {genericDialogueTitle}=await import('../src/services/ai-workspace-generic-policy');
 assert.equal(genericDialogueTitle('Создай   проверку\n API'),'Создай проверку API');
 assert.equal(genericDialogueTitle('token=private'),'AI Workspace');
 const unicode=genericDialogueTitle('а'.repeat(96)+'😀'.repeat(4));
 assert(unicode.length<=100);assert(!/[\uD800-\uDBFF]$/.test(unicode.slice(0,-1)));
});

test('explicit passive-analysis intent is preserved in human-approved plan without adding network steps; negation/ambiguity clarify',async()=>{
 const {genericPassiveIntent,reconcileGenericPassiveIntent}=await import('../src/services/ai-workspace-generic-policy');
 const operation=genericOperationSchema.parse({...payload,passive:false});
 assert(operation.kind==='CREATE_CHECK');
 for(const prompt of ['Также покажи пассивный анализ безопасности сохранённого наблюдения.','Выполни пассивную проверку безопасности.','Run the check and include passive security analysis.']){
  assert.equal(genericPassiveIntent(prompt),'REQUESTED');
  const corrected=reconcileGenericPassiveIntent(operation,prompt,'ru').operation;
  assert(corrected.kind==='CREATE_CHECK');assert.equal(corrected.passive,true);assert.deepEqual(corrected.steps,operation.steps);
 }
 for(const prompt of ['Не делай пассивный анализ.','Запусти проверку без пассивного анализа.','No passive security analysis.','Do not perform passive analysis.','Пассивный анализ?']){
  const corrected=reconcileGenericPassiveIntent({...operation,passive:true},prompt,'ru').operation;
  assert.equal(corrected.kind,'CLARIFY');
 }
 assert.equal(reconcileGenericPassiveIntent(operation,'Запусти обычную проверку','ru').operation,operation);
 assert.equal(reconcileGenericPassiveIntent({...operation,run:false},'Покажи пассивный анализ сохранённых данных','ru').operation.kind,'CLARIFY');
});

test('passive-plan approval checksum uses exact persisted JSON dates and omitted optional fields',async()=>{
 const {workspacePlanJson}=await import('../src/services/ai-workspace-policy');
 const observed=new Date('2026-12-24T10:12:34.567Z');
 const plan=genericPlanSchema.parse({targetUrl:origin+'/',expectedStatus:200,checkId:null,timeoutMs:5000,explanation:'passive report',
  operation:{kind:'PASSIVE_ANALYSIS',endpointIds:['id'],ruleIds:['rule']},binding:'a'.repeat(64),
  details:{endpoints:[{id:'id',method:'GET',path:'/api/{value}',lastObservedAt:observed}],optional:undefined,array:[undefined,observed]},
  steps:[{kind:'PREPARE',title:'Prepare'},{kind:'EXECUTE',title:'Analyze'},{kind:'REPORT',title:'Report'}]});
 const stored=workspacePlanSchema.parse(JSON.parse(JSON.stringify(plan)));
 const version=(p:typeof stored)=>workspacePlanVersion('task',1,'provider',1,p);
 assert.equal(version(plan),version(stored));
 assert.deepEqual(workspacePlanJson(plan),stored);
 const tampered=genericPlanSchema.parse({...stored,details:{...plan.details,endpoints:[{id:'id',method:'GET',path:'/api/{value}',lastObservedAt:new Date('2026-12-24T10:12:35.000Z')}]}});
 assert.notEqual(version(plan),version(tampered));
});

test('actual Russian compound request grounds exact visible label for single/double quote engines, not guessed CSS',async()=>{
 const {genericAuthoredLocatorsGrounded}=await import('../src/services/ai-workspace-generic-policy');
 const prompt='Подготовь и выполни комплексный сценарий библиотеки: на '+origin+'/library нажми «Показать бронирования» и проверь сообщение «Бронирования загружены»; по API '+origin+'/api/reservations проверь HTTP 200 и три бронирования; затем через подключение «Библиотека только чтение» удостоверься, что число записей в таблице reservations равно 3. Создай отдельные проверки, объедини их в один набор, запусти по порядку и создай для набора выключенное ежедневное расписание на 9 утра по Москве. Покажи результаты.';
 for(const quote of ['"',"'"]){
  const good=[{action:'click' as const,selector:'role=button[name='+quote+'Показать бронирования'+quote+']'},{action:'assertVisible' as const,selector:'text='+quote+'Бронирования загружены'+quote}];
  assert(genericAuthoredLocatorsGrounded(good,[prompt]));
 }
 assert(!genericAuthoredLocatorsGrounded([{action:'click',selector:'#invented-booking'}],[prompt]));
 assert(!genericAuthoredLocatorsGrounded([{action:'click',selector:"role=button[name='Показать список']"}],[prompt]));
 for(const invalid of ["role=button[name='x' i]","role=button[name='x'] >> css=button","text='x' >> page.eval('x')","role=button[name='x\\'y']","page.getByRole('button')"])assert(!genericSafeLocator(invalid));
});

test('prior passed owned dialogue exposes only previously grounded exact semantic actions to same provider',async()=>{
 const {genericDialogueProjection}=await import('../src/services/ai-workspace-generic-policy');
 const taskPrompt='На '+origin+'/library нажми кнопку «Показать бронирования» и проверь сообщение «Бронирования загружены».';
 const op=genericOperationSchema.parse({kind:'CREATE_CHECK',name:'Library',url:origin+'/library',steps:[
  {action:'goto',value:origin+'/library'},
  {action:'click',selector:'role=button[name="Показать бронирования"]'},
  {action:'assertVisible',selector:'text="Бронирования загружены"'},
  {action:'assertText',selector:'#not-grounded',expected:'never-project-raw-expectation'},
  {action:'click',selector:'text="invented text"'},
  {action:'goto',value:origin+'/different'},
  {action:'click',selector:'text="Бронирования загружены"'}
 ],run:true,passive:false});
 const plan=genericPlanSchema.parse({targetUrl:origin+'/',expectedStatus:200,checkId:null,timeoutMs:5000,explanation:'Browser',operation:op,binding:'a'.repeat(64),details:{},steps:[{kind:'PREPARE',title:'Prepare'},{kind:'EXECUTE',title:'Run'},{kind:'REPORT',title:'Report'}]});
 const task={id:'task',status:'SUCCEEDED',prompt:taskPrompt,providerId:'provider',providerRevision:1,destination:'https://example.test',modelCalls:1,
  plan,checkId:'check',runId:'run',suiteId:null,suiteRunId:null,scheduleId:null,steps:[]};
 const provider={id:'provider',revision:1,baseUrl:'https://example.test'};
 const facts=genericDialogueProjection(task,provider,true);
 assert.deepEqual(facts.successfulSemanticActions,[{checkId:'check',action:'click',selector:'role=button[name="Показать бронирования"]',pageUrl:origin+'/library'},{checkId:'check',action:'assertVisible',selector:'text="Бронирования загружены"',pageUrl:origin+'/library'}]);
 assert(!JSON.stringify(facts).includes('never-project-raw-expectation'));assert(!JSON.stringify(facts).includes('invented text'));
 assert.equal(genericDialogueProjection(task,provider,false).successfulSemanticActions,undefined);
 assert.equal(genericDialogueProjection({...task,status:'PARTIAL'},provider,true).successfulSemanticActions,undefined);
 assert.equal(genericDialogueProjection({...task,runId:null},provider,true).successfulSemanticActions,undefined);
 assert.equal(genericDialogueProjection(task,{...provider,revision:2},true).successfulSemanticActions,undefined);
});

test('existing Suite operation uses saved Check IDs without new definitions, rejects duplicates, and binds approval to order and mappings',async()=>{
 const {isNetworkOperation,needsScope}=await import('../src/services/ai-workspace-generic-policy');
 const operation={kind:'CREATE_SUITE',name:'Existing API + SQL',checkIds:['existing-get','existing-post','existing-sql'],
  mappings:[{sourceCheckId:'existing-post',targetCheckId:'existing-sql',outputVariable:'ENTITY_ID',targetVariable:'ENTITY_ID',required:true,expectedType:'number'}],run:true,passive:false};
 const result=parseGenericModelOutput({operationJson:JSON.stringify(operation),explanation:'Existing Checks only'}).operation;
 assert(result.kind==='CREATE_SUITE');assert(isNetworkOperation(result));assert(needsScope(result));
 assert.deepEqual(result.checkIds,operation.checkIds);assert(!('checks'in result));
 assert.throws(()=>parseGenericModelOutput({operationJson:JSON.stringify({...operation,checkIds:['existing-get','existing-get']}),explanation:'duplicate'}));
 assert.throws(()=>parseGenericModelOutput({operationJson:JSON.stringify({...operation,checks:[]}),explanation:'injected definitions'}));
 assert.throws(()=>parseGenericModelOutput({operationJson:JSON.stringify({...operation,run:false,passive:true}),explanation:'incompatible'}));
 const plan=genericPlanSchema.parse({targetUrl:origin+'/',expectedStatus:200,checkId:null,timeoutMs:5000,explanation:'existing',operation,binding:'b'.repeat(64),details:{},steps:[{kind:'PREPARE',title:'Prepare'},{kind:'EXECUTE',title:'Run'},{kind:'REPORT',title:'Report'}]});
 assert.notEqual(workspacePlanVersion('task',1,'provider',1,plan),workspacePlanVersion('task',1,'provider',1,{...plan,operation:{...result,checkIds:[...result.checkIds].reverse()}}));
});

import {isPrimaryScheduleRequest} from '../src/services/ai-workspace-generic-policy';
test('daily schedule for an existing Suite is not a request to create a Suite',()=>{
 for(const prompt of ['Create a daily schedule named QA for the existing Suite Smoke at 22:15 Europe/Moscow','Создай ежедневное расписание для существующего набора Smoke','Schedule the existing Suite every day at 22:15','Запланируй существующий набор ежедневно'])assert.equal(isPrimaryScheduleRequest(prompt),true,prompt);
 for(const prompt of ['Create a Suite from existing Checks and schedule it every day','Show schedule history','Change the existing schedule','Создай набор из существующих проверок и добавь расписание'])assert.equal(isPrimaryScheduleRequest(prompt),false,prompt);
});


test('explicit HTTP assertion replacement edits exactly one expected scalar with no run or other changes',()=>{
 const raw=[{action:'httpRequest',http:{method:'GET',url:origin,assertions:[{type:'statusEquals',expected:200},{type:'jsonPathEquals',path:'$.price',expected:3200},{type:'jsonPathEquals',path:'$.name',expected:'Widget'},{type:'jsonSchema',dialect:'draft-07',schema:{type:'object',required:['price']}}],capture:[{source:'jsonPath',path:'$.price',saveAs:'PRICE'}]}},{action:'assertVisible',selector:'#result'}];
 const steps=validateGenericSteps(raw,[origin],5000);
 const explicit='Измени на шаге 1 assertion 2 ожидаемое значение $.price с 3200 на 3300 без запуска';
 const verified=explicitHttpAssertionReplacement(explicit,steps);
 assert.deepEqual(verified,{stepIndex:0,assertionIndex:1,expected:3300});
 const op=genericOperationSchema.parse({kind:'EDIT_CHECK',checkId:'check',replaceHttpAssertion:verified,run:false,passive:false});assert(op.kind==='EDIT_CHECK');
 const changed=applyGenericEdit(steps,op,explicit);
 assert.equal((changed[0].http!.assertions![1] as {expected:number}).expected,3300);
 const expected=structuredClone(steps);(expected[0].http!.assertions![1] as {expected:number}).expected=3300;
 assert.deepEqual(changed,expected); assert.equal((steps[0].http!.assertions![1] as {expected:number}).expected,3200);
 assert.deepEqual(explicitHttpAssertionReplacement('Change expected status to 201',steps),{stepIndex:0,assertionIndex:0,expected:201});
 assert.deepEqual(explicitHttpAssertionReplacement('Измени ожидаемую цену с 3200 на 3300',steps),verified);
 assert.deepEqual(explicitHttpAssertionReplacement('Change stepIndex=0 assertionIndex=1 expected=3400',steps),{stepIndex:0,assertionIndex:1,expected:3400});
 assert.deepEqual(explicitHttpAssertionReplacement('Измени ожидаемое значение $.name на «Gadget»',steps),{stepIndex:0,assertionIndex:2,expected:'Gadget'});
 assert(isHttpAssertionReplacementIntent(explicit));
 assert.throws(()=>applyGenericEdit(steps,{...op,run:true},explicit));
 assert.throws(()=>applyGenericEdit(steps,{...op,passive:true},explicit));
 assert.throws(()=>applyGenericEdit(steps,{...op,appendSteps:[{action:'assertVisible',selector:'#other'}]},explicit));
 assert.throws(()=>applyGenericEdit(steps,{...op,replaceHttpAssertion:{stepIndex:0,assertionIndex:2,expected:3300}},explicit));
 assert.throws(()=>applyGenericEdit(steps,{...op,replaceHttpAssertion:{stepIndex:0,assertionIndex:1,expected:4700}},explicit));
 assert.throws(()=>applyGenericEdit(steps,op,'Fix the failed check so it passes'));
 assert.throws(()=>parseGenericModelOutput({operationJson:JSON.stringify({...op,run:true}),explanation:'invalid'}));
 for(const unsafe of ['Измени ожидаемое значение $.price на фактическое','Измени ожидаемое значение $.price на 3300 и запусти','Измени expected $.price на 3300 чтобы тест прошёл','Change expected status from 404 to 200','Change step 1 assertion 2 status to 201','Change step 1 assertion 2 and assertion 3 to 3300','Измени ожидаемое значение $.price на 3200','Change step 1 assertion 4 expected to 1','Change step 1 assertion 9 expected to 1'])assert.equal(explicitHttpAssertionReplacement(unsafe,steps),null,unsafe);
 assert.equal(explicitHttpAssertionReplacement('Change expected status to 201',[steps[0],steps[0]]),null,'ambiguous status');
});
