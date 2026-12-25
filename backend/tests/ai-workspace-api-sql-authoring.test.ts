import {test} from 'node:test';
import assert from 'node:assert/strict';
import {apiSqlAuthoringSchema,singleApiSqlIntent,compileApiSqlAuthoring} from '../src/services/ai-workspace-api-sql-authoring';
const url='https://qa.example.com/items';
const req='Создай новую отдельную API-проверку «Покупка» пока без запуска. Отправь POST '+url+' с JSON-телом. Сохрани ID для следующей SQL-проверки. Не запускай до объединения в набор.';
test('explicit one HTTP/SQL Check with future Suite handoff is not a request for new compound objects',()=>{
 assert.equal(singleApiSqlIntent(req),'HTTP');
 assert.equal(singleApiSqlIntent('Создай новую отдельную SQL-проверку без запуска. Через подключение «QA» выполни SELECT. Не запускай до объединения в набор.'),'SQL');
 assert.equal(singleApiSqlIntent('Создай последовательный Suite с UI, HTTP и SQL проверками'),null);
 assert.equal(singleApiSqlIntent('Добавь API шаг к тесту'),null);
});
test('typed HTTP API contract preserves POST body, JSON assertions and capture; no execution for draft',()=>{
 const response=apiSqlAuthoringSchema.parse({name:'POST',run:false,passive:false,question:null,explanation:'Проверка',http:{method:'POST',url,bodyJson:'{"title":"fake"}',assertions:[{type:'statusEquals',path:null,name:null,expected:201,expectedType:null},{type:'jsonPathExists',path:'$.id',name:null,expected:null,expectedType:null}],captures:[{path:'$.id',saveAs:'ITEM_ID'}]},sql:null});
 const {operation}=compileApiSqlAuthoring(response,'HTTP',req,[]);assert(operation.kind==='CREATE_CHECK');assert.equal(operation.run,false);assert.equal(operation.steps[0].http?.body?.value,'{"title":"fake"}');assert.equal(operation.steps[0].http?.capture?.[0].saveAs,'ITEM_ID');
 assert.throws(()=>compileApiSqlAuthoring({...response,run:true},'HTTP',req,[]));
 assert.throws(()=>compileApiSqlAuthoring({...response,http:{...response.http!,url:'https://other.invalid'}},'HTTP',req,[]));
 assert.throws(()=>compileApiSqlAuthoring({...response,http:{...response.http!,assertions:[{type:'jsonPathExists',path:'$.id',name:null,expected:true,expectedType:null}]}},'HTTP',req,[]));
});
test('typed SQL authoring keeps future bound handoff and explicit approved connection',()=>{
 const response=apiSqlAuthoringSchema.parse({name:'SQL',run:false,passive:false,question:null,explanation:'Проверка',http:null,sql:{connectionId:'QA',query:'SELECT id FROM items WHERE id=:item_id;',parameters:[{name:'item_id',value:'{{ITEM_ID}}'}],assertionType:'rowCountEquals',expected:'1',column:null,rowIndex:null}});
 const {operation}=compileApiSqlAuthoring(response,'SQL','Создай SQL-проверку через подключение «QA» без запуска',[{id:'safe-id',name:'QA'}]);assert(operation.kind==='CREATE_CHECK');assert.equal(operation.steps[0].databaseConnectionId,'safe-id');assert.equal(operation.steps[0].parameters?.item_id,'{{ITEM_ID}}');assert.equal(operation.steps[0].sql,'SELECT id FROM items WHERE id=:item_id');
 assert.throws(()=>compileApiSqlAuthoring(response,'SQL','Создай SQL-проверку через подключение «QA» без запуска',[{id:'safe-id',name:'other'}]));
});

test('exact named existing Suite rerun uses known IDs only; no extra action interpretation',async()=>{
 const {localExistingSuiteRun}=await import('../src/services/ai-workspace-api-sql-authoring');const suite={id:'suite-id',name:'Проверка API и базы данных'};
 const prompt='Запусти один раз уже созданный Suite «Проверка API и базы данных» последовательно. Не создавай новых проверок или наборов. Покажи результат всех трёх проверок.';
 assert.deepEqual(localExistingSuiteRun(prompt,[suite]),{kind:'RUN_SUITE',suiteId:'suite-id',passive:false});assert.equal(localExistingSuiteRun(prompt,[]),null);assert.equal(localExistingSuiteRun(prompt,[suite,{...suite,id:'second'}]),null);assert.equal(localExistingSuiteRun(prompt+' Создай ещё тест.',[suite]),null);
});
