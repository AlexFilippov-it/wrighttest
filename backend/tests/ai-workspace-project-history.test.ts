import {test} from 'node:test';
import assert from 'node:assert/strict';
import {historyDayStart,localHistoryDate,nextHistoryDay,normalizeHistoryQuery,historyWhere,historyOrder,isProjectHistoryRequest} from '../src/services/ai-workspace-project-history';

test('history only for explicit read requests or a history follow-up, not a Run Check',()=>{
 for(const text of ['Покажи историю запусков по этому тесту','Покажи 3 последних запуска','Выведи результаты запусков за вчера','Show run history'])assert(isProjectHistoryRequest(text),text);
 for(const text of ['Run Check','Запусти проверку','Создай тест с историей запусков','Добавь шаг'])assert(!isProjectHistoryRequest(text),text);
 assert(isProjectHistoryRequest('По возрастанию',true));assert(!isProjectHistoryRequest('По возрастанию',false));
});
test('calendar bounds use inclusive local dates and the real timezone, including DST',()=>{
 assert.equal(historyDayStart('2026-12-25','Europe/Moscow').toISOString(),'2026-12-24T21:00:00.000Z');
 assert.equal(historyDayStart('2026-03-08','America/New_York').toISOString(),'2026-03-08T05:00:00.000Z');
 assert.equal(historyDayStart('2026-03-09','America/New_York').toISOString(),'2026-03-09T04:00:00.000Z');
 assert.equal(localHistoryDate(new Date('2026-12-24T21:00:00Z'),'Europe/Moscow'),'2026-12-25');
 assert.equal(nextHistoryDay('2026-12-31'),'2027-01-01');
 assert.throws(()=>historyDayStart('2026-02-30','UTC'));
});
test('history is scoped to project and Check, snapshot cutoff, dates and deterministic sort',()=>{
 const q=normalizeHistoryQuery({intent:'HISTORY',from:'2026-12-23',through:'2026-12-24',sort:'OLDEST',status:'FAILED',limit:null,question:null},'check123','Europe/Moscow',new Date('2026-12-25T09:00:00Z'));
 const where=historyWhere(q,'project123');assert.deepEqual(where,{testId:'check123',test:{projectId:'project123'},status:'FAILED',startedAt:{gte:new Date('2026-12-22T21:00:00Z'),lt:new Date('2026-12-24T21:00:00Z'),lte:new Date('2026-12-25T09:00:00Z')}});
 assert.deepEqual(historyOrder(q),[{startedAt:'asc'},{id:'asc'}]);
 assert.deepEqual(historyOrder({...q,sort:'SLOWEST'}),[{durationMs:{sort:'desc',nulls:'last'}},{startedAt:'desc'},{id:'desc'}]);
 assert.throws(()=>normalizeHistoryQuery({intent:'HISTORY',from:'2026-12-25',through:'2026-12-24',sort:'NEWEST',status:'ALL',limit:10,question:null},'check123','UTC',new Date()));
});
