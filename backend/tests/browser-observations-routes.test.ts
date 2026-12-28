import {test} from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import {randomUUID} from 'node:crypto';
import {markHumanSession} from '../src/utils/human-session';
import {browserObservationOrigins,projectBrowserRequest,persistBrowserObservations,expireBrowserObservations} from '../src/services/browser-api-observations';
function disposable(){
 try{const u=new URL(process.env.DATABASE_URL??'');return process.env.NODE_ENV==='test'&&['localhost','127.0.0.1'].includes(u.hostname)&&/^\/(?:wrighttest_unit_[a-f0-9]{12}|wrighttest_observation_fixture_[A-Za-z0-9]+)$/.test(u.pathname)}catch{return false}
}
test('observation RBAC, native draft selection, no replay, expiry and immutable source binding',{skip:!disposable()},async()=>{
 const {default:prisma}=await import('../src/prisma');
 const {browserObservationRoutes}=await import('../src/routes/browser-observations');
 const {apiImportRoutes}=await import('../src/routes/api-import');
 const app=Fastify();const suffix=randomUUID();const origin='https://fixture.example.test';
 const [owner,viewer,outsider]=await Promise.all(['owner','viewer','outsider'].map(role=>prisma.user.create({data:{email:`${role}-${suffix}@example.test`,passwordHash:'fixture-not-used'}})));
 const project=await prisma.project.create({data:{name:'Observation fixture '+suffix}});
 try{
  await prisma.projectMember.createMany({data:[{projectId:project.id,userId:owner.id,email:owner.email,role:'OWNER',status:'ACTIVE'},{projectId:project.id,userId:viewer.id,email:viewer.email,role:'VIEWER',status:'ACTIVE'}]});
  const env=await prisma.environment.create({data:{projectId:project.id,name:'Fixture'}});
  const check=await prisma.test.create({data:{projectId:project.id,environmentId:env.id,name:'Browser fixture',url:origin,steps:[]}});
  const run=await prisma.testRun.create({data:{testId:check.id,environmentId:env.id,status:'RUNNING'}});
  const secondary='https://secondary.example.test';const origins=browserObservationOrigins([origin],[],[secondary]);
  const candidate=(path:string,method:'GET'|'POST',ordinal:number,status:number,sourceOrigin=origin)=>{
    const row=projectBrowserRequest({url:sourceOrigin+path,method,resourceType:'fetch',stepIndex:1,ordinal,now:Date.now()},origins);assert(row);
    const {started,...safe}=row;return {...safe,status,contentType:'application/json' as const,requestContentType:method==='POST'?'application/json' as const:null,durationMs:12};
  };
  await persistBrowserObservations(run.id,{state:'AVAILABLE',entries:[candidate('/api/products','GET',1,200),candidate('/api/orders','POST',2,201),candidate('/api/products','GET',3,200,secondary)]});
  // Immutable once per run: second recorder may not overwrite earlier evidence.
  await persistBrowserObservations(run.id,{state:'PARTIAL',entries:[candidate('/api/products','GET',1,418)]});
  await prisma.testRun.update({where:{id:run.id},data:{status:'PASSED'}});
  await prisma.securityConfiguration.create({data:{projectId:project.id,environmentId:env.id,enabled:true,collectTraffic:true,origins:[origin,secondary],expiresAt:new Date(Date.now()+60000),updatedById:owner.id}});
  const endpoint=await prisma.securityEndpoint.create({data:{projectId:project.id,environmentId:env.id,origin,method:'GET',path:'/api/products',sources:['traffic']}});
  const evidence=await prisma.securityObservation.create({data:{endpointId:endpoint.id,runId:run.id,checkId:check.id,metadata:{scheme:'https',contentType:'json',headers:{hsts:true,xContentTypeOptions:false}}}});
  // Newer Run must not displace the selected source's passive analysis.
  const newer=await prisma.testRun.create({data:{testId:check.id,environmentId:env.id,status:'PASSED'}});
  await prisma.securityObservation.create({data:{endpointId:endpoint.id,runId:newer.id,checkId:check.id,metadata:{scheme:'https',contentType:'json',headers:{hsts:false,xContentTypeOptions:true}},observedAt:new Date(Date.now()+1)}});

  app.addHook('preHandler',async(req)=>{
   const actor=req.headers['x-fixture-user'];const user=actor==='viewer'?viewer:actor==='outsider'?outsider:owner;
   req.user={userId:user.id,email:user.email,...(actor==='api-token'?{authMethod:'apiToken'}:{})};
   if(actor!=='api-token')markHumanSession(req);
  });
  await app.register(browserObservationRoutes);await app.register(apiImportRoutes);
  const base='/runs/'+run.id+'/api-observations';
  const get=(actor:string)=>app.inject({method:'GET',url:base,headers:{'x-fixture-user':actor}});
  const preview=(actor:string,ids:string[])=>app.inject({method:'POST',url:base+'/preview',headers:{'x-fixture-user':actor},payload:{observationIds:ids}});
  const before=await prisma.test.count({where:{projectId:project.id}});
  const visible=await get('owner');assert.equal(visible.statusCode,200,visible.body);assert.equal(visible.json().state,'AVAILABLE');assert.deepEqual(visible.json().observations.map((x:{status:number})=>x.status),[200,201,200]);
  const asViewer=await get('viewer');assert.equal(asViewer.statusCode,200);assert.equal(asViewer.json().canCreate,false);
  assert.equal(visible.json().canAnalyze,true);assert.equal(visible.json().observations[0].securityLinked,true);assert.equal(visible.json().observations[1].securityLinked,false);assert.equal(asViewer.json().canAnalyze,false);
  const analyze=(actor:string,ids:string[])=>app.inject({method:'POST',url:base+'/analyze',headers:{'x-fixture-user':actor},payload:{observationIds:ids,categories:['headers','https']}});
  for(const actor of ['viewer','outsider','api-token'])assert.equal((await analyze(actor,['obs-1'])).statusCode,403);
  assert.equal((await analyze('owner',['obs-2'])).statusCode,409);
  const analysis=await analyze('owner',['obs-1']);assert.equal(analysis.statusCode,200,analysis.body);
  const counts=analysis.json().counts;assert(counts.PASS>0&&counts.FAIL>0&&counts.NOT_TESTED>0&&counts['N/A']>0);
  const passiveResults=await prisma.securityResult.findMany({where:{endpointId:endpoint.id}});
  assert(passiveResults.length>0&&passiveResults.every(row=>row.runId===run.id&&row.observationId===evidence.id));
  const secondaryPreview=await preview('owner',['obs-3']);assert.equal(secondaryPreview.statusCode,200,secondaryPreview.body);assert.equal(secondaryPreview.json().operations[0].status,'READY');
  const {compileApiImportSelection}=await import('../src/services/api-import');
  const compiled=await prisma.$transaction(tx=>compileApiImportSelection(tx,{userId:owner.id},{projectId:project.id,environmentId:env.id},{previewId:secondaryPreview.json().id,version:secondaryPreview.json().version,selections:[{operationId:'obs-3',expectedStatus:200}]}));assert.equal(compiled.checks.length,1);
  await prisma.securityConfiguration.update({where:{projectId_environmentId:{projectId:project.id,environmentId:env.id}},data:{enabled:false}});
  assert.equal((await preview('owner',['obs-3'])).statusCode,403);

  assert.equal((await analyze('owner',['obs-1'])).statusCode,403);

  for(const actor of ['outsider','api-token'])assert.equal((await get(actor)).statusCode,403);
  for(const actor of ['viewer','outsider','api-token'])assert.equal((await preview(actor,['obs-1'])).statusCode,403);
  assert.equal((await preview('owner',['obs-999'])).statusCode,409);
  const draft=await preview('owner',['obs-1','obs-2']);assert.equal(draft.statusCode,200,draft.body);
  const plan=draft.json();assert.equal(plan.operations[0].status,'READY');assert.equal(plan.operations[1].status,'NEEDS_CONFIGURATION');assert.equal(plan.operations[0].observedStatus,200);assert.deepEqual(plan.operations[0].declaredResponses,[]);
  assert.equal(await prisma.test.count({where:{projectId:project.id}}),before);
  const postPlan=await preview('owner',['obs-2']);assert.equal(postPlan.statusCode,200,postPlan.body);
  const apply=(p:any,selection:any)=>app.inject({method:'POST',url:'/projects/'+project.id+'/api-import/'+p.id+'/apply',headers:{'x-fixture-user':'owner'},payload:{version:p.version,operationIds:[selection.operationId],checks:[selection]}});
  assert.equal((await apply(postPlan.json(),{operationId:'obs-2',name:'Blocked POST',expectedStatus:201})).statusCode,409);
  assert.equal((await apply(secondaryPreview.json(),{operationId:'obs-3',name:'Revoked secondary',expectedStatus:200})).statusCode,409);
  assert.equal((await apply(plan,{operationId:'obs-1',name:'Missing expected'})).statusCode,400);
  const accepted=await apply(plan,{operationId:'obs-1',name:'GET explicit assertion',expectedStatus:204});
  assert.equal(accepted.statusCode,200,accepted.body);
  const created=await prisma.test.findFirstOrThrow({where:{projectId:project.id,name:'GET explicit assertion'}});
  assert.deepEqual((created.steps as any[])[0].http.assertions,[{type:'statusEquals',expected:204}]);
  assert.equal(await prisma.testRun.count({where:{testId:created.id}}),0);
  assert.equal(await prisma.test.count({where:{projectId:project.id}}),before+1);
  await prisma.testRun.update({where:{id:run.id},data:{status:'FAILED'}});
  assert.equal((await get('owner')).json().state,'PARTIAL');
  await prisma.testRun.update({where:{id:run.id},data:{status:'PASSED'}});
  const stale=await preview('owner',['obs-1']);assert.equal(stale.statusCode,200);
  await prisma.browserRunObservation.update({where:{runId:run.id},data:{expiresAt:new Date(Date.now()-1000)}});
  assert.equal((await get('owner')).json().state,'UNAVAILABLE');
  assert.equal((await apply(stale.json(),{operationId:'obs-1',name:'Expired observation',expectedStatus:200})).statusCode,409);
  await expireBrowserObservations();assert.equal(await prisma.browserRunObservation.count({where:{runId:run.id}}),0);
 }finally{await app.close();await prisma.project.delete({where:{id:project.id}}).catch(()=>undefined);await prisma.user.deleteMany({where:{id:{in:[owner.id,viewer.id,outsider.id]}}});await prisma.$disconnect();}
});
