import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceClientRequestId, workspaceDailyTime, workspaceErrorCode, workspaceFollowupKind, workspaceShopSources, workspaceLooksLikeCheckout, workspaceProvider, workspaceTaskActive, workspaceTaskLinks, workspaceTaskPolling, type WorkspaceContext, type WorkspaceSessionDetail, type WorkspaceTask } from '../src/utils/ai-workspace';

const sampleProvider = { id: 'one', name: 'Local', baseUrl: 'http://127.0.0.1:1234/v1', model: 'test', revision: 1, timeoutMs: 1000, maxTokens: 2000 };
const context = { provider: sampleProvider, providers: [{ ...sampleProvider, id: 'two' }], scope: { active: true, origins: ['http://127.0.0.1'] }, canManage: true, projectId: 'p', environmentId: 'e' } satisfies WorkspaceContext;

test('dialog provider inherits explicitly and never falls back from an unavailable override', () => {
  assert.equal(workspaceProvider(context, null)?.id, 'one');
  assert.equal(workspaceProvider(context, 'two')?.id, 'two');
  assert.equal(workspaceProvider(context, 'deleted'), null);
});
test('task recovery polls executing work but not awaiting consent or already finished tasks', () => {
  assert.equal(workspaceTaskActive('AWAITING_CONFIRMATION'), true);
  assert.equal(workspaceTaskPolling('AWAITING_CONFIRMATION'), false);
  assert.equal(workspaceTaskPolling('PLANNING'), true);
  assert.equal(workspaceTaskPolling('WAITING_RUN'), true);
  assert.equal(workspaceTaskPolling('RUNNING'), true);
  for (const status of ['SUCCEEDED', 'FAILED', 'PARTIAL', 'CANCELLED'] as const) {
    assert.equal(workspaceTaskPolling(status), false);
    assert.equal(workspaceTaskActive(status), false);
  }
});
test('result links use local routes and preserve environment scope; mismatched report scope is not linked', () => {
  const task = { checkId: 'check/one', runId: 'run one', report: null } as WorkspaceTask;
  assert.deepEqual(workspaceTaskLinks(task, 'p/one', 'env one'), {
    check: '/tests/check%2Fone/edit', run: '/runs/run%20one', security: '/projects/p%2Fone/security?environmentId=env%20one'
  });
  const mismatched = { ...task, report: { links: { projectId: 'foreign', environmentId: 'other', checkId: 'foreign-check', runId: 'foreign-run' } } } as WorkspaceTask;
  assert.deepEqual(workspaceTaskLinks(mismatched, 'p', 'e'), { security: '/projects/p/security?environmentId=e' });
});
test('client request ID is a random RFC4122 UUID', () => {
  const first = workspaceClientRequestId();
  assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(first, workspaceClientRequestId());
});

test('checkout suggestion is limited to order intent, the known price and a unique time', () => {
  assert.equal(workspaceLooksLikeCheckout('Оформи тестовый заказ, проверь корзину 3200 рублей, запуск в 09:00'), true);
  assert.equal(workspaceLooksLikeCheckout('Checkout order with 3 200 rubles daily at 09:00'), true);
  assert.equal(workspaceLooksLikeCheckout('Проверь HTTP 200 в 09:00'), false);
  assert.equal(workspaceLooksLikeCheckout('Заказ и корзина 5000 рублей в 09:00'), false);
  assert.equal(workspaceLooksLikeCheckout('Заказ и корзина 3200 рублей в 09:00 или 10:00'), false);
  assert.equal(workspaceDailyTime('Проверка 09:00'), '09:00');
});
test('multi-check results link only to locally scoped known objects', () => {
  const task = { checkId: null, runId: null, report: {
    links: { projectId: 'p', environmentId: 'e', suiteId: 's', suiteRunId: 'sr', scheduleId: 'sc' },
    checks: [{ checkId: 'b', name: 'Browser', runId: 'r' }]
  } } as WorkspaceTask;
  assert.deepEqual(workspaceTaskLinks(task, 'p', 'e'), {
    suite: '/projects/p/suites?suiteId=s', suiteRun: '/projects/p/suite-runs/sr', schedule: '/schedules/sc/history',
    checks: [{ href: '/tests/b/edit', label: 'Browser' }], runs: [{ href: '/runs/r', label: 'Browser' }],
    security: '/projects/p/security?environmentId=e'
  });
  assert.deepEqual(workspaceTaskLinks(task, 'wrong', 'e'), { security: '/projects/wrong/security?environmentId=e' });
});
test('known safer refusal codes are recognized without rendering unknown provider text', () => {
  assert.equal(workspaceErrorCode({ response: { data: { code: 'UNSUPPORTED_TASK' } } }), 'UNSUPPORTED_TASK');
  assert.equal(workspaceErrorCode('UNKNOWN_RESULT'), 'UNKNOWN_RESULT');
  assert.equal(workspaceErrorCode({ response: { data: { code: 'malicious raw message' } } }), undefined);
});

test('follow-up suggestions separate exact repeat and schedule-change intent', () => {
  assert.equal(workspaceFollowupKind('Повторно запусти сценарий проверки магазина'), 'SHOP_RERUN');
  assert.equal(workspaceFollowupKind('Измени время расписания на 10:00'), 'SHOP_RESCHEDULE');
  assert.equal(workspaceFollowupKind('Change existing schedule to 10:00'), 'SHOP_RESCHEDULE');
  assert.equal(workspaceFollowupKind('Проверь HTTP 200 в 09:00'), undefined);
  assert.equal(workspaceFollowupKind('Повтори проверки и измени время расписания на 10:00'), undefined);
});
test('follow-up source must be a successful scoped shop task with four actual passing Runs and an existing schedule', () => {
  const valid = {id:'one',sessionId:'same',status:'SUCCEEDED',planVersion:'version',plan:{workflow:{kind:'SHOP_CHECKOUT'}}, report:{
    functionalStatus:'PASSED',suiteId:'suite',suiteRunId:'run',scheduleId:'schedule',orderId:'TEST-1',
    checks:Array.from({length:4},(_,n)=>({status:'PASSED',runId:String(n)})),links:{projectId:'p',environmentId:'e'}
  }} as WorkspaceTask;
  const foreign={...valid,id:'foreign',sessionId:'other'};
  const incomplete={...valid,id:'incomplete',report:{...valid.report!,checks:[{status:'PASSED',name:'one',checkId:'check',runId:'run'}]}};
  assert.deepEqual(workspaceShopSources([valid,foreign,incomplete],'same','p','e').map(row=>row.id),['one']);
  assert.deepEqual(workspaceShopSources([valid],'same','p','foreign'),[]);
  assert.deepEqual(workspaceShopSources([valid],null,'p','e'),[]);
});

test('generic plan presentation exposes each exact HTTP assertion and capture without inventing results', async () => {
  const { workspaceStepSummary } = await import('../src/utils/ai-workspace');
  const summary = workspaceStepSummary({ action:'httpRequest',http:{method:'GET',url:'http://localhost/api/items',assertions:[{type:'statusEquals',expected:200},{type:'jsonPathEquals',path:'$.count',expected:3}],capture:[{source:'jsonPath',path:'$.id',saveAs:'ITEM_ID'}]}});
  assert.equal(summary.target,'GET http://localhost/api/items');
  assert.deepEqual(summary.assertions,['statusEquals · 200','jsonPathEquals · $.count · 3']);
  assert.deepEqual(summary.captures,['ITEM_ID']);
  assert.deepEqual(workspaceStepSummary({action:'assertText',selector:'#result',expected:'saved'}).expected,'saved');
});
test('generic plan presentation preserves SQL assertions, variables and Shared Block references',async()=>{
 const {workspaceStepSummary}=await import('../src/utils/ai-workspace');
 const sql=workspaceStepSummary({action:'assertDatabaseResult',databaseConnectionId:'db',sql:'SELECT state FROM items WHERE id=:item',assertion:{type:'columnEquals',column:'state',expected:'ready'},saveResultAs:'STATE'});
 assert.equal(sql.target,'db');assert.equal(sql.value,'SELECT state FROM items WHERE id=:item');assert.deepEqual(sql.assertions,['columnEquals · state · ready']);assert.deepEqual(sql.captures,['STATE']);
 assert.equal(workspaceStepSummary({action:'sharedBlockRef',sharedBlockId:'block'}).target,'block');
});
test('diagnosis classification is allow-listed and unknown hypotheses never become established facts',async()=>{
 const {diagnosticCategoryKey}=await import('../src/utils/workspace-diagnostics');
 assert.equal(diagnosticCategoryKey('LOCATOR_CHANGE'),'LOCATOR_CHANGE');
 assert.equal(diagnosticCategoryKey('APPLICATION_DEFECT'),'APPLICATION_DEFECT');
 assert.equal(diagnosticCategoryKey('INVENTED_RESULT'),'INSUFFICIENT_DATA');
});

test('diagnostic locale projection translates only exact known fact and error codes', async () => {
  const { diagnosticFactTextKey, diagnosticErrorTextKey } = await import('../src/utils/workspace-diagnostics');
  assert.equal(diagnosticFactTextKey('SAME_TAG_AND_EXACT_RECORDED_LABEL_UNIQUE'), 'SAME_TAG_AND_EXACT_RECORDED_LABEL_UNIQUE');
  assert.equal(diagnosticFactTextKey('Configured assertion (value omitted)'), 'EXPECTED_VALUE_OMITTED');
  assert.equal(diagnosticErrorTextKey('SELECTOR_MISSING'), 'SELECTOR_MISSING');
  assert.equal(diagnosticFactTextKey('A user-specific expected value'), undefined);
  assert.equal(diagnosticFactTextKey('toString'), undefined);
  assert.equal(diagnosticErrorTextKey('raw provider message'), undefined);
});

test('dialog title is a bounded readable first request, without another model call', async () => {
  const { workspaceDialogTitle } = await import('../src/utils/ai-workspace');
  assert.equal(workspaceDialogTitle('  Проверь\n   календарь  '), 'Проверь календарь');
  assert.equal(Array.from(workspaceDialogTitle('я'.repeat(100))).length, 62);
  const emojiTitle = workspaceDialogTitle('🙂'.repeat(100));
  assert.equal(emojiTitle.endsWith('…'), true);
  assert.equal(emojiTitle.length <= 100, true);
});
test('ordinary functional reports hide passive analysis unless requested or recorded', async () => {
  const { workspaceTaskHasSecurity } = await import('../src/utils/ai-workspace');
  const base = {plan:{operation:{kind:'RUN_CHECK',passive:false}},report:{passiveResults:[],findings:[]}} as unknown as WorkspaceTask;
  assert.equal(workspaceTaskHasSecurity(base), false);
  assert.equal(workspaceTaskHasSecurity({...base,plan:{operation:{kind:'PASSIVE_ANALYSIS'}}} as WorkspaceTask), true);
  assert.equal(workspaceTaskHasSecurity({...base,plan:{operation:{kind:'CREATE_WORKFLOW',passive:true}}} as WorkspaceTask), true);
  assert.equal(workspaceTaskHasSecurity({...base,report:null}), false);
});

test('a stale session fetch cannot discard a new task or overwrite a later poll state', async () => {
  const { workspaceMergeSession, workspaceLatestTask, workspaceConfirmationStale } = await import('../src/utils/ai-workspace');
  const session = { id:'same', updatedAt:'2026-01-01T00:00:00.001Z' } as WorkspaceSessionDetail['session'];
  const make = (id: string, status:WorkspaceTask['status'], updatedAt='2026-01-01T00:00:00.001Z') => ({ id,sessionId:'same',status,updatedAt } as WorkspaceTask);
  const planning = make('third','PLANNING'), ready = make('third','AWAITING_CONFIRMATION','2026-01-01T00:00:00.002Z');
  assert.equal(workspaceLatestTask(ready,planning),ready);
  assert.equal(workspaceLatestTask(ready,{...planning,updatedAt:ready.updatedAt}),ready);
  const result = workspaceMergeSession({session,tasks:[make('first','SUCCEEDED'),ready]},{session,tasks:[make('first','SUCCEEDED')]});
  assert.equal(result.tasks.find(t=>t.id==='third'),ready);
  assert.equal(workspaceLatestTask(make('third','RUNNING'),make('third','WAITING_RUN')).status,'WAITING_RUN');
  assert.equal(workspaceLatestTask(make('third','SUCCEEDED'),make('third','WAITING_RUN')).status,'SUCCEEDED');
  assert.equal(workspaceConfirmationStale('CONTEXT_CHANGED'),true);
  assert.equal(workspaceConfirmationStale('BUSY'),false);
});


test('a successful clarification turn is not successful completion of the requested check', async () => {
  const {workspaceTaskNeedsClarification}=await import('../src/utils/ai-workspace');
  const clarification={status:'SUCCEEDED',plan:{operation:{kind:'CLARIFY'}}} as WorkspaceTask;
  assert.equal(workspaceTaskNeedsClarification(clarification),true);
  assert.equal(workspaceTaskNeedsClarification({...clarification,status:'FAILED'}),false);
  assert.equal(workspaceTaskNeedsClarification({...clarification,plan:{operation:{kind:'CREATE_CHECK'}}} as WorkspaceTask),false);
});

test('structured planning can confirm only complete validated requirements in the immutable plan', async () => {
  const {readWorkspacePlanningDraft,workspaceDraftComplete,workspaceCanConfirmPlan}=await import('../src/utils/workspace-planning');
  const draft={version:1,phase:'READY',attempts:2,requirements:[{id:'r1',kind:'HTTP_ASSERTION',quote:'status 200',description:'Status 200',sectionId:'http',status:'COVERED'}],sections:[{id:'http',kind:'HTTP',title:'API',status:'VALID',reasonCodes:[],requirementIds:['r1']}],reasonCodes:[]} as const;
  const ready=readWorkspacePlanningDraft(draft)!;
  assert.equal(workspaceDraftComplete(ready),true);
  const task={status:'AWAITING_CONFIRMATION',planVersion:'version',planningDraft:ready,plan:{operation:{kind:'CREATE_WORKFLOW'},details:{planningDraft:ready}}} as WorkspaceTask;
  assert.equal(workspaceCanConfirmPlan(task),true);
  assert.equal(workspaceCanConfirmPlan({...task,status:'PLANNING'}),false);
  assert.equal(workspaceCanConfirmPlan({...task,plan:{...task.plan!,details:{}}}),false);
  assert.equal(workspaceCanConfirmPlan({...task,planningDraft:{...ready,phase:'REPAIRING'}}),false);
  assert.equal(workspaceCanConfirmPlan({...task,plan:{...task.plan!,details:{planningDraft:{...ready,phase:'BLOCKED',question:'Which status?'}}}}),false);
  assert.equal(workspaceCanConfirmPlan({...task,plan:{...task.plan!,details:{planningDraft:{...ready,sections:[{...ready.sections[0],status:'ERROR'}]}}}}),false);
  assert.equal(workspaceDraftComplete({...ready,requirements:[{...ready.requirements[0],status:'UNMET'}]}),false);
  assert.equal(workspaceDraftComplete({...ready,sections:[{...ready.sections[0],requirementIds:[]}]}),false);
  assert.equal(readWorkspacePlanningDraft({...draft,sections:[{...draft.sections[0],reasonCodes:['raw error token string']}]}),undefined);
});

test('schedule one-shot preview is bound to the exact schedule, valid deadline and complete target list', async()=>{
  const {workspaceSchedulePreviewReady,workspaceScheduleError}=await import('../src/utils/workspace-schedule');
  const tick=Date.parse('2026-01-01T10:01:00Z'),now=tick-30000;
  const preview={scheduleId:'exact',version:'a'.repeat(64),cron:'* * * * *',timezone:'UTC',nextRunAt:new Date(tick).toISOString(),expiresAt:new Date(tick+20000).toISOString(),scopeRevision:1,checks:[{id:'check',name:'API'}],oneShot:true as const};
  assert.equal(workspaceSchedulePreviewReady(preview,'exact',now),true);
  assert.equal(workspaceSchedulePreviewReady(preview,'foreign',now),false);
  assert.equal(workspaceSchedulePreviewReady(preview,'exact',tick),false);
  assert.equal(workspaceSchedulePreviewReady({...preview,oneShot:false} as unknown as typeof preview,'exact',now),false);
  assert.equal(workspaceSchedulePreviewReady({...preview,checks:[]},'exact',now),false);
  assert.equal(workspaceSchedulePreviewReady({...preview,expiresAt:new Date(tick-1).toISOString()},'exact',now),false);
  assert.equal(workspaceScheduleError({response:{data:{code:'SCOPE_DENIED'}}}),'SCOPE_DENIED');
  assert.equal(workspaceScheduleError({response:{data:{code:'raw provider error'}}}),'WORKSPACE_UNAVAILABLE');
});

test('only a bound unused controlled draft permits time-only editing, never ordinary or denied scope', async()=>{
  const {workspaceScheduleCanEdit}=await import('../src/utils/workspace-schedule');
  const draft={workspaceControlled:true,eligible:false,enabled:false,state:'DRAFT' as const,code:'INVALID_INPUT',cron:'0 9 * * *',timezone:'Europe/Moscow'};
  assert.equal(workspaceScheduleCanEdit(draft),true);
  assert.equal(workspaceScheduleCanEdit({...draft,workspaceControlled:false}),false);
  assert.equal(workspaceScheduleCanEdit({...draft,code:'SCOPE_DENIED'}),false);
  assert.equal(workspaceScheduleCanEdit({...draft,state:'ARMED',enabled:true}),false);
  assert.equal(workspaceScheduleCanEdit({...draft,state:'CONSUMED'}),false);
});
