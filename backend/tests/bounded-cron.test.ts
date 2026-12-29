import test from 'node:test';
import assert from 'node:assert/strict';
import {isBoundedCron} from '../src/utils/bounded-cron';
import {CronExpressionParser} from 'cron-parser';

test('valid five and six field schedules still work', () => {
  for(const expression of ['0 9 * * MON-FRI','*/15 * * * *','0 */5 * * * *','0 0 1 JAN *']) assert.equal(isBoundedCron(expression),true,expression);
  assert.equal(CronExpressionParser.parse('0 9 * * *',{currentDate:new Date('2026-12-29T05:00:00Z'),tz:'Europe/Moscow'}).next().toDate().toISOString(),'2026-12-29T06:00:00.000Z');
});
test('large attacker controlled cron ranges rejected before expansion',()=>{
  for(const expression of ['1-999999999 * * * *','*/999999999 * * * *','0-999999 * * * *','0,'+'1,'.repeat(300)+'2 * * * *','1-366 * * * *']) assert.equal(isBoundedCron(expression),false,expression.slice(0,40));
});
