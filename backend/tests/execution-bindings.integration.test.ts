
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import pg from 'pg';
import prisma from '../src/prisma';
import redis from '../src/redis';
import {testQueue} from '../src/queue/queue';
import {startTestWorker,stopTestWorker} from '../src/queue/worker';
import {createExecutionToken,savedScopeSchema,triggerExecution,getInvocation} from '../src/services/execution';
import {getExecutionSummary} from '../src/services/execution-report';
import {saveDatabaseBinding} from '../src/services/database-bindings';
import {encryptDatabasePassword} from '../src/services/database-connections';
test('one Browser → API → SQL Suite uses typed mappings and two environment-specific read-only databases',{timeout:120000},async t=>{
  const rootUrl=new URL(process.env.DATABASE_URL??'');
  assert.ok(['127.0.0.1','localhost'].includes(rootUrl.hostname)&&/^\/wrighttest_(v060|unit_)/.test(rootUrl.pathname),'fixture database only');
  process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK='1';process.env.WRIGHTTEST_DATABASE_TEST_MODE='1';
  const suffix=randomBytes(5).toString('hex'),dbNames=['wt060a_'+suffix,'wt060b_'+suffix],role='wt060r_'+suffix,pass=randomBytes(18).toString('hex');
  const admin=new pg.Client({connectionString:rootUrl.href});await admin.connect();
  const created:string[]=[];
  t.after(async()=>{for(const name of created)await admin.query('DROP DATABASE "'+name+'" WITH (FORCE)').catch(()=>{});await admin.query('DROP ROLE "'+role+'"').catch(()=>{});await admin.end();});
  await admin.query('CREATE ROLE "'+role+'" LOGIN PASSWORD \''+pass+'\' NOSUPERUSER NOCREATEDB NOCREATEROLE');
  for(let i=0;i<2;i++){
    const name=dbNames[i];await admin.query('CREATE DATABASE "'+name+'"');created.push(name);
    const url=new URL(rootUrl);url.pathname='/'+name;const client=new pg.Client({connectionString:url.href});await client.connect();
    try{await client.query('CREATE TABLE fixture (id integer primary key, price integer not null)');await client.query('INSERT INTO fixture VALUES ($1,$2)',[42,15000+i*10000]);await client.query('GRANT CONNECT ON DATABASE "'+name+'" TO "'+role+'"');await client.query('GRANT USAGE ON SCHEMA public TO "'+role+'"');await client.query('GRANT SELECT ON fixture TO "'+role+'"');}finally{await client.end();}
  }
  const server=createServer((req,res)=>{
    const u=new URL(req.url??'/','http://fixture');
    if(u.pathname==='/api'){res.setHeader('content-type','application/json');return res.end(JSON.stringify({id:u.searchParams.get('count')==='1'?42:0}));}
    res.setHeader('content-type','text/html');res.end('<!doctype html><title>Synthetic fixture</title><h1>Fixture</h1><p class="item">One item</p>');
  });
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const a=server.address();assert.ok(a&&typeof a!=='string');const origin='http://127.0.0.1:'+a.port;
  const user=await prisma.user.create({data:{email:'binding-'+suffix+'@example.test',passwordHash:'synthetic'}});
  const project=await prisma.project.create({data:{name:'Binding fixture '+suffix}});
  await prisma.projectMember.create({data:{projectId:project.id,userId:user.id,email:user.email,role:'OWNER'}});
  t.after(async()=>{await stopTestWorker();await new Promise<void>(r=>server.close(()=>r()));await prisma.executionAudit.deleteMany({where:{projectId:project.id}});await prisma.executionInvocation.deleteMany({where:{projectId:project.id}});await prisma.project.delete({where:{id:project.id}});await prisma.user.delete({where:{id:user.id}});});
  const envs=[];
  for(let i=0;i<2;i++){
    const env=await prisma.environment.create({data:{projectId:project.id,name:'Fixture '+i,baseUrl:origin,variables:{EXPECTED_PRICE:String(15000+i*10000)}}});envs.push(env);
    await prisma.securityConfiguration.create({data:{projectId:project.id,environmentId:env.id,enabled:true,collectTraffic:true,origins:[origin],expiresAt:new Date(Date.now()+3600000),updatedById:user.id,requestBudget:40,projectRequestsPerMinute:120,originRequestsPerMinute:60,requestTimeoutMs:10000}});
    const db=await prisma.databaseConnection.create({data:{projectId:project.id,name:'Fixture DB '+i,provider:'POSTGRESQL',host:'127.0.0.1',port:Number(rootUrl.port||5432),database:dbNames[i],username:role,encryptedCredentials:encryptDatabasePassword(pass),ssl:false,accessMode:'READ_ONLY'}});
    await saveDatabaseBinding(project.id,env.id,user.id,{logicalName:'orders-db',connectionId:db.id});
  }
  const rows=await Promise.all([
   prisma.test.create({data:{projectId:project.id,name:'Browser count',url:origin,useProjectAuthentication:false,steps:[{action:'goto',value:origin+'/'},{action:'assertVisible',selector:'.item'},{action:'captureValue',captureSource:'count',selector:'.item',saveAs:'ITEM_COUNT'}]}}),
   prisma.test.create({data:{projectId:project.id,name:'API by count',url:origin,useProjectAuthentication:false,steps:[{action:'httpRequest',http:{method:'GET',url:origin+'/api?count={{ITEM_COUNT}}',assertions:[{type:'jsonPathEquals',path:'$.id',expected:42}],capture:[{source:'jsonPath',path:'$.id',saveAs:'ITEM_ID'}]}}]}}),
   prisma.test.create({data:{projectId:project.id,name:'Database price',url:'about:blank',useProjectAuthentication:false,steps:[{action:'assertDatabaseResult',databaseConnectionName:'orders-db',sql:'SELECT price FROM fixture WHERE id = :id',parameters:{id:'{{ITEM_ID}}'},assertion:{type:'columnEquals',column:'price',expected:'{{EXPECTED_PRICE}}'}}]}})
  ]);
  const [b,api,sql]=rows,ids=rows.map(x=>x.id);
  const suite=await prisma.suite.create({data:{projectId:project.id,name:'Browser API SQL',testIds:ids,executionMode:'SEQUENTIAL',executionConfig:{orderedTestIds:ids,mappings:[
     {sourceTestId:b.id,targetTestId:api.id,outputVariable:'ITEM_COUNT',targetVariable:'ITEM_COUNT',expectedType:'number',required:true},
     {sourceTestId:api.id,targetTestId:sql.id,outputVariable:'ITEM_ID',targetVariable:'ITEM_ID',expectedType:'number',required:true}
  ],dataCaseIndexes:{}}}});
  await startTestWorker();
  for(const env of envs){
    const c=await createExecutionToken(user.id,{projectId:project.id,environmentId:env.id,kind:'suite',targetId:suite.id,sideEffects:'READ_ONLY',browserRequests:[],name:'fixture',expiresInDays:1});
    const row=await prisma.apiToken.findUniqueOrThrow({where:{id:c.id}});const scope=savedScopeSchema.parse(row.ciScope);
    const invocation=await triggerExecution({actorId:user.id,tokenId:row.id,scope},{projectId:project.id,environmentId:env.id,kind:'suite',targetId:suite.id,idempotencyKey:'mixed:'+randomUUID(),metadata:{source:'CLI'}});
    let result=await getExecutionSummary(await getInvocation(invocation.id,undefined,user.id));
    for(let i=0;i<150&&result.verdict==='PENDING';i++){await new Promise(r=>setTimeout(r,200));result=await getExecutionSummary(await getInvocation(invocation.id,undefined,user.id));}
    assert.equal(result.verdict,'PASS',JSON.stringify(result));assert.equal(result.counts.passed,3);
    console.log('Mixed environment '+env.id+' 3/3 PASS, suiteRun '+result.runId);
  }
});
test.after(async()=>{await testQueue.close();redis.disconnect();await prisma.$disconnect();});
