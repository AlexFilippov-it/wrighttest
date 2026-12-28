import '../src/setup-playwright-env';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import http from 'node:http';
function disposable(){
 try{const u=new URL(process.env.DATABASE_URL??'');return process.env.NODE_ENV==='test'&&['localhost','127.0.0.1'].includes(u.hostname)&&/^\/wrighttest_observation_fixture_[A-Za-z0-9]+$/.test(u.pathname)&&process.env.REDIS_HOST==='127.0.0.1'&&Number(process.env.REDIS_PORT)>1024&&process.env.TRACES_DIR?.includes('wt070-observe-')}catch{return false}
}
test('real ordinary Browser Check worker stores only observed GET/POST metadata for completed Run',{skip:!disposable(),timeout:60000},async()=>{
 const {default:prisma}=await import('../src/prisma');
 const {default:redis}=await import('../src/redis');
 const {testQueue}=await import('../src/queue/queue');
 const {startTestWorker,stopTestWorker}=await import('../src/queue/worker');
 const {readBrowserObservations}=await import('../src/services/browser-api-observations');
 const {observationOperations}=await import('../src/services/browser-api-observation-import');
 const {createApiImportPreviewFromOperations,applyApiImport}=await import('../src/services/api-import');
 const {encryptProjectVariableValue}=await import('../src/services/project-variable-crypto');
 const {enqueueTestRun}=await import('../src/queue/batch-sequencer');
 const secret='SYNTHETIC_Observation_Secret_91d6';
 const calls:string[]=[];let verifiedQueryCalls=0;
 const page=`<!doctype html><input id="token"><button id="submit">Run</button><main id="result">Ready</main><script>document.getElementById('submit').onclick=async()=>{const token=document.getElementById('token').value;const a=await fetch('/api/products?q=lamp&access_token='+encodeURIComponent(token),{headers:{Authorization:'Bearer '+token}});const b=await fetch('/api/orders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:token})});document.getElementById('result').textContent=a.status+' '+b.status}</script>`;
 const server=http.createServer((req,res)=>{
  const requestUrl=new URL(req.url!,'http://127.0.0.1');const pathname=requestUrl.pathname;
  if(pathname==='/api/products'&&requestUrl.searchParams.get('q')==='lamp'&&requestUrl.searchParams.get('access_token')===secret)verifiedQueryCalls++;
  if(pathname==='/'){res.setHeader('content-type','text/html');res.end(page);return}
  if(pathname==='/api/products'||pathname==='/api/orders'){calls.push(req.method+' '+pathname);
   res.writeHead(pathname==='/api/orders'?201:200,{'content-type':'application/json','set-cookie':'session='+secret+'; HttpOnly'});req.resume();req.on('end',()=>res.end(JSON.stringify({secret})));return}
  res.writeHead(404).end();
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const addr=server.address();assert(addr&&typeof addr==='object');
 const url='http://127.0.0.1:'+addr.port;
 let projectId:string|undefined,userId:string|undefined;
 try{
  const project=await prisma.project.create({data:{name:'Observation worker fixture'}});projectId=project.id;
  const user=await prisma.user.create({data:{email:'observation-worker-'+Date.now()+'@example.test',passwordHash:'fixture-not-used'}});userId=user.id;
  await prisma.projectMember.create({data:{projectId:project.id,userId:user.id,email:user.email,role:'OWNER',status:'ACTIVE'}});
  const env=await prisma.environment.create({data:{projectId:project.id,name:'Fixture'}});
  await prisma.securityConfiguration.create({data:{projectId:project.id,environmentId:env.id,enabled:true,collectTraffic:true,origins:[url],expiresAt:new Date(Date.now()+60000),updatedById:user.id}});
  const check=await prisma.test.create({data:{projectId:project.id,environmentId:env.id,name:'Ordinary Browser metadata',url,useProjectAuthentication:false,steps:[
    {action:'goto',value:url},{action:'fill',selector:'#token',value:secret,secret:true},{action:'click',selector:'#submit'},{action:'assertText',selector:'#result',expected:'200 201'}
  ]}});
  const run=await prisma.testRun.create({data:{testId:check.id,environmentId:env.id,status:'PENDING'}});
  await startTestWorker();await testQueue.add('run',{testId:check.id,testRunId:run.id,environmentId:env.id});
  let result=run;const end=Date.now()+45000;
  while(Date.now()<end&&!['PASSED','FAILED'].includes(result.status)){await new Promise(r=>setTimeout(r,200));result=await prisma.testRun.findUniqueOrThrow({where:{id:run.id}})}
  assert.equal(result.status,'PASSED',result.error??'');
  assert.equal(result.tracePath,null);
  const observed=await readBrowserObservations(run.id);
  assert.equal(observed.state,'AVAILABLE');assert.deepEqual(observed.observations.map(x=>[x.method,x.path,x.status]),[['GET','/api/products',200],['POST','/api/orders',201]]);
  assert(!JSON.stringify(observed).includes(secret));assert.deepEqual(calls,['GET /api/products','POST /api/orders']);
  const securityRows=await prisma.securityObservation.findMany({where:{runId:run.id,endpoint:{projectId:project.id,environmentId:env.id}},include:{endpoint:{select:{method:true,path:true}}}});
  assert(securityRows.some(row=>row.endpoint.method==='GET'&&row.endpoint.path==='/api/products'));assert(securityRows.some(row=>row.endpoint.method==='POST'&&row.endpoint.path==='/api/orders'));assert(!JSON.stringify(securityRows).includes(secret));
  assert(!JSON.stringify(observed).includes('lamp'));assert.deepEqual(observed.observations[0].queryNames,[{key:'q',secret:false},{key:'access_token',secret:true}]);assert.equal(verifiedQueryCalls,1);
  const preview=await createApiImportPreviewFromOperations({projectId:project.id,userId:user.id,environmentId:env.id,format:'observation',operations:observationOperations(run.id,observed.observations)});
  assert.equal(preview.operations[0].status,'NEEDS_CONFIGURATION');assert.equal(preview.operations[1].status,'NEEDS_CONFIGURATION');
  assert(!JSON.stringify(preview).includes(secret));assert(!JSON.stringify(preview).includes('lamp'));
  assert.equal(await prisma.test.count({where:{projectId:project.id}}),1);
  await prisma.projectVariable.createMany({data:[
   {projectId:project.id,name:'OBS_Q',type:'string',value:JSON.stringify('lamp'),secret:false},
   {projectId:project.id,name:'OBS_ACCESS_TOKEN',type:'string',value:encryptProjectVariableValue(secret),secret:true},
  ]});
  await applyApiImport({projectId:project.id,userId:user.id,previewId:preview.id,version:preview.version,operationIds:['obs-1'],checks:[{operationId:'obs-1',name:'Observed GET configured',expectedStatus:200}]});
  const native=await prisma.test.findFirstOrThrow({where:{projectId:project.id,name:'Observed GET configured'}});
  assert(!JSON.stringify(native.steps).includes(secret));assert.deepEqual(calls,['GET /api/products','POST /api/orders']);
  const nativeRun=await prisma.testRun.create({data:{testId:native.id,environmentId:env.id,status:'PENDING'}});
  await enqueueTestRun(nativeRun);
  let nativeResult=nativeRun;const nativeEnd=Date.now()+15000;
  while(Date.now()<nativeEnd&&!['PASSED','FAILED'].includes(nativeResult.status)){await new Promise(r=>setTimeout(r,200));nativeResult=await prisma.testRun.findUniqueOrThrow({where:{id:nativeRun.id}})}
  assert.equal(nativeResult.status,'PASSED',nativeResult.error??'');
  assert(!JSON.stringify(nativeResult.stepResults).includes(secret));assert.equal(verifiedQueryCalls,2);
  assert.deepEqual(calls,['GET /api/products','POST /api/orders','GET /api/products']);

 }finally{
  await stopTestWorker().catch(()=>undefined);await testQueue.close().catch(()=>undefined);redis.disconnect();if(projectId)await prisma.project.delete({where:{id:projectId}}).catch(()=>undefined);if(userId)await prisma.user.delete({where:{id:userId}}).catch(()=>undefined);await prisma.$disconnect().catch(()=>undefined);await new Promise<void>(r=>server.close(()=>r()));
 }
});
