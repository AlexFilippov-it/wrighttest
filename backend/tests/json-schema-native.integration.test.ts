import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, resolve } from 'node:path';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import Fastify from 'fastify';
import prisma from '../src/prisma';
import redis from '../src/redis';
import { testQueue } from '../src/queue/queue';
import { startTestWorker, stopTestWorker } from '../src/queue/worker';
import { executionRoutes } from '../src/routes/executions';
import { authenticateExecutionToken } from '../src/services/execution';
import { StepSchema } from '../src/schemas/test.schema';

test('native CLI JSON Schema PASS, assertion FAIL and validator ERROR agree with JUnit/Allure', {timeout: 75000}, async t => {
  process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK = '1';
  const user = await prisma.user.create({ data: { email: 'schema-fixture-' + randomUUID() + '@example.test', passwordHash:'synthetic' } });
  const project = await prisma.project.create({ data: { name: 'JSON Schema synthetic fixture' } });
  const fixture = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/malformed') res.end('invalid-raw-body-marker');
    else if (req.url === '/timeout') res.end(JSON.stringify('a'.repeat(100)+'!'));
    else res.end(JSON.stringify({ price: req.url === '/wrong' ? 'private-response-price' : 3200 }));
  });
  await new Promise<void>(r => fixture.listen(0, '127.0.0.1', r));
  const addr = fixture.address(); assert.ok(addr && typeof addr !== 'string');
  const origin = 'http://127.0.0.1:' + addr.port;
  const env = await prisma.environment.create({ data:{projectId:project.id,name:'Synthetic staging',baseUrl:origin} });
  await prisma.projectMember.create({ data:{projectId:project.id,userId:user.id,email:user.email,role:'OWNER'} });
  await prisma.securityConfiguration.create({data:{projectId:project.id,environmentId:env.id,enabled:true,collectTraffic:true,origins:[origin],expiresAt:new Date(Date.now()+3600000),updatedById:user.id,requestBudget:20,projectRequestsPerMinute:60,originRequestsPerMinute:60}});
  const app = Fastify();
  const evidenceRoot = process.env.WT07_CONTRACT_EVIDENCE;
  const folder = evidenceRoot ? await (async () => { await mkdir(evidenceRoot, { recursive:true }); return mkdtemp(join(evidenceRoot, 'schema-')); })() : await mkdtemp(join(tmpdir(), 'wt-schema-report-'));
  t.after(async () => {
    await app.close(); await stopTestWorker(); await new Promise<void>(r => fixture.close(()=>r()));
    await prisma.executionAudit.deleteMany({ where:{projectId:project.id} });
    await prisma.executionInvocation.deleteMany({ where:{projectId:project.id} });
    await prisma.project.delete({ where:{id:project.id} }); await prisma.user.delete({ where:{id:user.id} });
    if (!evidenceRoot) await rm(folder, {recursive:true,force:true});
  });
  app.addHook('preHandler', async (req,reply) => {
    if(req.headers.authorization){const result=await authenticateExecutionToken(req,req.headers.authorization.replace(/^Bearer /,''));if(result!==200)return reply.code(result).send({error:'denied'});}
    else if(req.headers['x-fixture-user']===user.id)req.user={userId:user.id,email:user.email};
    else return reply.code(401).send();
  });
  await app.register(executionRoutes); const address = await app.listen({host:'127.0.0.1',port:0}); await startTestWorker();
  const bin=resolve(__dirname, '../../cli/dist/index.js');
  const schema = { type:'object', required:['price'], properties:{price:{type:'number'}}, additionalProperties:false };
  const cases = [
    { name:'ok',expected:0,verdict:'PASS',schema,allure:'passed',junit:'failures="0" errors="0"' },
    { name:'wrong',expected:1,verdict:'FAIL',schema,allure:'failed',junit:'failures="1" errors="0"' },
    { name:'malformed',expected:1,verdict:'FAIL',schema,allure:'failed',junit:'failures="1" errors="0"' },
    { name:'timeout',expected:2,verdict:'ERROR',schema:{ type:'string',pattern:'^(a+)+$' },allure:'broken',junit:'failures="0" errors="1"' }
  ];
  for(const entry of cases){
    const steps = [StepSchema.parse({action:'httpRequest',http:{method:'GET',url:origin+'/'+entry.name,assertions:[{type:'statusEquals',expected:200},{type:'jsonSchema',dialect:'draft-07',schema:entry.schema}]}})];
    const check = await prisma.test.create({data:{projectId:project.id,environmentId:env.id,name:'Schema '+entry.name,url:origin,useProjectAuthentication:false,steps}});
    const token = await app.inject({method:'POST',url:'/projects/'+project.id+'/ci-tokens',headers:{'x-fixture-user':user.id},payload:{projectId:project.id,environmentId:env.id,kind:'check',targetId:check.id,name:'fixture',expiresInDays:1,sideEffects:'READ_ONLY'}});
    assert.equal(token.statusCode,201,'scoped CI token must be issued');
    const dir=join(folder,entry.name); let code=0,stdout='';
    try {const result=await promisify(execFile)(process.execPath,[bin,'run','check','--project',project.id,'--environment',env.id,'--check',check.id,'--idempotency-key','schema-fixture-'+entry.name,'--report-dir',dir,'--allow-http-loopback','--json'],{env:{...process.env,WRIGHTTEST_URL:address,WRIGHTTEST_TOKEN:token.json().token},timeout:35000});stdout=result.stdout;}
    catch(e){const failure=e as {code:number;stdout:string};code=failure.code;stdout=failure.stdout;}
    assert.equal(code,entry.expected,entry.name+' exit code'); const result=JSON.parse(stdout); assert.equal(result.verdict,entry.verdict);
    const xml=await readFile(join(dir,'junit.xml'),'utf8');assert.ok(xml.includes(entry.junit),entry.name+' JUnit counts');
    const names=await readdir(join(dir,'allure-results'));assert.equal(names.length,1);
    const allure=await readFile(join(dir,'allure-results',names[0]),'utf8');assert.equal(JSON.parse(allure).status,entry.allure);
    assert.ok(!xml.includes('private-response-price')&&!allure.includes('private-response-price')&&!stdout.includes('private-response-price'));
    assert.ok(!xml.includes('invalid-raw-body-marker')&&!allure.includes('invalid-raw-body-marker')&&!stdout.includes('invalid-raw-body-marker'));
    const native=await prisma.testRun.findUniqueOrThrow({where:{id:result.runId}});
    if(entry.expected===1)assert.equal(native.failureKind,'ASSERTION');if(entry.expected===2)assert.equal(native.failureKind,'INFRASTRUCTURE');
    console.log('JSON Schema native '+entry.name+' verdict '+result.verdict+' exit '+code+' run '+result.runId);
  }
  if(evidenceRoot)console.log('JSON Schema CI evidence '+folder);
});
test.after(async()=>{await testQueue.close();redis.disconnect();await prisma.$disconnect();});
