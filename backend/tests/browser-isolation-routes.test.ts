import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import Fastify from 'fastify';
import fastifyJwt from '@fastify/jwt';
import {markHumanSession} from '../src/utils/human-session';
import {DEFAULT_BROWSER_ISOLATION_LIMITS,readBrowserIsolation} from '../src/services/browser-isolation-settings';
import {DEFAULT_SECURITY_LIMITS} from '../src/services/security-scope';

function disposableDatabase() {
 try {
  const url = new URL(process.env.DATABASE_URL ?? '');
  return ['localhost','127.0.0.1','[::1]'].includes(url.hostname) &&
    /^\/(?:wrighttest_browser_fixture_[A-Za-z0-9]+|wrighttest_unit_[a-f0-9]{12})$/.test(url.pathname) && process.env.NODE_ENV==='test';
 }catch{return false;}
}
test('isolated settings API: human Owner only, exact namespace, revision and scope checks, reliable revocation',{
 skip:disposableDatabase()?false:'A uniquely named disposable loopback test database is required',
},async()=>{
 const {default:prisma}=await import('../src/prisma');
 const {browserIsolationRoutes}=await import('../src/routes/browser-isolation');
 const app=Fastify();
 await app.register(fastifyJwt,{secret:'synthetic-browser-isolation-fixture-secret'});
 try{
  const tag=randomUUID();
  const [main,foreign]=await Promise.all(['main','foreign'].map(name=>prisma.project.create({data:{name:name+tag}})));
  const [owner,editor,viewer,stranger]=await Promise.all(['owner','editor','viewer','stranger'].map(name=>prisma.user.create({data:{email:name+tag+'@example.test',passwordHash:'synthetic-only'}})));
  await prisma.projectMember.createMany({data:[
   ...[{actor:owner,role:'OWNER' as const},{actor:editor,role:'EDITOR' as const},{actor:viewer,role:'VIEWER' as const}].map(({actor,role})=>({projectId:main.id,userId:actor.id,email:actor.email,role,status:'ACTIVE' as const})),
   {projectId:foreign.id,userId:owner.id,email:owner.email,role:'OWNER',status:'ACTIVE'}
  ]});
  const env=await prisma.environment.create({data:{projectId:main.id,name:'main',variables:{DEMO:'unchanged'}}});
  const other=await prisma.environment.create({data:{projectId:main.id,name:'other'}});
  const foreignEnv=await prisma.environment.create({data:{projectId:foreign.id,name:'foreign'}});
  const ns={projectId:main.id,environmentId:env.id};
  const where={projectId_environmentId:ns};
  const primary='https://app.example.com',dependency='https://assets.example.com';
  const scopeExpiry=new Date(Date.now()+3600_000);
  await prisma.securityConfiguration.create({data:{...ns,enabled:true,collectTraffic:true,origins:[primary,dependency],expiresAt:scopeExpiry,updatedById:owner.id,...DEFAULT_SECURITY_LIMITS}});
  app.addHook('preHandler',async(req,reply)=>{
   if(req.headers.authorization==='Bearer wtm_synthetic_owner'||req.headers.authorization==='Bearer wts_synthetic_owner') {
     req.user={userId:owner.id,email:owner.email,authMethod:'apiToken'};return;
   }
   try {await req.jwtVerify();markHumanSession(req);}catch{return reply.status(401).send({error:'Unauthorized'});}
  });
  await app.register(browserIsolationRoutes);
  const url=(projectId=main.id,environmentId=env.id)=>'/projects/'+projectId+'/security/environments/'+environmentId+'/browser-isolation';
  const headers=(actor:typeof owner)=>({authorization:'Bearer '+app.jwt.sign({userId:actor.id,email:actor.email},{expiresIn:'5m'})});
  const input={enabled:true,origins:[primary],dependencyOrigins:[dependency],expiresAt:new Date(Date.now()+1800_000).toISOString(),
    ...DEFAULT_BROWSER_ISOLATION_LIMITS,allowSavedAuthentication:true,revision:0};
  const get=(actor=owner,path=url())=>app.inject({method:'GET',url:path,headers:headers(actor)});
  const put=(payload:unknown,actor=owner,path=url())=>app.inject({method:'PUT',url:path,headers:headers(actor),payload:payload as object});
  const revoke=(actor=owner,path=url())=>app.inject({method:'DELETE',url:path,headers:headers(actor)});
  const initial=await get();
  assert.equal(initial.statusCode,200);assert.equal(initial.json().enabled,false);assert.equal(initial.json().revision,0);assert.equal(initial.json().allowSavedAuthentication,false);
  assert.equal(await prisma.browserIsolationConfiguration.count(),0,'GET is read-only');
  for(const actor of [editor,viewer]){assert.equal((await get(actor)).statusCode,200);assert.equal((await put(input,actor)).statusCode,403);assert.equal((await revoke(actor)).statusCode,403);}
  assert.equal((await get(stranger)).statusCode,403);
  for(const method of ['GET','PUT','DELETE'] as const)for(const token of ['wtm_synthetic_owner','wts_synthetic_owner']){
    assert.equal((await app.inject({method,url:url(),headers:{authorization:'Bearer '+token,'x-role':'OWNER','x-source':'human-session'},...(method==='PUT'?{payload:input}:{})})).statusCode,403);
  }
  assert.equal((await get(owner,url(main.id,foreignEnv.id))).statusCode,404);
  assert.equal((await put(input,owner,url(main.id,foreignEnv.id))).statusCode,404);
  assert.equal((await revoke(owner,url(main.id,foreignEnv.id))).statusCode,404);
  assert.equal((await put(input,owner,url(main.id,other.id))).statusCode,422,'No matching scope');
  for(const values of [{dependencyOrigins:['https://foreign.example.com']},{expiresAt:new Date(Date.now()+7200_000).toISOString()},{requestBudget:21}])
    assert.equal((await put({...input,...values})).statusCode,422);
  assert.equal((await put({...input,origins:['http://127.0.0.1']})).statusCode,400);
  const saved=await put(input);assert.equal(saved.statusCode,200,saved.body);
  const result=saved.json();assert.equal(result.permissionCurrent,true);assert.equal(result.revision,1);assert.equal(result.allowSavedAuthentication,true);
  assert.equal(saved.headers['cache-control'],'private, no-store');assert.equal(result.updatedById,undefined);
  assert.equal((await get(viewer)).json().revision,1);
  assert.equal((await readBrowserIsolation(prisma,ns))?.revision,1);
  assert.equal((await put(input)).statusCode,409,'Stale save denied');
  await prisma.securityConfiguration.update({where,data:{origins:[primary],revision:{increment:1}}});
  assert.equal((await get()).json().permissionCurrent,false);
  assert.equal(await readBrowserIsolation(prisma,ns),null,'No dependency expansion after scope narrowing');
  const revoked=await revoke();assert.equal(revoked.statusCode,200,revoked.body);
  assert.equal(revoked.json().enabled,false);assert.equal(revoked.json().allowSavedAuthentication,false);assert.equal(revoked.json().revision,2);
  assert.equal(await readBrowserIsolation(prisma,ns),null);
  const record=await prisma.browserIsolationConfiguration.findUniqueOrThrow({where});
  assert.equal(record.updatedById,owner.id);assert.equal(record.revision,2);
  assert.equal((await put({...input,revision:1})).statusCode,409,'Pre-revocation draft cannot re-enable');
  assert.deepEqual((await prisma.environment.findUniqueOrThrow({where:{id:env.id}})).variables,{DEMO:'unchanged'});
  await assert.rejects(prisma.browserIsolationConfiguration.create({data:{projectId:main.id,environmentId:foreignEnv.id,updatedById:owner.id}}));
  await assert.rejects(prisma.browserIsolationConfiguration.update({where,data:{maxConcurrency:2}}));
  await prisma.projectMember.updateMany({where:{projectId:main.id,userId:owner.id},data:{role:'EDITOR'}});
  assert.equal((await put({...input,revision:2})).statusCode,403);assert.equal((await revoke()).statusCode,403);
 }finally{await app.close();await prisma.$disconnect();}
});
