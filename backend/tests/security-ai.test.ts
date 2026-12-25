import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import http from 'node:http';
import Fastify from 'fastify';
import fastifyJwt from '@fastify/jwt';
import { authenticateApiToken, securityTokenAllows, SECURITY_AI_BASE } from '../src/services/security-token-auth';
import { aiApplySchema, securityAiRequestIdentity, startAnalysisSchema } from '../src/routes/security-ai';
import { markHumanSession } from '../src/utils/human-session';
import { sanitizeRunDiagnostic } from '../src/utils/run-output-privacy';
import { DEFAULT_SECURITY_LIMITS } from '../src/services/security-scope';

function disposableDatabase() {
  try {
    const url=new URL(process.env.DATABASE_URL??'');
    return process.env.NODE_ENV==='test'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)&&
      /^\/(?:wrighttest_security_fixture_[A-Za-z0-9]+|wrighttest_unit_[a-f0-9]{12})$/.test(url.pathname);
  }catch{return false;}
}
test('security read scope allows exactly two GET route templates; reviewed plan accepts IDs only',()=>{
  const scope={projectId:'project-fixture',environmentId:'environment-fixture'};
  const req={method:'GET',route:SECURITY_AI_BASE+'/context',params:scope};
  assert.equal(securityTokenAllows(req,scope),true);
  assert.equal(securityTokenAllows({...req,route:SECURITY_AI_BASE+'/details'},scope),true);
  for(const bad of [{...req,method:'HEAD'},{...req,method:'POST'},{...req,route:SECURITY_AI_BASE+'/apply'},
    {...req,route:'/health'},{...req,params:{...scope,environmentId:'wrong'}},{...req,params:{...scope,projectId:'wrong'}},
    {...req,route:'/projects/:projectId/security/environments/:environmentId/ai/context/'}])assert.equal(securityTokenAllows(bad,scope),false);
  const syntheticCredential='wts_'+ 'a'.repeat(43);
  const ordinaryCredential='wtm_'+ 'b'.repeat(43);
  const safe=sanitizeRunDiagnostic('Synthetic diagnostic '+syntheticCredential+' '+ordinaryCredential) as string;
  assert.ok(!safe.includes(syntheticCredential)&&!safe.includes(ordinaryCredential));
  const plan={selections:[{endpointId:'endpoint-fixture',ruleIds:['headers-hsts']}]};
  assert.equal(aiApplySchema.safeParse(plan).success,true);
  for(const bad of [{...plan,action:'external'},{...plan,command:'arbitrary'},{selections:[{...plan.selections[0],origin:'https://outside.test'}]},
    {selections:[{endpointId:'https://outside.test',ruleIds:['headers-hsts']}]},{selections:[{endpointId:'a',ruleIds:['unknown']}]},
    {selections:[{endpointId:'a',ruleIds:['headers-hsts','headers-hsts']}]},{selections:[plan.selections[0],plan.selections[0]]}])
    assert.equal(aiApplySchema.safeParse(bad).success,false);
});
test('Security AI request identity binds the exact consent while explicit new previews can rerun',()=>{
  const base={providerId:'provider',revision:1,contextVersion:'a'.repeat(64),confirmed:true as const,language:'ru' as const,endpointIds:['one']};
  const parse=(v:unknown)=>securityAiRequestIdentity(startAnalysisSchema.parse(v));
  const first=parse({...base,requestKey:'preview-key'});
  assert.deepEqual(first,parse({...base,requestKey:'preview-key',offset:0,limit:20}));
  const next=parse({...base,requestKey:'another-preview'});
  assert.notEqual(first.requestKey,next.requestKey);assert.equal(first.requestFingerprint,next.requestFingerprint);
  for(const changed of [{revision:2},{providerId:'different'},{language:'en'},{endpointIds:['two']},{offset:1},{limit:1}]){
    const changedIdentity=parse({...base,...changed,requestKey:'preview-key'});
    assert.equal(first.requestKey,changedIdentity.requestKey);assert.notEqual(first.requestFingerprint,changedIdentity.requestFingerprint);
  }
  assert.deepEqual(parse(base),parse(base));
  assert.notEqual(parse(base).requestKey,parse({...base,requestKey:'a'.repeat(64)}).requestKey);
});
test('scoped Security AI tokens, safe context and human-only offline plan Apply',{
  skip:disposableDatabase()?false:'A uniquely named disposable loopback test database is required',
},async()=>{
  const {default:prisma}=await import('../src/prisma');
  const {securityAiRoutes}=await import('../src/routes/security-ai');
  const {securityCoreRoutes}=await import('../src/routes/security-core');
  const {securityConfigurationRoutes}=await import('../src/routes/security-configuration');
  const {authRoutes}=await import('../src/routes/auth');
  const app=Fastify();await app.register(fastifyJwt,{secret:'synthetic-ai-fixture'});
  try {
    const tag=randomUUID(),origin='https://shop.example.test',otherOrigin='https://out-of-scope.example.test';
    const [main,other]=await Promise.all(['main','other'].map(name=>prisma.project.create({data:{name:name+tag}})));
    const [owner,editor,viewer,stranger]=await Promise.all(['owner','editor','viewer','stranger'].map(name=>prisma.user.create({data:{email:name+tag+'@example.test',passwordHash:'fixture'}})));
    await prisma.projectMember.createMany({data:[
      {projectId:main.id,userId:owner.id,email:owner.email,role:'OWNER',status:'ACTIVE'},
      {projectId:main.id,userId:editor.id,email:editor.email,role:'EDITOR',status:'ACTIVE'},
      {projectId:main.id,userId:viewer.id,email:viewer.email,role:'VIEWER',status:'ACTIVE'},
      {projectId:other.id,userId:owner.id,email:owner.email,role:'OWNER',status:'ACTIVE'},
      {projectId:other.id,userId:stranger.id,email:stranger.email,role:'OWNER',status:'ACTIVE'},
    ]});
    const env=await prisma.environment.create({data:{projectId:main.id,name:'Fixture'}});
    const foreignEnv=await prisma.environment.create({data:{projectId:other.id,name:'Foreign fixture'}});
    // Exercise the same shared central API-token authenticator as index.ts,
    // with injected requests and a synthetic JWT identity only.
    app.addHook('preHandler',async(req,reply)=>{
      const bearer=req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
      if(bearer?.startsWith('wtm_')||bearer?.startsWith('wts_')){
        const status=await authenticateApiToken(req,bearer);
        if(status!==200)return reply.status(status).send({error:'Denied'});
      }else{
        try{await req.jwtVerify();markHumanSession(req);}catch{return reply.status(401).send({error:'Unauthorized'});}
      }
    });
    app.get('/fixture-protected',async()=>({ok:true}));
    app.get('/health',async()=>({ok:true}));
    await app.register(authRoutes);await app.register(securityConfigurationRoutes);await app.register(securityCoreRoutes);await app.register(securityAiRoutes);
    const base=`/projects/${main.id}/security/environments/${env.id}`;
    const foreignBase=`/projects/${other.id}/security/environments/${foreignEnv.id}`;
    const jwt=(user=owner)=>app.jwt.sign({userId:user.id,email:user.email},{expiresIn:'5m'});
    const send=(method:'GET'|'POST'|'PUT'|'PATCH'|'DELETE'|'HEAD',url:string,payload?:object,credential=jwt())=>app.inject({
      method,url,headers:{authorization:'Bearer '+credential},...(payload?{payload}:{})
    });
    const data={enabled:true,collectTraffic:false,origins:[origin,otherOrigin],expiresAt:new Date(Date.now()+3600000).toISOString(),limits:{...DEFAULT_SECURITY_LIMITS}};
    assert.equal((await send('PUT',base,data)).statusCode,200);
    const one=(await send('POST',base+'/endpoints',{origin,method:'GET',path:'/api/syntheticshortsecret'})).json();
    const two=(await send('POST',base+'/endpoints',{origin,method:'GET',path:'/items'})).json();
    const outside=(await send('POST',base+'/endpoints',{origin:otherOrigin,method:'GET',path:'/private'})).json();
    const check=await prisma.test.create({data:{projectId:main.id,name:'private-check-name-secret',url:origin+'/?private=secret',steps:[]}});
    const run=await prisma.testRun.create({data:{testId:check.id,environmentId:env.id,status:'PASSED'}});
    await prisma.securityEndpoint.update({where:{id:one.id},data:{checkIds:[check.id]}});
    await prisma.securityObservation.create({data:{endpointId:one.id,runId:run.id,checkId:check.id,metadata:{scheme:'https',headers:{hsts:false}}}});
    assert.equal((await send('PUT',base,{...data,origins:[origin]})).statusCode,200);

    const creates={name:'Read analysis',expiresInDays:30};
    assert.equal((await send('POST',base+'/ai/tokens',creates,jwt(editor))).statusCode,403);
    assert.equal((await send('POST',base+'/ai/tokens',{...creates,expiresInDays:31})).statusCode,400);
    const issued=await send('POST',base+'/ai/tokens',creates);
    assert.equal(issued.statusCode,201,issued.body);
    const {token, id,tokenPrefix}=issued.json();assert.match(token,/^wts_/);assert.equal(tokenPrefix,token.slice(0,12));
    const hash=createHash('sha256').update(token).digest('hex');
    const stored=await prisma.apiToken.findUniqueOrThrow({where:{id}});
    assert.equal(stored.tokenHash,hash);assert.equal(stored.profile,'SECURITY_READ');
    assert.equal(stored.securityProjectId,main.id);assert.equal(stored.securityEnvironmentId,env.id);
    assert.equal((await send('GET',base+'/ai/tokens',undefined,jwt(viewer))).statusCode,403);
    const listed=await send('GET',base+'/ai/tokens');
    assert.equal(listed.statusCode,200);assert.equal(listed.json()[0].id,id);assert.ok(!listed.body.includes(token)&&!listed.body.includes(hash));
    const normal=(await send('POST','/auth/api-tokens',{name:'General',expiresInDays:1})).json();
    assert.match(normal.token,/^wtm_/);
    assert.equal((await send('GET','/fixture-protected',undefined,normal.token)).statusCode,200);
    assert.equal((await send('GET',base+'/ai/context',undefined,normal.token)).statusCode,403);
    assert.equal((await send('POST',base+'/ai/tokens',creates,normal.token)).statusCode,403);
    const ordinaryList=await send('GET','/auth/api-tokens');assert.ok(ordinaryList.json().every((row:{id:string})=>row.id!==id));
    assert.equal((await send('DELETE','/auth/api-tokens/'+id)).statusCode,404);
    for(const path of ['/health','/fixture-protected',base,base+'/endpoints',base+'/overview',base+'/ai/tokens',foreignBase+'/ai/context'])
      assert.equal((await send('GET',path,undefined,token)).statusCode,403);
    assert.equal((await send('HEAD',base+'/ai/context',undefined,token)).statusCode,403);
    const plan={selections:[{endpointId:one.id,ruleIds:['headers-hsts']}]};
    assert.equal((await send('POST',base+'/ai/apply',plan,token)).statusCode,403);
    assert.equal((await send('POST',base+'/ai/apply',plan,jwt(viewer))).statusCode,403);
    assert.equal((await send('POST',base+'/ai/apply',{...plan,url:'https://outside.test'})).statusCode,400);
    assert.equal((await send('POST',base+'/ai/apply',{selections:[{endpointId:outside.id,ruleIds:['headers-hsts']}]})).statusCode,403);
    assert.equal((await send('POST',base+'/ai/apply',{selections:[{endpointId:'foreign-unknown-id',ruleIds:['headers-hsts']}]})).statusCode,404);
    const analysis=await send('POST',base+'/ai/apply',plan,jwt(editor));
    assert.equal(analysis.statusCode,200,analysis.body);
    assert.equal(analysis.json().length,1);assert.equal(analysis.json()[0].ruleId,'headers-hsts');
    assert.equal(analysis.json()[0].status,'FAIL');
    const context=await send('GET',base+'/ai/context?limit=1',undefined,token);
    assert.equal(context.statusCode,200,context.body);assert.equal(context.json().total,2);
    assert.equal(context.json().outOfScopeCount,1);assert.equal(context.json().items.length,1);
    assert.equal(context.json().results.FAIL,1);assert.equal(context.json().openFindings,1);
    assert.equal(context.json().coverage.evaluated,1);
    const details=await send('GET',base+'/ai/details?endpointIds='+one.id+'&ruleIds=headers-hsts',undefined,token);
    assert.equal(details.statusCode,200,details.body);
    assert.equal(details.json().items[0].path,'/api/{value}');
    assert.equal(details.json().items[0].history.length,1);
    const exposed=context.body+details.body;
    assert.doesNotMatch(exposed,/syntheticshortsecret|private-check-name-secret|out-of-scope\.example\.test|actorId|runId|checkIds|tokenHash|cookieValue|@example\.test/);
    assert.ok(!exposed.includes(token)&&!exposed.includes(run.id)&&!exposed.includes(check.id));
    assert.equal((await send('GET',base+'/ai/details?endpointIds='+outside.id,undefined,token)).statusCode,403);
    assert.equal((await send('GET',base+'/ai/details?endpointIds='+two.id+'&ruleIds=arbitrary',undefined,token)).statusCode,400);
    assert.equal((await send('GET',base+'/ai/context?limit=51',undefined,token)).statusCode,400);

    // Actual synthetic provider: duplicate POST after completion returns the
    // old row without a second transport call. A new explicit preview may run.
    let providerHits=0;
    const providerServer=http.createServer((request,response)=>{
      providerHits++;
      assert.equal(request.url,'/v1/chat/completions');
      response.writeHead(401,{'content-type':'application/json'});
      response.end(JSON.stringify({error:{code:'invalid_api_key',param:'model',message:'synthetic-secret-provider-detail'}}));
    });
    await new Promise<void>(resolve=>providerServer.listen(0,'127.0.0.1',resolve));
    try{
      const address=providerServer.address();assert.ok(address&&typeof address!=='string');
      const provider=await prisma.aiProvider.create({data:{name:'Synthetic replay provider',preset:'CUSTOM',baseUrl:`http://127.0.0.1:${address.port}/v1`,model:'fixture-model',timeoutMs:5000,maxTokens:128}});
      await prisma.project.update({where:{id:main.id},data:{securityAiProviderId:provider.id}});
      const preview=async()=>{
        const result=await send('GET',base+'/ai/analysis-preview?endpointIds='+one.id);
        assert.equal(result.statusCode,200,result.body);
        const row=result.json();
        return {providerId:row.provider.id,revision:row.provider.revision,contextVersion:row.contextVersion,offset:row.context.offset,limit:row.context.limit,endpointIds:row.endpointIds,language:row.language,confirmed:true,requestKey:row.requestKey};
      };
      const awaitFailed=async(id:string)=>{
        for(let i=0;i<80;i++){
          const response=await send('GET',base+'/ai/analyses');
          assert.equal(response.statusCode,200,response.body);
          const analysis=response.json().find((row:{id:string})=>row.id===id);
          if(analysis&&analysis.status!=='RUNNING'){
            assert.equal(analysis.status,'FAILED');assert.equal(analysis.errorCode,'HTTP_ERROR');
            assert.equal(analysis.providerStatus,401);assert.equal(analysis.providerCode,'invalid_api_key');assert.equal(analysis.providerParam,'model');
            assert.ok(!response.body.includes('synthetic-secret-provider-detail'));
            return;
          }
          await new Promise(resolve=>setTimeout(resolve,25));
        }
        assert.fail('Synthetic provider result not saved');
      };
      const request=await preview();assert.match(request.requestKey,/^[a-f0-9]{32}$/);
      const first=await send('POST',base+'/ai/analyses',request);assert.equal(first.statusCode,202,first.body);
      const firstId=first.json().id;await awaitFailed(firstId);assert.equal(providerHits,1);
      const retry=await send('POST',base+'/ai/analyses',request);
      assert.equal(retry.statusCode,202,retry.body);assert.equal(retry.json().id,firstId);assert.equal(retry.json().status,'FAILED');assert.equal(providerHits,1);
      assert.equal((await send('POST',base+'/ai/analyses',{...request,language:request.language==='en'?'ru':'en'})).statusCode,409);
      const nextRequest=await preview();assert.equal(nextRequest.contextVersion,request.contextVersion);assert.notEqual(nextRequest.requestKey,request.requestKey);
      const next=await send('POST',base+'/ai/analyses',nextRequest);assert.equal(next.statusCode,202,next.body);assert.notEqual(next.json().id,firstId);await awaitFailed(next.json().id);assert.equal(providerHits,2);
      const {requestKey:_,...legacyRequest}=await preview();
      const legacy=await send('POST',base+'/ai/analyses',legacyRequest);assert.equal(legacy.statusCode,202,legacy.body);await awaitFailed(legacy.json().id);assert.equal(providerHits,3);
      const legacyReplay=await send('POST',base+'/ai/analyses',legacyRequest);assert.equal(legacyReplay.json().id,legacy.json().id);assert.equal(providerHits,3);
      assert.equal(await prisma.securityAiAnalysis.count({where:{projectId:main.id,environmentId:env.id}}),3);
    }finally{
      providerServer.closeAllConnections();await new Promise<void>(resolve=>providerServer.close(()=>resolve()));
    }

    // Inactive scope exposes only limits/status metadata, not endpoint details.
    assert.equal((await send('PUT',base,{...data,enabled:false,origins:[origin]})).statusCode,200);
    const inactive=await send('GET',base+'/ai/context',undefined,token);
    assert.equal(inactive.statusCode,200);assert.equal(inactive.json().items.length,0);
    assert.equal((await send('GET',base+'/ai/details?endpointIds='+one.id,undefined,token)).statusCode,403);
    assert.equal((await send('POST',base+'/ai/apply',plan)).statusCode,403);

    // Owner-created read token must stop when the human loses membership.
    await prisma.projectMember.updateMany({where:{projectId:main.id,userId:owner.id},data:{status:'PENDING'}});
    assert.equal((await send('GET',base+'/ai/context',undefined,token)).statusCode,403);
    await prisma.projectMember.updateMany({where:{projectId:main.id,userId:owner.id},data:{status:'ACTIVE'}});
    assert.equal((await send('DELETE',foreignBase+'/ai/tokens/'+id)).statusCode,404);
    assert.equal((await send('DELETE',base+'/ai/tokens/'+id)).statusCode,204);
    assert.equal((await send('GET',base+'/ai/context',undefined,token)).statusCode,401);
    const expired='wts_synthetic_expired_fixture';
    await prisma.apiToken.create({data:{userId:owner.id,name:'Expired fixture',profile:'SECURITY_READ',
      securityProjectId:main.id,securityEnvironmentId:env.id,tokenHash:createHash('sha256').update(expired).digest('hex'),
      tokenPrefix:expired.slice(0,12),createdAt:new Date(Date.now()-120000),expiresAt:new Date(Date.now()-60000)}});
    assert.equal((await send('GET',base+'/ai/context',undefined,expired)).statusCode,401);
  }finally{await app.close();const {default:prisma}=await import('../src/prisma');await prisma.$disconnect();}
});
