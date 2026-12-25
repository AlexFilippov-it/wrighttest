import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import fastifyJwt from '@fastify/jwt';
import { markHumanSession } from '../src/utils/human-session';
import { DEFAULT_SECURITY_LIMITS } from '../src/services/security-scope';

// Explicit fail-closed protection for the disposable, loopback fixture only.
function disposableDatabase() {
  try {
    const url=new URL(process.env.DATABASE_URL??'');
    return process.env.NODE_ENV==='test'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)&&
      /^\/(?:wrighttest_security_fixture_[A-Za-z0-9]+|wrighttest_unit_[a-f0-9]{12})$/.test(url.pathname);
  }catch{return false;}
}
test('passive security catalog, scope revision, observation privacy and offline analysis', {
  skip: disposableDatabase()?false:'A uniquely named disposable loopback test database is required',
}, async()=>{
  const {default:prisma}=await import('../src/prisma');
  const {securityConfigurationRoutes}=await import('../src/routes/security-configuration');
  const {securityCoreRoutes}=await import('../src/routes/security-core');
  const {getSecurityCollectionScope,recordSecurityObservation}=await import('../src/services/security-observations');
  const app=Fastify();await app.register(fastifyJwt,{secret:'synthetic-passive-security-fixture'});
  try {
    const tag=randomUUID(),origin='https://shop.example.test';
    const [main,other]=await Promise.all(['main','other'].map(name=>prisma.project.create({data:{name:name+tag}})));
    const [owner,editor,viewer]=await Promise.all(['owner','editor','viewer'].map(name=>prisma.user.create({data:{email:name+tag+'@example.test',passwordHash:'fixture'}})));
    await prisma.projectMember.createMany({data:[
      {projectId:main.id,userId:owner.id,email:owner.email,role:'OWNER',status:'ACTIVE'},
      {projectId:main.id,userId:editor.id,email:editor.email,role:'EDITOR',status:'ACTIVE'},
      {projectId:main.id,userId:viewer.id,email:viewer.email,role:'VIEWER',status:'ACTIVE'},
      {projectId:other.id,userId:owner.id,email:owner.email,role:'OWNER',status:'ACTIVE'},
    ]});
    const env=await prisma.environment.create({data:{projectId:main.id,name:'Fixture'}});
    const foreignEnv=await prisma.environment.create({data:{projectId:other.id,name:'Foreign fixture'}});
    const ns={projectId:main.id,environmentId:env.id};
    app.addHook('preHandler',async(req,reply)=>{
      if(req.headers.authorization==='Bearer wtm_fixture'){req.user={userId:owner.id,email:owner.email,authMethod:'apiToken'};return;}
      try{await req.jwtVerify();markHumanSession(req);}catch{return reply.status(401).send({error:'Unauthorized'});}
    });
    await app.register(securityConfigurationRoutes);await app.register(securityCoreRoutes);
    const base=`/projects/${main.id}/security/environments/${env.id}`;
    const call=(method:'GET'|'POST'|'PUT',suffix:string,payload?:object,user=owner,baseUrl=base)=>app.inject({
      method,url:baseUrl+suffix,headers:{authorization:'Bearer '+app.jwt.sign({userId:user.id,email:user.email},{expiresIn:'5m'})},...(payload?{payload}:{})
    });
    const path={origin,method:'GET',path:'/items/{id}'};
    const config={enabled:true,collectTraffic:false,origins:[origin],expiresAt:new Date(Date.now()+3600000).toISOString(),limits:{...DEFAULT_SECURITY_LIMITS}};
    assert.equal((await call('POST','/endpoints',path)).statusCode,403);
    assert.equal((await call('PUT','',config,editor)).statusCode,403);
    assert.equal((await call('PUT','',config)).statusCode,200);
    assert.equal(await getSecurityCollectionScope(main.id,env.id),null);
    assert.equal((await call('POST','/endpoints',path,viewer)).statusCode,403);
    assert.equal((await call('GET','/endpoints',undefined,viewer)).statusCode,200);
    assert.equal((await app.inject({method:'POST',url:base+'/endpoints',headers:{authorization:'Bearer wtm_fixture'},payload:path})).statusCode,403);
    assert.equal((await call('POST','/endpoints',{...path,origin:'https://elsewhere.test'})).statusCode,403);
    assert.equal((await call('GET','/endpoints',undefined,owner,`/projects/${main.id}/security/environments/${foreignEnv.id}`)).statusCode,404);
    const added=await call('POST','/endpoints',path,editor);
    assert.equal(added.statusCode,200,added.body);const id=added.json().id;
    const merged=await call('POST','/import',{origin,spec:{openapi:'3.0.0',paths:{'/items/{other}':{get:{description:'do-not-store-raw-description'}},'/manual':{post:{}}},servers:[{url:'https://outside.test'}]}},editor);
    assert.equal(merged.statusCode,200,merged.body);
    const first=await call('POST','/analyze',{endpointIds:[id],categories:['headers','authorization']},editor);
    assert.equal(first.statusCode,200,first.body);
    assert.ok(first.json().every((r:{status:string})=>r.status==='NOT_TESTED'));
    const check=await prisma.test.create({data:{projectId:main.id,name:'Synthetic ordinary Check',url:origin,steps:[]}});
    const run=await prisma.testRun.create({data:{testId:check.id,environmentId:env.id,status:'RUNNING'}});
    const metadata={scheme:'https' as const,status:200,contentType:'json' as const,
      headers:{hsts:true,accessControlAllowOrigin:'wildcard' as const,accessControlAllowCredentials:false},
      contract:{expectedStatus:200,passed:true},jsonContract:{count:2,passedCount:1}};
    const observation={...ns,runId:run.id,checkId:check.id,origin,method:'GET',path:'/items/synthetic-short-secret',metadata};
    await recordSecurityObservation({...observation,revision:1});
    assert.equal(await prisma.securityObservation.count({where:{endpointId:id}}),0);
    assert.equal((await call('PUT','',{...config,collectTraffic:true})).statusCode,200);
    const scope=await getSecurityCollectionScope(main.id,env.id);
    assert.ok(scope);
    await recordSecurityObservation({...observation,revision:scope.revision-1});
    assert.equal(await prisma.securityObservation.count({where:{endpointId:id}}),0);
    await recordSecurityObservation({...observation,revision:scope.revision});
    await recordSecurityObservation({...observation,revision:scope.revision});
    assert.equal(await prisma.securityObservation.count({where:{endpointId:id}}),1);
    const stored=await prisma.securityObservation.findFirstOrThrow({where:{endpointId:id}});
    assert.deepEqual(stored.metadata,metadata);
    await recordSecurityObservation({...observation,revision:scope.revision,metadata:{...metadata,body:'forbidden'} as unknown as typeof metadata});
    await recordSecurityObservation({...observation,revision:scope.revision,environmentId:foreignEnv.id});
    const catalog=await call('GET','/endpoints');
    assert.equal(catalog.statusCode,200);
    assert.equal(catalog.json().length,2);
    assert.doesNotMatch(catalog.body,/synthetic-short-secret|do-not-store-raw-description|outside.test|forbidden/);
    const endpoint=catalog.json().find((row:{id:string})=>row.id===id);
    assert.deepEqual(endpoint.sources,['manual','openapi','traffic']);
    assert.equal(endpoint.path,'/items/{value}');
    assert.equal(endpoint.checks[0].id,check.id);
    assert.ok(endpoint.lastObservedAt&&endpoint.hasResults);
    const second=await call('POST','/analyze',{endpointIds:[id],categories:['https','cors','contract','authorization']},editor);
    assert.equal(second.statusCode,200,second.body);
    const byRule=Object.fromEntries(second.json().map((row:{ruleId:string})=>[row.ruleId,row]));
    assert.equal(byRule['https-transport'].status,'PASS');
    assert.equal(byRule['https-tls-metadata'].status,'NOT_TESTED');
    assert.equal(byRule['cors-credentials-wildcard'].status,'PASS');
    assert.equal(byRule['contract-json-assertions'].status,'FAIL');
    assert.equal(byRule['authorization-context'].status,'NOT_TESTED');
    assert.equal((await call('POST','/analyze',{endpointIds:[id],categories:['https']},viewer)).statusCode,403);
    const history=await call('GET','/results?endpointId='+id,undefined,viewer);
    assert.equal(history.statusCode,200);
    assert.ok(history.json().length>second.json().length);
    assert.equal((await call('GET','/results?endpointId=missing')).statusCode,404);
    assert.equal((await call('PUT','',{...config,enabled:false,collectTraffic:false})).statusCode,200);
    await recordSecurityObservation({...observation,revision:scope.revision,path:'/private/anotherSecret'});
    assert.equal(await prisma.securityEndpoint.count({where:ns}),2);
    assert.equal((await call('POST','/analyze',{endpointIds:[id],categories:['https']})).statusCode,403);
    assert.equal((await call('GET','/endpoints')).statusCode,200);
  }finally{await app.close();await prisma.$disconnect();}
});
