import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import fastifyJwt from '@fastify/jwt';
import { markHumanSession } from '../src/utils/human-session';
import { DEFAULT_SECURITY_LIMITS } from '../src/services/security-scope';
import { decisionSchema, ruleSeverity } from '../src/services/security-findings';
import { securityRuleCatalog } from '../src/services/security-rules';

function disposableDatabase() {
  try {
    const url=new URL(process.env.DATABASE_URL??'');
    return process.env.NODE_ENV==='test'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)&&
      /^\/(?:wrighttest_security_fixture_[A-Za-z0-9]+|wrighttest_unit_[a-f0-9]{12})$/.test(url.pathname);
  }catch{return false;}
}
test('triage reasons explicitly bind disposition; conservative severities only',()=>{
  assert.equal(decisionSchema.safeParse({status:'RESOLVED',reason:'SUCCESSFUL_RECHECK'}).success,true);
  for(const payload of [{status:'RESOLVED',reason:'CONFIRMED_REVIEW'},{status:'RISK_ACCEPTED',reason:'user typed secret'},
    {status:'CONFIRMED',reason:'CONFIRMED_REVIEW',actorId:'forged'},{status:'HIGH',reason:'CONFIRMED_REVIEW'}])
    assert.equal(decisionSchema.safeParse(payload).success,false);
  assert.ok(securityRuleCatalog.every(rule=>['LOW','MEDIUM'].includes(ruleSeverity(rule.id))));
});
test('offline dashboard and finding lifecycle deduplicate occurrences, preserve decisions and require later PASS',{
  skip:disposableDatabase()?false:'A uniquely named disposable loopback test database is required',
},async()=>{
  const {default:prisma}=await import('../src/prisma');
  const {securityConfigurationRoutes}=await import('../src/routes/security-configuration');
  const {securityCoreRoutes}=await import('../src/routes/security-core');
  const {integrateFindingResult}=await import('../src/services/security-findings');
  const app=Fastify();await app.register(fastifyJwt,{secret:'synthetic-dashboard-fixture'});
  try {
    const tag=randomUUID(),origin='https://shop.example.test';
    const [main,other]=await Promise.all(['main','other'].map(name=>prisma.project.create({data:{name:name+tag}})));
    const [owner,editor,viewer,stranger]=await Promise.all(['owner','editor','viewer','stranger'].map(name=>prisma.user.create({data:{email:name+tag+'@example.test',passwordHash:'fixture'}})));
    await prisma.projectMember.createMany({data:[
      {projectId:main.id,userId:owner.id,email:owner.email,role:'OWNER',status:'ACTIVE'},
      {projectId:main.id,userId:editor.id,email:editor.email,role:'EDITOR',status:'ACTIVE'},
      {projectId:main.id,userId:viewer.id,email:viewer.email,role:'VIEWER',status:'ACTIVE'},
      {projectId:other.id,userId:owner.id,email:owner.email,role:'OWNER',status:'ACTIVE'},
      {projectId:other.id,userId:stranger.id,email:stranger.email,role:'OWNER',status:'ACTIVE'}
    ]});
    const env=await prisma.environment.create({data:{projectId:main.id,name:'Fixture'}});
    const foreignEnv=await prisma.environment.create({data:{projectId:other.id,name:'Foreign fixture'}});
    app.addHook('preHandler',async(req,reply)=>{
      if(req.headers.authorization==='Bearer wtm_fixture'){req.user={userId:owner.id,email:owner.email,authMethod:'apiToken'};return;}
      try{await req.jwtVerify();markHumanSession(req);}catch{return reply.status(401).send({error:'Unauthorized'});}
    });
    await app.register(securityConfigurationRoutes);await app.register(securityCoreRoutes);
    const base=`/projects/${main.id}/security/environments/${env.id}`;
    const foreignBase=`/projects/${other.id}/security/environments/${foreignEnv.id}`;
    const call=(method:'GET'|'POST'|'PUT'|'PATCH',suffix:string,payload?:object,user=owner,baseUrl=base)=>app.inject({
      method,url:baseUrl+suffix,headers:{authorization:'Bearer '+app.jwt.sign({userId:user.id,email:user.email},{expiresIn:'5m'})},...(payload?{payload}:{})
    });
    const data={enabled:true,collectTraffic:true,origins:[origin],expiresAt:new Date(Date.now()+3600000).toISOString(),limits:{...DEFAULT_SECURITY_LIMITS}};
    assert.equal((await call('PUT','',data)).statusCode,200);
    const endpointResponse=await call('POST','/endpoints',{origin,method:'GET',path:'/items'});
    assert.equal(endpointResponse.statusCode,200,endpointResponse.body);
    const endpoint=endpointResponse.json();
    const unusedResponse=await call('POST','/endpoints',{origin,method:'GET',path:'/health'});
    assert.equal(unusedResponse.statusCode,200,unusedResponse.body);
    const unused=unusedResponse.json();
    const check=await prisma.test.create({data:{projectId:main.id,name:'Synthetic ordinary Check',url:origin,steps:[]}});
    await prisma.securityEndpoint.update({where:{id:endpoint.id},data:{checkIds:[check.id]}});
    let seconds=0;
    async function observe(metadata:object) {
      const run=await prisma.testRun.create({data:{testId:check.id,environmentId:env.id,status:'PASSED'}});
      const observedAt=new Date(Date.now()-60000+(++seconds)*1000);
      return prisma.securityObservation.create({data:{endpointId:endpoint.id,runId:run.id,checkId:check.id,metadata,observedAt}});
    }
    const fail={scheme:'https',contentType:'html',headers:{hsts:false,contentSecurityPolicy:false}};
    const pass={scheme:'https',contentType:'json',headers:{hsts:true}};
    const missing={scheme:'https',contentType:'json'};
    const analyze=()=>call('POST','/analyze',{endpointIds:[endpoint.id],categories:['headers']},editor);
    const getFindings=async()=>{
      const response=await call('GET','/findings',undefined,viewer);assert.equal(response.statusCode,200,response.body);
      return response.json().items;
    };
    const hsts=async()=> (await getFindings()).find((f:{ruleId:string})=>f.ruleId==='headers-hsts');
    const before=(await call('GET','/overview')).json();
    assert.equal(before.endpointCount,2);assert.equal(before.checkedEndpoints,0);
    assert.equal(before.ruleCoverage.total,2*securityRuleCatalog.length);
    assert.equal(before.notEvaluatedPairs,before.ruleCoverage.total);
    assert.deepEqual(await getFindings(),[]);
    // Historical result without immutable observation timestamp: GET does not
    // manufacture a finding or silently backfill history.
    await prisma.securityResult.create({data:{endpointId:unused.id,category:'headers',ruleId:'headers-hsts',status:'FAIL',evidence:{code:'HEADER_ABSENT'}}});
    assert.deepEqual(await getFindings(),[]);
    const observation=await observe(fail);
    const initial=await analyze();assert.equal(initial.statusCode,200,initial.body);
    const first=await hsts(),id=first.id, suffix='/findings/'+id;
    const filtered=(await call('GET','/findings?status=DETECTED&severity=LOW&category=headers&limit=1&offset=0')).json();
    assert.equal(filtered.items.length,1);assert.equal(filtered.total,2);
    assert.equal((await call('GET','/findings?limit=101')).statusCode,400);
    const search=(await call('GET','/findings?q=GET%20%2Fitems&limit=1')).json();
    assert.equal(search.total,2);assert.equal(search.items.length,1);
    assert.equal((await call('GET','/findings?q=nonexistent')).json().total,0);
    assert.equal((await call('GET','/findings?ruleId=headers-hsts&q=%2Fitems')).json().total,1);
    assert.equal((await call('GET','/findings?q=%2Fitems',undefined,owner,foreignBase)).json().total,0);

    const secondPage=(await call('GET','/findings?status=DETECTED&limit=1&offset=1')).json();
    assert.equal(secondPage.items.length,1);assert.notEqual(secondPage.items[0].id,filtered.items[0].id);

    assert.equal(first.status,'DETECTED');assert.equal(first.occurrences,1);
    assert.equal(first.firstDetectedAt,observation.observedAt.toISOString());
    assert.equal(first.lastDetectedAt,observation.observedAt.toISOString());
    assert.equal(first.history.length,1);assert.equal(first.history[0].type,'DETECTED');
    assert.equal(first.lastFailResult.evidence.code,'HEADER_ABSENT');
    assert.equal(first.canResolve,false);
    assert.equal((await analyze()).statusCode,200);
    assert.equal((await hsts()).occurrences,1);assert.equal((await hsts()).history.length,1);
    assert.equal((await call('PATCH',suffix,{status:'CONFIRMED',reason:'CONFIRMED_REVIEW'},editor)).statusCode,403);
    assert.equal((await call('PATCH',suffix,{status:'CONFIRMED',reason:'CONFIRMED_REVIEW'},viewer)).statusCode,403);
    assert.equal((await call('GET','/findings',undefined,stranger)).statusCode,403);
    assert.equal((await call('GET','/findings',undefined,owner,foreignBase)).json().items.length,0);
    assert.equal((await call('PATCH',suffix,{status:'CONFIRMED',reason:'CONFIRMED_REVIEW'},owner,foreignBase)).statusCode,404);
    assert.equal((await app.inject({method:'GET',url:base+'/overview',headers:{authorization:'Bearer wtm_fixture'}})).statusCode,403);
    assert.equal((await call('PATCH',suffix,{status:'CONFIRMED',reason:'wrong'})).statusCode,400);
    assert.equal((await call('PATCH',suffix,{status:'RESOLVED',reason:'SUCCESSFUL_RECHECK'})).statusCode,409);
    assert.equal((await call('PATCH',suffix,{status:'CONFIRMED',reason:'CONFIRMED_REVIEW'})).statusCode,200);
    const oldResult=await prisma.securityResult.findFirstOrThrow({where:{endpointId:endpoint.id,ruleId:'headers-hsts',runId:observation.runId}});
    await observe(fail);assert.equal((await analyze()).statusCode,200);
    assert.equal((await hsts()).status,'CONFIRMED');assert.equal((await hsts()).occurrences,2);
    assert.equal((await call('PATCH',suffix,{status:'FALSE_POSITIVE',reason:'FALSE_POSITIVE_REVIEW'})).statusCode,200);
    await observe(fail);await analyze();assert.equal((await hsts()).status,'FALSE_POSITIVE');assert.equal((await hsts()).occurrences,3);
    assert.equal((await call('PATCH',suffix,{status:'RISK_ACCEPTED',reason:'RISK_ACCEPTED_REVIEW'})).statusCode,200);
    await observe(fail);await analyze();assert.equal((await hsts()).status,'RISK_ACCEPTED');assert.equal((await hsts()).occurrences,4);
    await observe(missing);await analyze();
    const unknown=await hsts();assert.equal(unknown.status,'RISK_ACCEPTED');assert.equal(unknown.lastResult.status,'NOT_TESTED');
    assert.equal(unknown.occurrences,4);assert.equal(unknown.lastFailResult.status,'FAIL');
    const csp=(await getFindings()).find((f:{ruleId:string})=>f.ruleId==='headers-csp');
    assert.equal(csp.lastResult.status,'N/A');assert.equal(csp.status,'DETECTED');
    const passObs=await observe(pass);await analyze();
    const rechecked=await hsts();assert.equal(rechecked.status,'RISK_ACCEPTED');assert.equal(rechecked.canResolve,true);
    assert.equal(rechecked.latestSuccessfulRecheck.observedAt,passObs.observedAt.toISOString());
    assert.equal(rechecked.history.filter((event:{type:string})=>event.type==='RECHECK_PASSED').length,1);
    await analyze();assert.equal((await hsts()).history.filter((event:{type:string})=>event.type==='RECHECK_PASSED').length,1);
    const resolved=await call('PATCH',suffix,{status:'RESOLVED',reason:'SUCCESSFUL_RECHECK'});assert.equal(resolved.statusCode,200,resolved.body);
    assert.equal(resolved.json().status,'RESOLVED');assert.equal(resolved.json().canResolve,false);
    assert.equal(resolved.json().history[0].resultId,rechecked.latestSuccessfulRecheck.id);
    // Replayed old evidence must not reopen an explicitly resolved finding.
    await prisma.$transaction(tx=>integrateFindingResult(tx,oldResult,editor.id));
    assert.equal((await hsts()).status,'RESOLVED');
    const newerFail=await observe(fail);await analyze();
    const reopened=await hsts();assert.equal(reopened.status,'DETECTED');assert.equal(reopened.occurrences,5);
    assert.equal(reopened.canResolve,false);assert.equal(reopened.latestSuccessfulRecheck,null);
    assert.equal(reopened.history[0].type,'REOPENED');
    await analyze();assert.equal((await hsts()).occurrences,5);
    // Same run's later PASS is not a later independent recheck.
    await prisma.securityObservation.update({where:{id:newerFail.id},data:{metadata:pass,observedAt:new Date(newerFail.observedAt.getTime()+100)}});
    await analyze();assert.equal((await hsts()).canResolve,false);
    assert.equal((await call('PATCH',suffix,{status:'RESOLVED',reason:'SUCCESSFUL_RECHECK'})).statusCode,409);
    const overviewResponse=await call('GET','/overview',undefined,viewer);
    assert.equal(overviewResponse.statusCode,200,overviewResponse.body);
    const overview=overviewResponse.json();
    assert.equal(overview.endpointCount,2);
    assert.equal(overview.ruleCoverage.evaluated,Object.values(overview.results).reduce((a:number,b)=>a+Number(b),0));
    assert.equal(overview.ruleCoverage.applicableTested,overview.results.PASS+overview.results.FAIL);
    assert.equal(overview.notEvaluatedPairs,overview.ruleCoverage.total-overview.ruleCoverage.evaluated);
    assert.equal(overview.trend.length,30);
    assert.equal(overview.trend.reduce((sum:number,row:{reopened:number})=>sum+row.reopened,0),1);
    assert.equal(overview.trend.reduce((sum:number,row:{resolved:number})=>sum+row.resolved,0),1);
    assert.ok(overview.recentResults.every((r:{evidence:unknown;endpoint:unknown})=>r.evidence&&r.endpoint));
    assert.doesNotMatch(overviewResponse.body,/passwordHash|@example\.test|metadata/);
  }finally{await app.close();await prisma.$disconnect();}
});
