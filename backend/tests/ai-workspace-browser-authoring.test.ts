import test from 'node:test';
import assert from 'node:assert/strict';
import {scopedBrowserCreateIntent,scopedBrowserCreateOutput,scopedBrowserCreateSchema} from '../src/services/ai-workspace-browser-authoring';
import { parseGenericModelOutput } from '../src/services/ai-workspace-generic-policy';
const empty={selector:null,value:null,expected:null,elementText:null,elementTag:null,captureSource:null,attributeName:null,saveAs:null,secret:null,replace:null,options:null};
const target='https://fixture.example.test/calendar';
const data={name:'Calendar',url:target,clarification:null,explanation:'Подготовлен Browser Check.',browserRequests:[],steps:[
 {...empty,action:'goto',value:target},{...empty,action:'click',selector:'#calendar-open',elementTag:'button',elementText:'Open calendar'},
 {...empty,action:'assertText',selector:'#status',expected:'READY',options:{exact:true,timeout:null,nth:null}}
]};
const prompt=`Создай и запусти Browser Check Calendar: открой ${target}, нажми Open calendar (button, #calendar-open), проверь #status READY.`;
test('narrow route excludes HTTP SQL existing suite/schedule and edit requests',()=>{
 assert(scopedBrowserCreateIntent(prompt));assert(scopedBrowserCreateIntent('Создай браузерную проверку корзины'));
 for(const request of ['Создай API Check GET /items','Создай HTTP Check и Browser Check','Создай Browser Check и SQL проверку','Создай Browser Check и расписание','Создай Suite из существующих Browser Checks','Добавь шаг в Browser Check','Почему Browser Check упал?'])assert(!scopedBrowserCreateIntent(request),request);
});
test('structured fields preserve exact action, business assertion, and explicitly supplied repair metadata',()=>{
 const raw=scopedBrowserCreateSchema.parse(data),op=parseGenericModelOutput(scopedBrowserCreateOutput(raw,prompt)).operation;
 assert.equal(op.kind,'CREATE_CHECK');if(op.kind!=='CREATE_CHECK')throw Error();assert(op.run);assert.equal(op.steps[1].elementTag,'button');assert.equal(op.steps[1].elementText,'Open calendar');assert.equal(op.steps[2].expected,'READY');assert.deepEqual(op.steps[2].options,{exact:true});
 const bad={...raw,steps:[raw.steps[0],{...raw.steps[1],elementText:'Invented label'},raw.steps[2]]};assert.throws(()=>scopedBrowserCreateOutput(bad,prompt));
 const draft=parseGenericModelOutput(scopedBrowserCreateOutput(raw,prompt.replace('и запусти ','')+' Не запускай.')).operation;assert.equal(draft.kind,'CREATE_DRAFT');
});
test('capture stays typed, POST needs literal method and URL and no inferred network permission',()=>{
 const req='POST https://fixture.example.test/api/order',raw=scopedBrowserCreateSchema.parse({...data,browserRequests:[{method:'POST',url:req.slice(5)}],steps:[...data.steps,{...empty,action:'captureValue',selector:'#order-number',captureSource:'text',saveAs:'ORDER_NUMBER'}]});
 assert.throws(()=>scopedBrowserCreateOutput(raw,prompt));assert.throws(()=>scopedBrowserCreateOutput(raw,prompt+' Не разрешай '+req));
 const op=parseGenericModelOutput(scopedBrowserCreateOutput(raw,prompt+' Разрешён только '+req+'. Сохрани #order-number в ORDER_NUMBER.')).operation;assert.equal(op.kind,'CREATE_CHECK');if(op.kind==='CREATE_CHECK'){assert.deepEqual(op.browserRequests,[{method:'POST',url:req.slice(5)}]);assert.equal(op.steps.at(-1)?.captureSource,'text');assert.equal(op.steps.at(-1)?.saveAs,'ORDER_NUMBER');}
});
