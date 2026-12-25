import {test} from 'node:test';
import assert from 'node:assert/strict';
import {workspaceJobSchema,workspacePlanVersion} from '../src/services/ai-workspace-policy';
import {normalizeShopTask,shopPlan,shopChecks,shopSuiteConfig,shopCron,exactShopCheck,shopOrderId} from '../src/services/ai-workspace-shop';
import prisma from '../src/prisma';
import redis from '../src/redis';
import {testQueue} from '../src/queue/queue';

test.after(async()=>{
 await testQueue.close();
 redis.disconnect();
 await prisma.$disconnect();
});
const origin='http://127.0.0.1:49123';
process.env.NODE_ENV='test';
process.env.WRIGHTTEST_DATABASE_TEST_MODE='1';
process.env.WRIGHTTEST_AI_WORKSPACE_SHOP_ORIGIN=origin;
process.env.WRIGHTTEST_AI_WORKSPACE_SHOP_DB_HOST='127.0.0.1';
process.env.WRIGHTTEST_AI_WORKSPACE_SHOP_DB_PORT='49124';
process.env.WRIGHTTEST_AI_WORKSPACE_SHOP_DB_NAME='shop';
const fixture=()=>workspaceJobSchema.parse({prompt:'Создай тестовый заказ, проверь цену 3200 рублей, каждый день в 09:00',workflow:{kind:'SHOP_CHECKOUT',connectionId:'db01',dailyTime:'09:00',timezone:'Europe/Moscow'},
 targetUrl:origin+'/workspace/shop',language:'ru',providerId:'provider01',providerRevision:1,confirmedContext:true});
test('checkout policy refuses conflicting amount, time, URL, payment, and nonfixture targets',()=>{
 const valid=fixture();assert.equal(normalizeShopTask(valid).expectedStatus,200);
 for(const prompt of ['Заказ 32000 рублей в 09:00','Заказ 3200,50 рублей в 09:00','Заказ 3200 рублей в 10:00','Заказ 3200 рублей, оплата payment','Заказ 3200 рублей http://127.0.0.1:49200/workspace/shop'])
  assert.throws(()=>normalizeShopTask({...valid,prompt}));
 assert.throws(()=>normalizeShopTask({...valid,targetUrl:origin+'/other'}));
});
test('deterministic approved plan fixes four checks, string capture/mapping, exact assertions and schedule timezone',()=>{
 const input=fixture(),plan=shopPlan(input.targetUrl!,input.workflow! as Parameters<typeof shopPlan>[1],'2026-12-24T00:00:00.000Z',5000,'ru','Тест');
 const checks=shopChecks({projectId:'p1',environmentId:'e1'},plan);
 assert.equal(checks.length,4);assert.equal(checks[0].steps.filter(x=>x.action==='click'&&x.selector==='#place-order').length,1);
 assert.equal(checks[0].steps.find(x=>x.action==='captureValue')?.saveAs,'ORDER_ID');
 assert.equal(checks[2].steps[0].http?.url,origin+'/workspace/api/orders/{{ORDER_ID}}');
 assert.deepEqual(checks[2].steps[0].http?.assertions?.find(x=>x.type==='jsonPathEquals'&&x.path==='$.id'),{type:'jsonPathEquals',path:'$.id',expected:'{{ORDER_ID}}'});
 assert.equal(checks[2].steps[0].http?.followRedirects,false);
 for(const step of checks[3].steps){assert.match(step.sql!,/^SELECT /);assert.deepEqual(step.parameters,{order_id:'{{ORDER_ID}}'});}
 assert.equal(shopSuiteConfig(['b','p','o','sql']).mappings[0].expectedType,'string');
 assert.equal(shopCron(plan),'0 9 * * *');
 const version=workspacePlanVersion('task',1,'prov',1,plan);
 assert.notEqual(version,workspacePlanVersion('task',1,'prov',1,{...plan,workflow:{...plan.workflow,dailyTime:'10:00'}}));
 const stored={...checks[0],id:'b',device:null,createdAt:new Date(),updatedAt:new Date()} as any;
 assert.ok(exactShopCheck(stored,checks[0]));
 assert.ok(!exactShopCheck({...stored,steps:[...stored.steps,{action:'click',selector:'#payment'}]},checks[0]));
 for(const invalid of ['0','123abc','1/../../',1,'9'.repeat(12)])assert.ok(!shopOrderId(invalid));
});

test('followup plans reuse the successful source Suite without duplicate objects or implicit execution',async()=>{
 const {makeShopFollowupPlan,normalizeShopFollowup}=await import('../src/services/ai-workspace-shop');
 const original=fixture(),base=shopPlan(original.targetUrl!,original.workflow! as Parameters<typeof shopPlan>[1],'2026-12-24T00:00:00.000Z',5000,'ru','Тест');
 const rerun={kind:'SHOP_RERUN' as const,sourceTaskId:'task01'};
 assert.equal(normalizeShopFollowup({...original,prompt:'Запусти созданный сценарий ещё раз',workflow:rerun},base.targetUrl).expectedStatus,200);
 assert.throws(()=>normalizeShopFollowup({...original,prompt:'Запусти сценарий 2 раза',workflow:rerun},base.targetUrl));
 const hash=workspacePlanVersion('task01',1,'prov',1,base);
 const again=makeShopFollowupPlan(base,rerun,hash,'suite01',['b','p','o','sql'],null,'ru');
 assert.deepEqual(again.steps.map(x=>x.kind),['RUN_SUITE','PASSIVE_ANALYSIS','REPORT']);
 assert.deepEqual(shopChecks({projectId:'p1',environmentId:'e1'},again),shopChecks({projectId:'p1',environmentId:'e1'},base));
 const schedule={id:'schedule01',workspaceTaskRef:'task01',cron:'0 9 * * *'} as any;
 const reschedule={kind:'SHOP_RESCHEDULE' as const,sourceTaskId:'task01',dailyTime:'10:00',timezone:'Europe/Moscow' as const};
 assert.equal(normalizeShopFollowup({...original,prompt:'Измени время ежедневного запуска на 10:00',workflow:reschedule},base.targetUrl).expectedStatus,200);
 assert.throws(()=>normalizeShopFollowup({...original,prompt:'Измени расписание на 11:00',workflow:reschedule},base.targetUrl));
 const change=makeShopFollowupPlan(base,reschedule,hash,'suite01',['b','p','o','sql'],schedule,'ru');
 assert.deepEqual(change.steps.map(x=>x.kind),['UPDATE_SCHEDULE','REPORT']);
 assert.equal(shopCron(change),'0 10 * * *');
 assert.notEqual(workspacePlanVersion('next',1,'prov',1,change),workspacePlanVersion('next',1,'prov',1,{...change,workflow:{...change.workflow,previousCron:'0 8 * * *'}} as any));
});
