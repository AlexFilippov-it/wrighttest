
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {resolve,join} from 'node:path';
import {mkdir,mkdtemp,readFile} from 'node:fs/promises';
import Fastify from 'fastify';
import prisma from '../src/prisma';
import redis from '../src/redis';
import {testQueue} from '../src/queue/queue';
import {startTestWorker,stopTestWorker} from '../src/queue/worker';
import {executionRoutes} from '../src/routes/executions';
import {suiteRoutes} from '../src/routes/suites';
import {runRoutes} from '../src/routes/runs';
import {authenticateExecutionToken} from '../src/services/execution';
import {activateRecurring,recurringPreview,pauseRecurring} from '../src/services/recurring-execution';
import {schedulerService} from '../src/services/scheduler';

test('scoped native CI execution has a durable idempotency key and safe verdict/report', {timeout:90000}, async t=>{
  process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK='1';
  const user=await prisma.user.create({data:{email:'ci-fixture-'+randomUUID()+'@example.test',passwordHash:'synthetic'}});
  const project=await prisma.project.create({data:{name:'Synthetic CI fixture'}});
  const other=await prisma.project.create({data:{name:'Another synthetic project'}});
  let requests=0,writes=0;
  const server=createServer((req,res)=>{requests++;if(req.method==='POST'){writes++;req.resume();req.socket.destroy();return;}res.setHeader('content-type','application/json');res.end(JSON.stringify({ok:true,message:'fixture-private-value-123'}));});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();assert.ok(address&&typeof address!=='string');
  const origin='http://127.0.0.1:'+address.port;
  const env=await prisma.environment.create({data:{projectId:project.id,name:'Synthetic staging',baseUrl:origin}});
  const otherEnv=await prisma.environment.create({data:{projectId:other.id,name:'Other staging'}});
  await prisma.projectMember.create({data:{projectId:project.id,userId:user.id,email:user.email,role:'OWNER'}});
  await prisma.securityConfiguration.create({data:{projectId:project.id,environmentId:env.id,enabled:true,collectTraffic:true,origins:[origin],expiresAt:new Date(Date.now()+3600000),updatedById:user.id,requestBudget:20,projectRequestsPerMinute:60,originRequestsPerMinute:60}});
  const makeCheck=(expected:boolean)=>prisma.test.create({data:{projectId:project.id,environmentId:env.id,name:'Synthetic check',url:origin, useProjectAuthentication:false,steps:[{action:'httpRequest',http:{method:'GET',url:origin+'/health',assertions:[{type:'jsonPathEquals',path:'$.ok',expected}]}}]}});
  const good=await makeCheck(true),bad=await makeCheck(false);
  const app=Fastify();
  app.addHook('preHandler',async(req,reply)=>{
    if(req.headers.authorization){const result=await authenticateExecutionToken(req,req.headers.authorization.replace(/^Bearer /,''));if(result!==200)return reply.code(result).send({error:'denied'});}
    else if(req.headers['x-fixture-user']===user.id)req.user={userId:user.id,email:user.email};
    else return reply.code(401).send();
  });
  await app.register(executionRoutes);await app.register(suiteRoutes);await app.register(runRoutes);app.get('/private-test',async()=>({secret:'must-not-expose'}));
  const apiAddress=await app.listen({host:'127.0.0.1',port:0});
  await startTestWorker();
  t.after(async()=>{
    await app.close();await stopTestWorker();await new Promise<void>(r=>server.close(()=>r()));
    await prisma.executionAudit.deleteMany({where:{projectId:project.id}});
    await prisma.executionInvocation.deleteMany({where:{projectId:project.id}});
    await prisma.project.deleteMany({where:{id:{in:[project.id,other.id]}}});
    await prisma.user.delete({where:{id:user.id}});
  });
  async function mint(targetId:string,kind:'check'|'suite'='check',sideEffects:'READ_ONLY'|'SYNTHETIC_ISOLATED'='READ_ONLY'){
    const r=await app.inject({method:'POST',url:'/projects/'+project.id+'/ci-tokens',headers:{'x-fixture-user':user.id},payload:{projectId:project.id,environmentId:env.id,kind,targetId,name:'fixture',expiresInDays:1,sideEffects}});
    assert.equal(r.statusCode,201,r.body.replace(/wtc_[A-Za-z0-9_-]+/g,'[redacted]'));return r.json() as {id:string;token:string};
  }
  async function trigger(token:string,targetId:string,key:string,kind:'check'|'suite'='check',envId=env.id,ref='main'){
    return app.inject({method:'POST',url:'/v1/executions',headers:{authorization:'Bearer '+token},payload:{projectId:project.id,environmentId:envId,kind,targetId,idempotencyKey:key,metadata:{source:'CI',commit:'aabbccddee',ref}}});
  }
  async function status(token:string,id:string){
    for(let i=0;i<100;i++){const r=await app.inject({method:'GET',url:'/v1/executions/'+id,headers:{authorization:'Bearer '+token}});assert.equal(r.statusCode,200);const v=r.json();if(v.verdict!=='PENDING')return v;await new Promise(r=>setTimeout(r,150));}
    assert.fail('native run did not finish');
  }
  const token=await mint(good.id);
  const prohibited=await app.inject({method:'GET',url:'/private-test',headers:{authorization:'Bearer '+token.token}});assert.equal(prohibited.statusCode,403);
  const denied=await trigger(token.token,good.id,'other-environment-key','check',otherEnv.id);assert.equal(denied.statusCode,403);
  const start=await trigger(token.token,good.id,'fixture-unique-good');assert.equal(start.statusCode,202,start.body);const inv=start.json().executionId;
  const duplicate=await trigger(token.token,good.id,'fixture-unique-good');assert.equal(duplicate.statusCode,200);assert.equal(duplicate.json().executionId,inv);
  const conflict=await trigger(token.token,good.id,'fixture-unique-good','check',env.id,'changed');assert.equal(conflict.statusCode,409);
  const result=await status(token.token,inv);assert.equal(result.verdict,'PASS',JSON.stringify(result));assert.equal(result.counts.passed,1);assert.equal(requests,1);
  const report=await app.inject({method:'GET',url:'/v1/executions/'+inv+'/report',headers:{authorization:'Bearer '+token.token}});assert.equal(report.statusCode,200);assert.match(report.json().files['junit.xml'],/failures="0"/);assert.ok(!report.body.includes('fixture-private-value-123'));assert.ok(!report.body.includes(token.token));assert.equal(requests,1);
  const negative=await mint(bad.id);const unrelated=await app.inject({method:'GET',url:'/v1/executions/'+inv,headers:{authorization:'Bearer '+negative.token}});assert.equal(unrelated.statusCode,404);
  const neg=await trigger(negative.token,bad.id,'fixture-negative');assert.equal(neg.statusCode,202);const failed=await status(negative.token,neg.json().executionId);assert.equal(failed.verdict,'FAIL',JSON.stringify(failed));
  const suite=await prisma.suite.create({data:{projectId:project.id,name:'Mixed synthetic suite',testIds:[good.id,bad.id],executionMode:'SEQUENTIAL',executionConfig:{orderedTestIds:[good.id,bad.id],mappings:[],dataCaseIndexes:{}}}});
  const suiteToken=await mint(suite.id,'suite');const suiteStart=await trigger(suiteToken.token,suite.id,'fixture-suite-key','suite');assert.equal(suiteStart.statusCode,202,suiteStart.body);
  const suiteResult=await status(suiteToken.token,suiteStart.json().executionId);assert.equal(suiteResult.verdict,'FAIL',JSON.stringify(suiteResult));assert.equal(suiteResult.counts.total,2);
  const uiRun=await app.inject({method:'POST',url:'/suites/'+suite.id+'/run',headers:{'x-fixture-user':user.id},payload:{environmentId:env.id}});assert.equal(uiRun.statusCode,202,uiRun.body);
  let uiStatus='RUNNING';for(let i=0;i<100&&uiStatus==='RUNNING';i++){uiStatus=(await prisma.suiteRun.findUniqueOrThrow({where:{id:uiRun.json().suiteRunId}})).status;await new Promise(r=>setTimeout(r,150));}assert.equal(uiStatus,'FAILED','ordinary UI endpoint and CI agree');
  const writeCheck=await prisma.test.create({data:{projectId:project.id,environmentId:env.id,name:'Synthetic write outcome unknown',url:origin,useProjectAuthentication:false,steps:[{action:'httpRequest',http:{method:'POST',url:origin+'/test-order',followRedirects:false,assertions:[{type:'statusEquals',expected:200}]}}]}});
  const writeToken=await mint(writeCheck.id,'check','SYNTHETIC_ISOLATED');const writeStart=await trigger(writeToken.token,writeCheck.id,'one-write-invocation');assert.equal(writeStart.statusCode,202,writeStart.body);const writeResult=await status(writeToken.token,writeStart.json().executionId);assert.equal(writeResult.verdict,'ERROR');assert.equal(writes,1);
  const sameWrite=await trigger(writeToken.token,writeCheck.id,'one-write-invocation');assert.equal(sameWrite.statusCode,200);assert.equal(sameWrite.json().executionId,writeStart.json().executionId);assert.equal(writes,1);
  const blockedNext=await trigger(writeToken.token,writeCheck.id,'next-write-invocation');assert.equal(blockedNext.statusCode,409,blockedNext.body);assert.equal(writes,1);
  // Simulate process loss after a native job was claimed, then restart the real worker.
  await stopTestWorker();const beforeRestart=requests;const lost=await trigger(token.token,good.id,'worker-lost-result');assert.equal(lost.statusCode,202);await prisma.testRun.update({where:{id:lost.json().runId},data:{status:'RUNNING'}});await startTestWorker();const lostResult=await status(token.token,lost.json().executionId);assert.equal(lostResult.verdict,'ERROR');assert.equal(requests,beforeRestart);
  await stopTestWorker();const beforeCancel=requests;const queued=await trigger(token.token,good.id,'queued-cancel-fixture');assert.equal(queued.statusCode,202);const cancelled=await app.inject({method:'POST',url:'/v1/executions/'+queued.json().executionId+'/cancel',headers:{authorization:'Bearer '+token.token}});assert.equal(cancelled.statusCode,200);await startTestWorker();const cancelledResult=await status(token.token,queued.json().executionId);assert.equal(cancelledResult.verdict,'ERROR');assert.equal(requests,beforeCancel);
  console.log('UI/CI verdict agrees; uncertain external POST executed once; worker restart and pending cancellation did not replay.');
  if(process.env.WT06_CLI_ACCEPTANCE==='1'){
    const root=resolve(__dirname,'../../output/v060-acceptance');await mkdir(root,{recursive:true});
    const evidence=await mkdtemp(join(root,'run-'));
    const bin=resolve(__dirname,'../../cli/dist/index.js');
    async function cli(secret:string,args:string[]){try{const r=await promisify(execFile)(process.execPath,[bin,...args,'--allow-http-loopback','--json'],{env:{...process.env,WRIGHTTEST_URL:apiAddress,WRIGHTTEST_TOKEN:secret},timeout:30000});return {code:0,stdout:r.stdout};}catch(e){const err=e as {code:number;stdout:string};return {code:err.code,stdout:err.stdout};}}
    const runArgs=(target:string,dir:string,key:string)=>['run','check','--project',project.id,'--environment',env.id,'--check',target,'--idempotency-key',key,'--report-dir',dir];
    const cp=await cli(token.token,runArgs(good.id,join(evidence,'pass'),'cli-fixture-pass'));assert.equal(cp.code,0);assert.equal(JSON.parse(cp.stdout).verdict,'PASS');
    const cf=await cli(negative.token,runArgs(bad.id,join(evidence,'fail'),'cli-fixture-fail'));assert.equal(cf.code,1);assert.equal(JSON.parse(cf.stdout).verdict,'FAIL');
    const recovered=await cli(token.token,['status','--run',JSON.parse(cp.stdout).executionId]);assert.equal(recovered.code,0);
    const exported=await cli(token.token,['report','--run',JSON.parse(cp.stdout).executionId,'--output',join(evidence,'repeat')]);assert.equal(exported.code,0);
    const original=JSON.parse(await readFile(join(evidence,'pass','summary.json'),'utf8'));
    const again=JSON.parse(await readFile(join(evidence,'repeat','summary.json'),'utf8'));assert.deepEqual(original,again);
    const denied=await cli(token.token,runArgs(bad.id,join(evidence,'denied'),'cli-fixture-denied'));assert.equal(denied.code,2);
    console.log('CLI exits PASS=0 / FAIL=1 / scope denial=2; evidence='+evidence);
  }
  if(process.env.WT06_RECURRING_ACCEPTANCE==='1'){
    process.env.WRIGHTTEST_RECURRING_TEST_SECONDS='1';
    const repeatSuite=await prisma.suite.create({data:{projectId:project.id,name:'Read-only recurring',testIds:[good.id],executionMode:'SEQUENTIAL',executionConfig:{orderedTestIds:[good.id],mappings:[],dataCaseIndexes:{}}}});
    const draft=await prisma.schedule.create({data:{projectId:project.id,environmentId:env.id,suiteId:repeatSuite.id,name:'Recurring fixture',cron:'*/2 * * * * *',timezone:'UTC',enabled:false,workspaceActivation:{kind:'RECURRING_EXECUTION_DRAFT'}}});
    const preview=await recurringPreview(draft.id,user.id);assert.ok('version' in preview&&preview.version);
    const active=await activateRecurring(draft.id,user.id,preview.version!);schedulerService.register(active);
    try{
      for(let i=0;i<75;i++){if(await prisma.suiteRun.count({where:{scheduleId:draft.id,status:'PASSED'}})>=2)break;await new Promise(r=>setTimeout(r,200));}
      assert.ok(await prisma.suiteRun.count({where:{scheduleId:draft.id,status:'PASSED'}})>=2,'two native recurrence ticks');
      await pauseRecurring(draft.id,user.id);schedulerService.unregister(draft.id);
      const count=await prisma.suiteRun.count({where:{scheduleId:draft.id}});await new Promise(r=>setTimeout(r,2500));assert.equal(await prisma.suiteRun.count({where:{scheduleId:draft.id}}),count);
      console.log('Recurring: '+count+' actual scheduled native SuiteRuns, pause stable; no AI provider configured.');
    }finally{schedulerService.unregister(draft.id);}
  }
  await prisma.test.update({where:{id:good.id},data:{name:'Changed revision'}});
  const stale=await trigger(token.token,good.id,'fixture-changed-revision');assert.equal(stale.statusCode,409,stale.body);
  const revoke=await app.inject({method:'DELETE',url:'/projects/'+project.id+'/ci-tokens/'+token.id,headers:{'x-fixture-user':user.id}});assert.equal(revoke.statusCode,204);
  const revoked=await trigger(token.token,good.id,'fixture-revoked');assert.equal(revoked.statusCode,401);
});
test.after(async()=>{await testQueue.close();redis.disconnect();await prisma.$disconnect();});
