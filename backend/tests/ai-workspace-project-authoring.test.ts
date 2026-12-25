import {test} from 'node:test';
import assert from 'node:assert/strict';
import {completeBrowserCreateRequest,makeProjectDraft,parseProjectCreate,resolveRelativeProjectDraft,safeRelativePath,validateProjectDraft} from '../src/services/ai-workspace-project-authoring';
import {genericAuthoredLocatorsGrounded,genericSafeLocator,genericWorkflowSchema} from '../src/services/ai-workspace-generic-policy';

const prompt='Создай первый тест: открой главную страницу, найди поле поиска с текстом «Название или задача», введи apirouter и нажми Enter. Ожидаю переход на /apps?search=apirouter';
const selector='input[placeholder="Название или задача"]';
const steps=[{action:'goto',value:'/'},{action:'waitForSelector',selector},{action:'fill',selector,value:'apirouter'},{action:'press',selector,value:'Enter'},{action:'assertURL',expected:'/apps?search=apirouter',options:{exact:true}}];

test('complete relative browser request compiles to native unbound draft, no environment guessed',()=>{
 assert(completeBrowserCreateRequest(prompt));
 const op=parseProjectCreate({name:'Search',url:'about:blank',stepsJson:JSON.stringify(steps),answer:'Prepared'});
 const draft=makeProjectDraft(op,[prompt]);assert.equal(draft.url,'about:blank');assert.deepEqual(draft.steps,steps);
 const bound=resolveRelativeProjectDraft(draft,'https://own.example.com/staging');
 assert.equal(bound.url,'https://own.example.com/');assert.equal(bound.steps[0].value,'https://own.example.com/');
 assert.equal(bound.steps[4].expected,'https://own.example.com/apps?search=apirouter');assert.equal(draft.steps[4].expected,'/apps?search=apirouter');
});
test('literal placeholder labels (including Unicode) are grounded, not arbitrary CSS',()=>{
 assert(genericSafeLocator(selector));assert(genericAuthoredLocatorsGrounded([{action:'fill',selector,value:'apirouter'}],[prompt]));
 assert(!genericAuthoredLocatorsGrounded([{action:'fill',selector:'input[placeholder="Другой текст"]',value:'apirouter'}],[prompt]));
 assert(!genericSafeLocator('input[placeholder="Название или задача"] >> xpath=//*'));
 assert(!genericSafeLocator('input[placeholder="unsafe;label"]'));
});
test('cannot bypass origin boundary or omit exact expected URL/Enter from complete project draft',()=>{
 for(const bad of ['//example.com/path','/\\evil.com','https://unrequested.example.com/','/a#frag'])assert.equal(safeRelativePath(bad),null);
 const op=parseProjectCreate({name:'Search',url:'about:blank',stepsJson:JSON.stringify(steps),answer:'Prepared'});
 const draft=makeProjectDraft(op,[prompt]);
 assert.throws(()=>validateProjectDraft({...draft,steps:draft.steps.filter(s=>s.action!=='assertURL')},[prompt]));
 assert.throws(()=>validateProjectDraft({...draft,steps:draft.steps.filter(s=>s.action!=='press')},[prompt]));
 assert.throws(()=>validateProjectDraft({...draft,steps:draft.steps.map(s=>s.action==='goto'?{...s,value:'//evil.example.com'}:s)},[prompt]));
 assert.throws(()=>resolveRelativeProjectDraft(draft,'https://user:pass@example.com/'));
});
test('typed handoff accepts only exact Check identifier, no arbitrary runner options',()=>{
 assert(genericWorkflowSchema.safeParse({kind:'GENERIC',targetCheckId:'check123'}).success);
 assert(!genericWorkflowSchema.safeParse({kind:'GENERIC',targetCheckId:'../../other'}).success);
 assert(!genericWorkflowSchema.safeParse({kind:'GENERIC',targetCheckId:'check123',allowNetwork:true}).success);
});

import type {Test} from '@prisma/client';
import {parseProjectOperation,draftAssertionUrl,safeRelativeAssertionPath,ProjectDraftValidationError} from '../src/services/ai-workspace-project-authoring';
import {draftUrl} from '../src/services/ai-workspace-interactive-policy';

const existing={
 id:'check123',projectId:'project123',environmentId:null,useProjectAuthentication:false,
 name:'Synthetic search',url:'https://example.test/',steps:[
   {action:'goto',value:'https://example.test/'},
   {action:'assertURL',expected:'https://example.test/apps?search=apirouter',options:{exact:true}}
 ],testData:[],device:null,createdAt:new Date('2026-12-25T09:00:00Z'),updatedAt:new Date('2026-12-25T09:00:00Z')
} as Test;
const initial='Создай тест https://example.test/ с результатом https://example.test/apps?search=apirouter';
const append='добавь в конец теста следующие шаги, переход на детальную карточку приложения кликом по ссылке Открыть карточку, добавь проверку что ссылка открыть карточку на данной странице одна, после перехода сравни что url равен https://example.test/apps/app потом клик по кнопке Оставить отзыв, проверяем url который должен быть равен https://example.test/apps/app/reviews#write-review и после этого клик по кнопке Оставить отзыв и проверяем что на странице появилось уведомление validation.required тест закончен';
const extension=[
 {action:'assertCount',selector:'role=link[name="Открыть карточку"]',expected:1},
 {action:'click',selector:'role=link[name="Открыть карточку"]'},
 {action:'assertURL',expected:'https://example.test/apps/app'},
 {action:'click',selector:'role=button[name="Оставить отзыв"]'},
 {action:'assertURL',expected:'https://example.test/apps/app/reviews#write-review',options:{exact:true}},
 {action:'click',selector:'role=button[name="Оставить отзыв"]'},
 {action:'assertVisible',selector:'text="validation.required"'}
];
const plan=(newSteps:unknown[])=>parseProjectOperation(JSON.stringify({kind:'EDIT_DRAFT',checkId:'check123',edits:[{kind:'APPEND',steps:newSteps}]}));
test('exact URL assertion may contain an explicitly supplied fragment; navigation policy unchanged',()=>{
 assert.equal(draftAssertionUrl('https://example.test/apps/app/reviews#write-review'),'https://example.test/apps/app/reviews#write-review');
 assert.throws(()=>draftUrl('https://example.test/apps/app/reviews#write-review'));
 for(const v of ['https://u:pass@example.test/a#hash','javascript:alert(1)','https://example.test/a#{{SECRET}}','https://example.test/a#bad value'])assert.throws(()=>draftAssertionUrl(v));
 assert.equal(safeRelativeAssertionPath('/apps/app/reviews#write-review'),'/apps/app/reviews#write-review');
 assert.equal(safeRelativePath('/apps/app/reviews#write-review'),null);
});
test('real append shape: preserve exact existing steps, count normalization, both URLs and notification',()=>{
 const draft=makeProjectDraft(plan(extension),[initial,append],existing);
 assert.deepEqual(draft.steps.slice(0,2),existing.steps);
 assert.equal(draft.steps.length,9);
 assert.equal(draft.steps[2].expected,'1');
 assert.equal(draft.steps[4].options?.exact,true);
 assert.equal(draft.steps[6].expected,'https://example.test/apps/app/reviews#write-review');
 assert.equal(draft.steps[8].selector,'text="validation.required"');
});
test('a corrected draft still cannot drop the requested URL fragment, count, or use ungrounded selectors',()=>{
 for(const bad of [
   extension.filter(s=>s.expected!=='https://example.test/apps/app/reviews#write-review'),
   extension.map(s=>s.expected==='https://example.test/apps/app/reviews#write-review'?{...s,expected:'https://example.test/apps/app/reviews'}:s),
   extension.filter(s=>s.action!=='assertCount'),
   extension.map(s=>s.action==='click'?{...s,selector:'role=button[name="Новая неизвестная кнопка"]'}:s)
 ])assert.throws(()=>makeProjectDraft(plan(bad),[initial,append],existing),ProjectDraftValidationError);
});
test('relative assertion fragment binds to explicit base URL only, not a navigation exception',()=>{
 const op=parseProjectCreate({name:'Relative',url:'about:blank',answer:'Prepared',stepsJson:JSON.stringify([{action:'goto',value:'/'},{action:'assertURL',expected:'/reviews#write-review'}])});
 const draft=makeProjectDraft(op,['Создай тест, открой главную страницу. Ожидаю переход на /reviews#write-review']);
 assert.equal(resolveRelativeProjectDraft(draft,'https://example.test').steps[1].expected,'https://example.test/reviews#write-review');
});
