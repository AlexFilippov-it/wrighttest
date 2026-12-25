import {test} from 'node:test';
import assert from 'node:assert/strict';
import {genericScheduleActivationSchema,isControlledGenericSchedule,isolatedScheduleFixture,nextOneShotOccurrence,matchesOneShotOccurrence,oneShotRequestKey} from '../src/services/ai-workspace-schedule-policy';

const env={NODE_ENV:'test',WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK:'1',WRIGHTTEST_DATABASE_TEST_MODE:'1',
  WRIGHTTEST_AI_WORKSPACE_SCHEDULE_ORIGIN:'http://127.0.0.1:53210',WRIGHTTEST_AI_WORKSPACE_SCHEDULE_DB_HOST:'127.0.0.1',
  WRIGHTTEST_AI_WORKSPACE_SCHEDULE_DB_PORT:'54321',WRIGHTTEST_AI_WORKSPACE_SCHEDULE_DB_NAME:'fixture_business'};
const hex='f'.repeat(64);
const armed={kind:'GENERIC_ONESHOT',state:'ARMED',version:hex,actorId:'u1',sourcePlanVersion:hex,binding:hex,fixtureDigest:hex,
  scopeRevision:4,cron:'1 17 * * *',timezone:'UTC',nextRunAt:'2026-12-24T17:01:00.000Z',expiresAt:'2026-12-24T17:01:20.000Z'};

test('isolated one-shot fixture requires all test flags and exact explicit loopback origin',()=>{
  const fixture=isolatedScheduleFixture(env)!;
  assert.equal(fixture.origin,env.WRIGHTTEST_AI_WORKSPACE_SCHEDULE_ORIGIN);assert.deepEqual(fixture.db,{host:'127.0.0.1',port:54321,database:'fixture_business'});
  for(const key of ['NODE_ENV','WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK','WRIGHTTEST_DATABASE_TEST_MODE','WRIGHTTEST_AI_WORKSPACE_SCHEDULE_ORIGIN'])assert.equal(isolatedScheduleFixture({...env,[key]:''}),null);
  for(const origin of ['http://localhost:53210','http://127.0.0.1:53210/path','https://127.0.0.1:53210','http://192.168.1.1:53210','http://example.test:53210','http://127.0.0.1'])assert.equal(isolatedScheduleFixture({...env,WRIGHTTEST_AI_WORKSPACE_SCHEDULE_ORIGIN:origin}),null);
  assert.equal(isolatedScheduleFixture({...env,WRIGHTTEST_AI_WORKSPACE_SCHEDULE_DB_HOST:'example.test'})!.db,null);
  assert.notEqual(fixture.digest,isolatedScheduleFixture({...env,WRIGHTTEST_AI_WORKSPACE_SCHEDULE_DB_PORT:'54322'})!.digest);
});
test('activation is restricted to next five-field cron occurrence within ten minutes',()=>{
  const now=new Date('2026-12-24T17:00:15Z');
  assert.deepEqual(nextOneShotOccurrence('1 17 * * *','UTC',now),{nextRunAt:'2026-12-24T17:01:00.000Z',expiresAt:'2026-12-24T17:01:20.000Z'});
  assert.equal(nextOneShotOccurrence('11 17 * * *','UTC',now),null);
  assert.equal(nextOneShotOccurrence('0 1 17 * * *','UTC',now),null);
  assert.equal(nextOneShotOccurrence('1 17 * * *','Unknown/Timezone',now),null);
});
test('durable JSON state round-trip disallows duplicate consumed or revoked tick, stale and late occurrence',()=>{
  const activation=genericScheduleActivationSchema.parse(JSON.parse(JSON.stringify(armed)));
  const slot=new Date(armed.nextRunAt),now=new Date('2026-12-24T17:01:02Z');
  assert.equal(matchesOneShotOccurrence(activation,slot,now),true);
  assert.equal(matchesOneShotOccurrence(activation,slot,new Date('2026-12-24T17:01:21Z')),false);
  assert.equal(matchesOneShotOccurrence(activation,new Date('2026-12-24T17:02:00Z'),now),false);
  assert.equal(matchesOneShotOccurrence(genericScheduleActivationSchema.parse({...armed,state:'CONSUMED',childTaskId:'t1',consumedAt:now.toISOString()}),slot,now),false);
  assert.equal(matchesOneShotOccurrence(genericScheduleActivationSchema.parse({kind:'GENERIC_ONESHOT',state:'REVOKED'}),slot,now),false);
  assert.equal(matchesOneShotOccurrence(genericScheduleActivationSchema.parse({kind:'GENERIC_ONESHOT',state:'DRAFT'}),slot,now),false);
  assert.equal(isControlledGenericSchedule({workspaceActivation:null}),false);
  assert.equal(isControlledGenericSchedule({workspaceActivation:{kind:'GENERIC_ONESHOT',state:'invalid'}}),true); // fail closed; never ordinary fallback
  assert.equal(oneShotRequestKey('s1',armed.nextRunAt),oneShotRequestKey('s1',slot.toISOString()));
  assert.notEqual(oneShotRequestKey('s2',armed.nextRunAt),oneShotRequestKey('s1',slot.toISOString()));
});
