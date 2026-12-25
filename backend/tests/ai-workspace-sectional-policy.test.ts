import {test} from 'node:test';
import assert from 'node:assert/strict';
import {z} from 'zod';
import {sectionalModelSchema,sectionalRepairSchema,isSectionalRequest,validateSectionEnvelope,mergeSectionRepair,type ModelSection,type SectionEnvelope} from '../src/services/ai-workspace-sectional-policy';
import {genericDigest} from '../src/services/ai-workspace-generic-policy';

const origin='http://127.0.0.1:8123';
const prompt='Создай и запусти комплексный сценарий. На странице '+origin+'/library нажми кнопку «Показать бронирования» и убедись, что появилось сообщение «Бронирования загружены». Отдельно проверь API '+origin+'/api/reservations: HTTP 200 и три бронирования. Затем через подключение «Библиотека только чтение» удостоверься, что число записей в таблице reservations равно 3. Объедини проверки в один набор, запусти по порядку и создай для набора выключенное ежедневное расписание на 9 утра по Москве.';
const ctx={prompt,humanRequests:[prompt],origins:[origin],timeout:5000,connectionIds:['db'],language:'ru'};
const blank=(id:string,kind:ModelSection['kind'],requirementIds:string[]):ModelSection=>({id,kind,title:kind,requirementIds,check:null,variables:[],mappings:[],suite:null,schedule:null,passive:null});
const browserAct=(action:string,selector:NonNullable<ModelSection['check']>['browserActions'][number]['selector'],value:string|null=null,expected:string|null=null)=>({action,selector,value,expected,exact:null,captureName:null,captureSource:null,attributeName:null});
const scalarAssertion=(type:string,path:string|null,expected:string|number|boolean|null)=>({type,path,name:null,expected,expectedType:null});
const checkBase=(name:string,url:string)=>({name,url,browserActions:[],httpRequests:[],sqlQueries:[],browserRequests:[]});
function envelopeA():SectionEnvelope{
 const b=blank('ui','BROWSER',['r1','r2']);b.check={...checkBase('Library UI',origin+'/library'),browserActions:[
  browserAct('goto',null,origin+'/library'),browserAct('click',{kind:'ROLE',role:'button',label:'Показать бронирования',css:null}),
  browserAct('assertVisible',{kind:'TEXT',role:null,label:'Бронирования загружены',css:null})]};
 const h=blank('api','HTTP',['r3']);h.check={...checkBase('Library API',origin+'/api/reservations'),httpRequests:[{method:'GET',url:origin+'/api/reservations',bodyJson:null,assertions:[
  scalarAssertion('statusEquals',null,200),scalarAssertion('jsonPathEquals','$.count',3)],captures:[]}]};
 const db=blank('sql','SQL',['r4']);db.check={...checkBase('Library SQL','about:blank'),sqlQueries:[{connectionId:'db',sql:'SELECT id FROM reservations',parameters:[],assertionType:'rowCountEquals',expected:'3',column:null,rowIndex:null,saveResultAs:null,saveResultType:null,saveColumn:null}]};
 const suite=blank('suite','SUITE',['r5']);suite.suite={name:'Library suite',checkIds:['ui','api','sql'],run:true};
 const schedule=blank('schedule','SCHEDULE',['r6']);schedule.schedule={name:'Daily',cron:'0 9 * * *',timezone:'Europe/Moscow'};
 return {question:null,explanation:'Complete verified workflow',requirements:[
  {id:'r1',kind:'BROWSER_ACTION',quote:'нажми кнопку «Показать бронирования»',description:'Нажать кнопку',sectionId:'ui'},
  {id:'r2',kind:'BROWSER_ASSERTION',quote:'появилось сообщение «Бронирования загружены»',description:'Видно сообщение',sectionId:'ui'},
  {id:'r3',kind:'HTTP_ASSERTION',quote:'HTTP 200 и три бронирования',description:'Проверить API',sectionId:'api'},
  {id:'r4',kind:'SQL_ASSERTION',quote:'число записей в таблице reservations равно 3',description:'Проверить SQL',sectionId:'sql'},
  {id:'r5',kind:'SUITE',quote:'Объедини проверки в один набор, запусти по порядку',description:'Порядок выполнения',sectionId:'suite'},
  {id:'r6',kind:'SCHEDULE',quote:'ежедневное расписание на 9 утра по Москве',description:'Ежедневный черновик',sectionId:'schedule'}],sections:[b,h,db,suite,schedule]};
}
test('native section schema permits independent validation with natural sentences and exact literals',()=>{
 const source=sectionalModelSchema.parse(envelopeA());
 const result=validateSectionEnvelope(source,ctx,1);
 assert.equal(isSectionalRequest(prompt),true);
 assert.equal(isSectionalRequest('Запусти существующий Suite'),false);
 assert.equal(result.draft.phase,'READY',JSON.stringify(result.draft));
 assert(result.operation);assert.equal(result.operation.checks.length,3);assert.equal(result.operation.schedule?.cron,'0 9 * * *');
 assert.equal(result.operation.checks[0].steps[1].selector,'role=button[name="Показать бронирования"]');
 assert.equal(result.operation.checks[0].steps[2].selector,'text="Бронирования загружены"');
 assert(!JSON.stringify(z.toJSONSchema(sectionalModelSchema)).includes('operationJson'));
});
test('invalid locator preserves all other valid sections; correction may replace only invalid ID, not assertion expectations',()=>{
 const original=envelopeA();
 original.sections[0].check!.browserActions[1].selector={kind:'CSS',role:null,label:null,css:'#not-known'};
 const checked=validateSectionEnvelope(original,ctx,1);
 assert.equal(checked.operation,null);assert.deepEqual(checked.repairIds,['ui']);assert.equal(checked.valid.size,4);
 assert.equal(checked.draft.sections[0].preview,undefined);
 const repair=sectionalRepairSchema.parse({sections:[envelopeA().sections[0]],requirements:[],question:null});
 const merged=mergeSectionRepair(original,repair,checked);
 assert.equal(genericDigest(merged.sections.slice(1)),genericDigest(original.sections.slice(1)));
 const accepted=validateSectionEnvelope(merged,ctx,2);assert.equal(accepted.draft.phase,'READY',JSON.stringify(accepted.draft));assert(accepted.operation);
 assert.throws(()=>mergeSectionRepair(original,{sections:[...repair.sections,envelopeA().sections[1]],requirements:[],question:null},checked));
 assert.throws(()=>mergeSectionRepair(original,{sections:[{...repair.sections[0],requirementIds:['r1']}],requirements:[],question:null},checked));
});
test('another workflow can capture typed API count and pass it to ordinary SQL column assertion',()=>{
 const promptB='Создай и запусти комплексный сценарий склада: API '+origin+'/api/items должен ответить HTTP 200, сохрани число открытых заявок. Затем через SQL подключение «Склад» сравни число открытых записей с полученным значением. Передай сохранённое число в следующую проверку. Объедини проверки в один набор, запусти по порядку.';
 const h=blank('api','HTTP',['r1']);h.check={...checkBase('Warehouse API',origin+'/api/items'),httpRequests:[{method:'GET',url:origin+'/api/items',bodyJson:null,
  assertions:[scalarAssertion('statusEquals',null,200)],captures:[{source:'jsonPath',path:'$.open',headerName:null,saveAs:'OPEN_COUNT'}]}]};
 const db=blank('sql','SQL',['r2']);db.check={...checkBase('Warehouse SQL','about:blank'),sqlQueries:[{connectionId:'db',sql:"SELECT COUNT(*) AS count FROM items WHERE state = 'OPEN'",parameters:[],assertionType:'columnEquals',expected:'{{OPEN_COUNT}}',column:'count',rowIndex:0,saveResultAs:null,saveResultType:null,saveColumn:null}]};
 const vars=blank('vars','VARIABLES',['r3']);vars.variables=[{checkId:'api',name:'OPEN_COUNT'}];
 const deps=blank('deps','DEPENDENCIES',['r4']);deps.mappings=[{sourceKey:'api',outputVariable:'OPEN_COUNT',targetKey:'sql',targetVariable:'OPEN_COUNT',required:true,expectedType:'number'}];
 const suite=blank('suite','SUITE',['r5']);suite.suite={name:'Inventory count',checkIds:['api','sql'],run:true};
 const source:SectionEnvelope={question:null,explanation:'API-then-SQL',requirements:[
  {id:'r1',kind:'HTTP_ASSERTION',quote:'HTTP 200',description:'API status',sectionId:'api'},
  {id:'r2',kind:'SQL_ASSERTION',quote:'сравни число открытых записей с полученным значением',description:'Compare count',sectionId:'sql'},
  {id:'r3',kind:'VARIABLE',quote:'сохрани число открытых заявок',description:'Capture',sectionId:'vars'},
  {id:'r4',kind:'DEPENDENCY',quote:'Передай сохранённое число в следующую проверку',description:'Pass captured count',sectionId:'deps'},
  {id:'r5',kind:'SUITE',quote:'Объедини проверки в один набор, запусти по порядку',description:'Sequential run',sectionId:'suite'}],sections:[h,db,vars,deps,suite]};
 const result=validateSectionEnvelope(sectionalModelSchema.parse(source),{...ctx,prompt:promptB,humanRequests:[promptB]},1);
 assert.equal(result.draft.phase,'READY',JSON.stringify(result.draft));assert(result.operation);assert.equal(result.operation.mappings[0].outputVariable,'OPEN_COUNT');
 assert.equal(result.operation.checks[1].steps[0].assertion?.expected,'{{OPEN_COUNT}}');
});
test('model omission, altered numeric expectation, wrong schedule time and extra requirements fail closed',()=>{
 const missing=envelopeA();missing.sections=missing.sections.filter(s=>s.kind!=='SQL');const r=validateSectionEnvelope(missing,ctx,1);assert.equal(r.operation,null);assert(r.draft.reasonCodes.includes('MISSING_SECTION'));
 const changed=envelopeA();changed.sections[1].check!.httpRequests[0].assertions[1].expected=2;
 const bad=validateSectionEnvelope(changed,ctx,1);assert.equal(bad.operation,null);assert(bad.draft.sections.find(x=>x.id==='api')?.reasonCodes.includes('EXPECTATION_MISMATCH'));
 const wrong=envelopeA();wrong.sections[4].schedule!.cron='0 12 * * *';const timed=validateSectionEnvelope(wrong,ctx,1);assert.equal(timed.operation,null);
 const fabricated=envelopeA();fabricated.requirements[0].quote='не было такого указания';assert.equal(validateSectionEnvelope(fabricated,ctx,1).operation,null);
});

test('independent user-clause coverage rejects omitted HTTP count even when model quote omits it',()=>{
 const source=envelopeA();
 source.requirements.find(r=>r.id==='r3')!.quote='HTTP 200';
 source.sections[1].check!.httpRequests[0].assertions=[scalarAssertion('statusEquals',null,200)];
 const result=validateSectionEnvelope(source,ctx,1);
 assert.equal(result.operation,null,JSON.stringify(result.draft));
 assert(result.draft.sections.find(s=>s.id==='api')?.reasonCodes.includes('EXPECTATION_MISMATCH'));
});
test('explicit run intent respects negation and descriptive grammar',async()=>{
 const {sectionalRunIntent}=await import('../src/services/ai-workspace-sectional-policy');
 for(const p of ['Создай сценарий без выполнения','Создай сценарий, не запускай','Подготовь набор, не нужно выполнять','Create workflow without running'])assert.equal(sectionalRunIntent(p),'NO_RUN');
 assert.equal(sectionalRunIntent('Создай сценарий и запусти проверки'),'RUN');
 assert.equal(sectionalRunIntent('Подготовь описание времени выполнения'),'UNSPECIFIED');
 assert.equal(sectionalRunIntent('Запусти набор, но без выполнения проверок'),'AMBIGUOUS');
});

test('exact human named authorized SQL connection and explicitly stated goto URL normalize safely',()=>{
 const named={...ctx,connectionNames:{db:'Библиотека только чтение'}};
 const source=envelopeA();source.sections[0].check!.browserActions[0].value=null;source.sections[2].check!.sqlQueries[0].connectionId='Библиотека только чтение';
 const result=validateSectionEnvelope(source,named,1);
 assert.equal(result.draft.phase,'READY',JSON.stringify(result.draft));assert.equal(result.operation?.checks[2].steps[0].databaseConnectionId,'db');assert.equal(result.operation?.checks[0].steps[0].value,origin+'/library');
 const duplicate={...named,connectionIds:['db','db2'],connectionNames:{db:'Библиотека только чтение',db2:'Библиотека только чтение'}};
 assert.equal(validateSectionEnvelope(source,duplicate,1).operation,null);
 source.sections[2].check!.sqlQueries[0].connectionId='Библиотека';assert.equal(validateSectionEnvelope(source,named,1).operation,null);
});
test('blocked draft cannot convey model request for premature approval',()=>{
 const source=envelopeA();source.question='Подтвердите запуск прямо сейчас';source.sections[0].check!.browserActions[1].selector={kind:'CSS',role:null,label:null,css:'#not-known'};
 const result=validateSectionEnvelope(source,ctx,1);assert.equal(result.operation,null);assert.match(result.draft.question??'',/Ничего не создано и не запускалось/);assert.doesNotMatch(result.draft.question??'',/Подтвердите запуск/);
});

test('natural mixed workflow supports anchored punctuation and deterministic missing capture manifest',()=>{
 const p='Создай комплексную проверку поиска заявок службы поддержки. На странице '+origin+'/search введи «ТЕСТ-17» в поле «Номер заявки», нажми кнопку «Найти заявку» и убедись, что появляется сообщение «Заявка найдена». Отдельно проверь API '+origin+'/api/tickets: HTTP 200, open — 4, service — support. Передай число открытых заявок, полученное из API, в последующую SQL-проверку как ожидаемое количество записей. Через подключение «Поддержка только чтение» убедись, что число записей в таблице tickets совпадает с этим полученным числом. Сделай три отдельные проверки, последовательный набор с передачей результата API в SQL, запусти один раз и подготовь выключенное ежедневное расписание на 10 утра по Москве. Покажи результаты.';
 const input=envelopeA();const b=input.sections[0];b.check={...checkBase('Support UI',origin+'/search'),browserActions:[browserAct('goto',null,origin+'/search'),browserAct('fill',{kind:'ROLE',role:'textbox',label:'Номер заявки',css:null},'ТЕСТ-17'),browserAct('click',{kind:'ROLE',role:'button',label:'Найти заявку',css:null}),browserAct('assertVisible',{kind:'TEXT',role:null,label:'Заявка найдена',css:null})]};
 input.sections[1].check={...checkBase('Support API',origin+'/api/tickets'),httpRequests:[{method:'GET',url:origin+'/api/tickets',bodyJson:null,assertions:[scalarAssertion('statusEquals',null,200),scalarAssertion('jsonPathEquals','$.open',4),scalarAssertion('jsonPathEquals','$.service','support')],captures:[{source:'jsonPath',path:'$.open',headerName:null,saveAs:'OPEN_COUNT'}]}]};
 input.sections[2].check!.sqlQueries[0]={connectionId:'db',sql:'SELECT COUNT(*) AS count FROM tickets',parameters:[],assertionType:'columnEquals',expected:'{{OPEN_COUNT}}',column:'count',rowIndex:0,saveResultAs:null,saveResultType:null,saveColumn:null};
 input.sections[4].schedule!.cron='0 10 * * *';
 const deps=blank('deps','DEPENDENCIES',['r7']);deps.mappings=[{sourceKey:'api',outputVariable:'OPEN_COUNT',targetKey:'sql',targetVariable:'OPEN_COUNT',required:true,expectedType:'number'}];input.sections.push(deps);
 input.requirements=[{id:'r1',kind:'BROWSER_ACTION',quote:'введи "ТЕСТ-17"  в поле "Номер заявки", нажми кнопку "Найти заявку"',description:'UI',sectionId:'ui'},
 {id:'r2',kind:'BROWSER_ASSERTION',quote:'появляется сообщение "Заявка найдена"',description:'UI visible',sectionId:'ui'},
 {id:'r3',kind:'HTTP_ASSERTION',quote:'HTTP 200, open — 4, service — support',description:'API',sectionId:'api'},
 {id:'r4',kind:'SQL_ASSERTION',quote:'число записей в таблице tickets совпадает с этим полученным числом',description:'SQL',sectionId:'sql'},
 {id:'r5',kind:'SUITE',quote:'последовательный набор с передачей результата API в SQL, запусти один раз',description:'Suite',sectionId:'suite'},
 {id:'r6',kind:'SCHEDULE',quote:'ежедневное расписание на 10 утра по Москве',description:'Schedule',sectionId:'schedule'},
 {id:'r7',kind:'DEPENDENCY',quote:'Передай число открытых заявок, полученное из API, в последующую SQL-проверку как ожидаемое количество записей',description:'Dependency',sectionId:'deps'}];
 const c={...ctx,prompt:p,humanRequests:[p],connectionNames:{db:'Поддержка только чтение'}};
 const result=validateSectionEnvelope(input,c,1);
 assert.equal(result.draft.phase,'READY',JSON.stringify(result.draft));assert.equal(result.operation?.mappings[0].outputVariable,'OPEN_COUNT');
 const manifest=result.draft.sections.find(s=>s.kind==='VARIABLES');assert.deepEqual(manifest?.preview,[{checkId:'api',name:'OPEN_COUNT'}]);
 assert.match(result.draft.requirements[0].quote,/«ТЕСТ-17» в поле/);
 const incomplete=structuredClone(input);incomplete.sections[1].check!.httpRequests[0].assertions=[];
 const blocked=validateSectionEnvelope(incomplete,c,1);assert.equal(blocked.operation,null);assert(blocked.repairIds.includes('api'));assert(blocked.repairIds.some(id=>id.startsWith('derivedVariables')));
 const bad=structuredClone(input);bad.requirements[0].quote='введи "ТЕСТ-18"  в поле "Номер заявки", нажми кнопку "Найти заявку"';assert.equal(validateSectionEnvelope(bad,c,1).operation,null);
 const wrong=structuredClone(input);wrong.sections[1].check!.httpRequests[0].assertions[2].expected='other';assert.equal(validateSectionEnvelope(wrong,c,1).operation,null);
});

test('localized invalid HTTP evidence can be corrected once without rewriting other requirements',()=>{
 const original=envelopeA();original.requirements.find(r=>r.id==='r3')!.quote='Проверить API с тремя бронированиями';original.sections[1].check!.httpRequests[0].assertions=[];
 const blocked=validateSectionEnvelope(original,ctx,1);assert.equal(blocked.operation,null);assert.deepEqual(blocked.repairIds,['api']);assert.deepEqual([...blocked.repairEvidence.keys()],['r3']);assert.equal(blocked.draft.requirements.find(r=>r.id==='r3')!.quote,'');
 const repair=sectionalRepairSchema.parse({sections:[envelopeA().sections[1]],requirements:[envelopeA().requirements.find(r=>r.id==='r3')],question:null});
 const merged=mergeSectionRepair(original,repair,blocked);const result=validateSectionEnvelope(merged,ctx,2);assert.equal(result.draft.phase,'READY',JSON.stringify(result.draft));assert.equal(genericDigest(merged.requirements.filter(r=>r.id!=='r3')),genericDigest(original.requirements.filter(r=>r.id!=='r3')));
 assert.throws(()=>mergeSectionRepair(original,{...repair,requirements:[...repair.requirements,envelopeA().requirements[0]]},blocked));
 assert.throws(()=>mergeSectionRepair(original,{...repair,requirements:[{...repair.requirements[0],quote:'HTTP 201'}]},blocked));
 assert.throws(()=>mergeSectionRepair(original,{...repair,requirements:[{...repair.requirements[0],quote:'число записей в таблице reservations равно 3'}]},blocked));
});

test('fixed requirements are extracted first; server composes an API capture and SQL mapping without model evidence or mapping IDs',async()=>{
 const {prepareFixedCountContract,validateFixedCount,fixedTechnicalSchema,mergeFixedTechnical,fixedModelSchema,compileFixedTechnical}=await import('../src/services/ai-workspace-sectional-policy');
 const p='Создай три отдельных теста приложения службы поддержки и выполни их один раз последовательным набором. Первый тест: открой '+origin+'/search. Введи «ТЕСТ-17» в поле «Номер заявки». Нажми кнопку «Найти заявку». Проверь, что виден текст «Заявка найдена». Второй тест — API '+origin+'/api/tickets. Ответ должен иметь HTTP 200, поле open равно 4, поле service равно support. Сохрани значение поля open в переменной. Третий тест — подключение «Поддержка только чтение»: проверь число записей в таблице tickets. Передай сохранённую переменную из второго теста в третий как ожидаемое число строк, не подставляй фиксированное число. Объедини тесты в один набор именно в указанном порядке и выполни один раз. Подготовь черновик ежедневного расписания на 10:00 по Москве, оставь его выключенным. Покажи результаты каждого теста.';
 const c={...ctx,prompt:p,humanRequests:[p],connectionNames:{db:'Поддержка только чтение'}};
 const contract=prepareFixedCountContract(c);assert(contract,'fixed requirements must be extracted independently');
 assert.equal(contract.field,'open');assert.equal(contract.expectedStatus,200);assert.deepEqual(contract.fields,[{field:'open',value:4},{field:'service',value:'support'}]);
 assert(contract.requirements.every(r=>p.includes(r.quote)));
 const technical=fixedTechnicalSchema.parse({explanation:'Technical checks',sections:[
  {id:'browser',check:{...checkBase('Support UI',origin+'/search'),browserActions:[browserAct('goto',null,origin+'/search'),browserAct('fill',{kind:'ROLE',role:'textbox',label:'Номер заявки',css:null},'ТЕСТ-17'),browserAct('click',{kind:'ROLE',role:'button',label:'Найти заявку',css:null}),browserAct('assertVisible',{kind:'TEXT',role:null,label:'Заявка найдена',css:null})]}},
  {id:'http',check:{...checkBase('Support API',origin+'/api/tickets'),httpRequests:[{method:'GET',url:origin+'/api/tickets',bodyJson:null,assertions:[scalarAssertion('statusEquals',null,200),scalarAssertion('jsonPathEquals','$.open',4),scalarAssertion('jsonPathEquals','$.service','support')]}]}},
  {id:'sql',check:{...checkBase('Support SQL','about:blank'),sqlQueries:[{connectionId:'db',sql:'SELECT COUNT(*) AS count FROM tickets',parameters:[],assertionType:'columnEquals',expected:'{{WT_CAPTURE_1}}',column:'count',rowIndex:0,saveResultAs:null,saveResultType:null,saveColumn:null}]}}
 ]});
 const previousPrompt="Проверь работу поиска заявок по трём независимым проверкам. UI: открой страницу http://127.0.0.1:60137/search, в поле «Номер заявки» введи «ТЕСТ-17», нажми кнопку «Найти заявку» и проверь видимость текста «Заявка найдена». API: GET http://127.0.0.1:60137/api/tickets; HTTP 200; open = 4; service = support. Сохрани значение поля open в переменной. SQL: через подключение «Поддержка только чтение» получи число строк таблицы tickets и сравни его со значением переменной из API. Передай сохранённую переменную из API в SQL. Собери последовательно UI, API и SQL в один набор, выполни набор один раз и создай для него выключенное ежедневное расписание на 10:00 по Москве. Покажи результаты.".replaceAll('http://127.0.0.1:60137',origin);
 const previousCtx={...c,prompt:previousPrompt,humanRequests:[previousPrompt]};const previousContract=prepareFixedCountContract(previousCtx);assert(previousContract);
 const previousResult=validateFixedCount(previousContract,technical,previousCtx,1);assert.equal(previousResult.draft.phase,'READY',JSON.stringify(previousResult.draft));
 const model=fixedModelSchema.parse({sections:[
  {id:'browser',name:'Search',browser:[{action:'GOTO',label:null,value:origin+'/search'},{action:'FILL',label:'Номер заявки',value:'ТЕСТ-17'},{action:'CLICK',label:'Найти заявку',value:null},{action:'VISIBLE_TEXT',label:'Заявка найдена',value:null}],http:null,sql:null},
  {id:'http',name:'API',browser:[],http:{url:origin+'/api/tickets',method:'GET',status:200,fields:[{field:'open',value:4},{field:'service',value:'support'}]},sql:null},
  {id:'sql',name:'DB',browser:[],http:null,sql:{table:'tickets',operation:'COUNT_ALL',expectedSource:'API_CAPTURE'}}
 ],explanation:'Typed operations'});
 const compiled=compileFixedTechnical(previousContract,model);const compact=validateFixedCount(previousContract,compiled,previousCtx,1);
 assert.equal(compact.draft.phase,'READY',JSON.stringify(compact.draft));
 assert.equal(compact.operation?.checks[2].steps[0].sql,'SELECT COUNT(*) AS count FROM tickets');
 assert.equal(compact.operation?.checks[2].steps[0].databaseConnectionId,'db');
 const missingHttp=structuredClone(model);missingHttp.sections[1].http!.fields.pop();
 const wrongHttp=validateFixedCount(previousContract,compileFixedTechnical(previousContract,missingHttp),previousCtx,1);
 assert.equal(wrongHttp.operation,null);assert.deepEqual(wrongHttp.repairIds,['http']);
 const missingDerived=mergeFixedTechnical(compileFixedTechnical(previousContract,missingHttp),compileFixedTechnical(previousContract,{sections:[model.sections[1]],explanation:'Fix API'}),wrongHttp);
 const repaired=validateFixedCount(previousContract,missingDerived,previousCtx,2);assert.equal(repaired.draft.phase,'READY');
 for(const id of ['browser','sql','suite','schedule'])assert.deepEqual(repaired.draft.sections.find(s=>s.id===id)?.preview,wrongHttp.draft.sections.find(s=>s.id===id)?.preview);
 const wrongInput=structuredClone(model);wrongInput.sections[0].browser[1].value='another';
 const wrongBrowser=validateFixedCount(previousContract,compileFixedTechnical(previousContract,wrongInput),previousCtx,1);
 assert.equal(wrongBrowser.operation,null);assert(wrongBrowser.draft.sections.find(s=>s.id==='browser')?.reasonCodes.includes('BROWSER_CONTRACT_MISMATCH'));
 const wrongSql=structuredClone(model);wrongSql.sections[2].sql!.table='other';
 assert.equal(validateFixedCount(previousContract,compileFixedTechnical(previousContract,wrongSql),previousCtx,1).operation,null);

 const r=validateFixedCount(contract,technical,c,1);assert.equal(r.draft.phase,'READY',JSON.stringify(r.draft));assert(r.operation);
 assert.deepEqual(r.operation.checks[1].steps[0].http?.capture,[{source:'jsonPath',path:'$.open',saveAs:'WT_CAPTURE_1'}]);
 assert.equal(r.operation.checks[2].steps[0].assertion?.expected,'{{WT_CAPTURE_1}}');
 assert.deepEqual(r.operation.mappings,[{sourceKey:'http',outputVariable:'WT_CAPTURE_1',targetKey:'sql',targetVariable:'WT_CAPTURE_1',required:true,expectedType:'number'}]);
 const incomplete=structuredClone(technical);incomplete.sections[1].check!.httpRequests[0].assertions.pop();
 const blocked=validateFixedCount(contract,incomplete,c,1);assert.equal(blocked.operation,null);assert(blocked.repairIds.includes('http'));assert(!blocked.repairIds.includes('sql'));
 const corrected=mergeFixedTechnical(incomplete,{sections:[technical.sections[1]],explanation:'repair'},blocked);
 assert.equal(genericDigest(corrected.sections.find(s=>s.id==='sql')),genericDigest(technical.sections[2]));
 const final=validateFixedCount(contract,corrected,c,2);assert.equal(final.draft.phase,'READY',JSON.stringify(final.draft));
 assert.throws(()=>mergeFixedTechnical(incomplete,{sections:[technical.sections[2]],explanation:'unapproved section'},blocked));
 const literal=structuredClone(technical);literal.sections[2].check!.sqlQueries[0].expected='4';
 assert.equal(validateFixedCount(contract,literal,c,1).operation,null);
 const wrongTable=structuredClone(technical);wrongTable.sections[2].check!.sqlQueries[0].sql='SELECT COUNT(*) AS count FROM other';
 assert.equal(validateFixedCount(contract,wrongTable,c,1).operation,null);
 const wrongField=structuredClone(technical);wrongField.sections[1].check!.httpRequests[0].assertions[1].path='$.other';
 assert.equal(validateFixedCount(contract,wrongField,c,1).operation,null);
 const ambiguous=p.replace('Сохрани значение поля open в переменной.','Сохрани значение поля open в переменной. Сохрани значение поля other в переменной.');
 assert.equal(prepareFixedCountContract({...c,prompt:ambiguous,humanRequests:[ambiguous]}),null);
});

test('fixed count compiler is domain-independent and refuses ambiguous or non-count profiles',async()=>{
 const {prepareFixedCountContract,fixedModelSchema,compileFixedTechnical,validateFixedCount}=await import('../src/services/ai-workspace-sectional-policy');
 const prompt='Создай и запусти комплексный сценарий. Проверь API '+origin+'/api/rooms: HTTP 200, total = 7, available = true. Сохрани значение поля total в переменной. Через SQL подключение «Комнаты только чтение» получи число строк таблицы rooms и сравни его со значением переменной из API. Передай сохранённую переменную из API в SQL. Объедини проверки в один набор, запусти по порядку.';
 const c={...ctx,prompt,humanRequests:[prompt],connectionNames:{db:'Комнаты только чтение'}};
 const contract=prepareFixedCountContract(c);assert(contract);assert.deepEqual(contract.order,['http','sql']);
 const model=fixedModelSchema.parse({sections:[
  {id:'http',name:'Rooms API',browser:[],http:{url:origin+'/api/rooms',method:'GET',status:200,fields:[{field:'total',value:7},{field:'available',value:true}]},sql:null},
  {id:'sql',name:'Rooms DB',browser:[],http:null,sql:{table:'rooms',operation:'COUNT_ALL',expectedSource:'API_CAPTURE'}}],explanation:'Compare actual count'});
 const validated=validateFixedCount(contract,compileFixedTechnical(contract,model),c,1);assert.equal(validated.draft.phase,'READY',JSON.stringify(validated.draft));
 assert.equal(validated.operation?.checks[1].steps[0].sql,'SELECT COUNT(*) AS count FROM rooms');
 assert.equal(validated.operation?.checks[0].steps[0].http?.capture?.[0].path,'$.total');
 for(const p of [prompt.replace('Проверь API','Проверь POST API'),prompt.replace('таблицы rooms','таблицы rooms со статусом OPEN'),prompt.replace('Сохрани значение поля total','Сохрани значение поля available'),prompt.replace('таблицы rooms','таблицы rooms и таблицы other')]){
  assert.equal(prepareFixedCountContract({...c,prompt:p,humanRequests:[p]}),null);
 }
});
