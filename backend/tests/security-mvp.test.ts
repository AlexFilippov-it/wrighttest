import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import fastifyJwt from '@fastify/jwt';
import { DEFAULT_SECURITY_LIMITS, normalizeSecurityConfiguration } from '../src/services/security-scope';
import { securityObservationSchema } from '../src/services/security-observation-schema';
import { analyzeSecurityObservation, securityRuleCatalog } from '../src/services/security-rules';
import { markHumanSession } from '../src/utils/human-session';

const names=['FixtureSession','fixturesession','__Host-fixture'];
const draft={enabled:false,collectTraffic:false,origins:[],expiresAt:null,limits:{...DEFAULT_SECURITY_LIMITS}};
const general={count:2,secureCount:1,httpOnlyCount:1,sameSiteStrictCount:1,sameSiteLaxCount:0,sameSiteNoneCount:1,sameSiteUnspecifiedCount:0,sameSiteNoneWithoutSecureCount:1};
const session={count:1,secureCount:0,httpOnlyCount:0,sameSiteStrictCount:0,sameSiteLaxCount:0,sameSiteNoneCount:1,sameSiteUnspecifiedCount:0,sameSiteNoneWithoutSecureCount:1};
const tls={validFrom:'2023-01-01T00:00:00.000Z',validTo:'2023-02-01T00:00:00.000Z',trusted:true,protocol:'TLSv1.3' as const};
const byRule=(value:unknown,categories:Parameters<typeof analyzeSecurityObservation>[1],at?:Date)=>Object.fromEntries(analyzeSecurityObservation(value,categories,at).map(r=>[r.ruleId,r]));

test('session cookie declarations are exact, bounded names only, default empty',()=>{
  assert.deepEqual(normalizeSecurityConfiguration(draft).sessionCookieNames,[]);
  assert.deepEqual(normalizeSecurityConfiguration({...draft,sessionCookieNames:names}).sessionCookieNames,names);
  for(const bad of [['Session','Session'],['Session=value'],['Session;other'],[' Session'],['A B'],[''],['a'.repeat(81)],Array.from({length:17},(_,i)=>'n'+i)])
    assert.throws(()=>normalizeSecurityConfiguration({...draft,sessionCookieNames:bad}));
});
test('certificate validity uses historical observation time, trust and version require actual known metadata',()=>{
  const past={scheme:'https',tls};
  const known=byRule(past,['https'],new Date('2023-01-15T00:00:00Z'));
  assert.equal(known['https-tls-metadata'].status,'PASS');
  assert.equal(known['https-tls-metadata'].evidence.code,'TLS_CERT_VALID_AT_OBSERVATION');
  assert.equal(known['https-tls-metadata'].evidence.validTo,tls.validTo);
  assert.equal(known['https-tls-trust'].status,'PASS');
  assert.equal(known['https-tls-protocol'].status,'PASS');
  assert.equal(byRule(past,['https'],new Date('2023-02-02T00:00:00Z'))['https-tls-metadata'].evidence.code,'TLS_CERT_EXPIRED_AT_OBSERVATION');
  assert.equal(byRule(past,['https'],new Date('2022-12-01T00:00:00Z'))['https-tls-metadata'].evidence.code,'TLS_CERT_NOT_YET_VALID_AT_OBSERVATION');
  assert.equal(byRule(past,['https'])['https-tls-metadata'].status,'NOT_TESTED');
  const unknown=byRule({scheme:'https',tls:{protocol:'unknown'}},['https'],new Date('2023-01-15T00:00:00Z'));
  for(const id of ['https-tls-metadata','https-tls-trust','https-tls-protocol'])assert.equal(unknown[id].status,'NOT_TESTED');
  const legacy=byRule({scheme:'https',tls:{trusted:false,protocol:'TLSv1.1'}},['https']);
  assert.equal(legacy['https-tls-trust'].status,'FAIL');assert.equal(legacy['https-tls-protocol'].status,'FAIL');
  const plain=byRule({scheme:'http'},['https']);
  for(const id of ['https-tls-metadata','https-tls-trust','https-tls-protocol'])assert.equal(plain[id].status,'N/A');
  assert.equal(securityObservationSchema.safeParse({scheme:'https',tls:{...tls,issuer:'do-not-store'}}).success,false);
  assert.equal(securityObservationSchema.safeParse({scheme:'https',tls:{...tls,validTo:'2022-01-01T00:00:00Z'}}).success,false);
});
test('session-cookie signals use matching aggregate only, never infer from general cookies or absence',()=>{
  const observed=byRule({scheme:'https',cookies:general,sessionCookies:session},['cookies']);
  assert.equal(observed['cookies-session-context'].status,'PASS');
  assert.equal(observed['cookies-session-secure'].evidence.count,0);
  assert.equal(observed['cookies-session-http-only'].status,'FAIL');
  assert.equal(observed['cookies-session-samesite'].evidence.code,'SESSION_SAMESITE_NONE_WITHOUT_SECURE');
  const unknown=byRule({scheme:'https',cookies:general},['cookies']);
  for(const id of ['cookies-session-context','cookies-session-secure','cookies-session-http-only','cookies-session-samesite'])assert.equal(unknown[id].status,'NOT_TESTED');
  assert.equal(securityObservationSchema.safeParse({scheme:'https',cookies:general,sessionCookies:{...session,name:'raw'}}).success,false);
  assert.equal(securityObservationSchema.safeParse({scheme:'https',sessionCookies:session}).success,false);
  assert.equal(securityObservationSchema.safeParse({scheme:'https',cookies:general,sessionCookies:{...session,secureCount:2}}).success,false);
  assert.equal(securityRuleCatalog.length,20);
});

function disposableDatabase() {
  try {
    const url=new URL(process.env.DATABASE_URL??'');
    return process.env.NODE_ENV==='test'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)&&
      /^\/(?:wrighttest_security_fixture_[A-Za-z0-9]+|wrighttest_unit_[a-f0-9]{12})$/.test(url.pathname);
  }catch{return false;}
}
test('Owner session cookie setting, current revision and passive aggregate persistence; names excluded from AI context',{
  skip:disposableDatabase()?false:'A uniquely named disposable loopback test database is required',
},async()=>{
  const {default:prisma}=await import('../src/prisma');
  const {securityConfigurationRoutes}=await import('../src/routes/security-configuration');
  const {securityCoreRoutes}=await import('../src/routes/security-core');
  const {securityAiRoutes}=await import('../src/routes/security-ai');
  const {getSecurityCollectionScope,recordSecurityObservation}=await import('../src/services/security-observations');
  const app=Fastify();await app.register(fastifyJwt,{secret:'synthetic-mvp-fixture'});
  try {
    const tag=randomUUID(),origin='https://shop.example.test';
    const project=await prisma.project.create({data:{name:'MVP'+tag}});
    const [owner,editor]=await Promise.all(['owner','editor'].map(name=>prisma.user.create({data:{email:name+tag+'@example.test',passwordHash:'fixture'}})));
    await prisma.projectMember.createMany({data:[
      {projectId:project.id,userId:owner.id,email:owner.email,role:'OWNER',status:'ACTIVE'},
      {projectId:project.id,userId:editor.id,email:editor.email,role:'EDITOR',status:'ACTIVE'},
    ]});
    const env=await prisma.environment.create({data:{projectId:project.id,name:'Fixture'}});
    const ns={projectId:project.id,environmentId:env.id};
    app.addHook('preHandler',async(req,reply)=>{
      try{await req.jwtVerify();markHumanSession(req);}catch{return reply.status(401).send({error:'Unauthorized'});}
    });
    await app.register(securityConfigurationRoutes);await app.register(securityCoreRoutes);await app.register(securityAiRoutes);
    const base=`/projects/${project.id}/security/environments/${env.id}`;
    const call=(method:'GET'|'POST'|'PUT',suffix:string,payload?:object,user=owner)=>app.inject({
      method,url:base+suffix,headers:{authorization:'Bearer '+app.jwt.sign({userId:user.id,email:user.email},{expiresIn:'5m'})},...(payload?{payload}:{})
    });
    assert.deepEqual((await call('GET','')).json().sessionCookieNames,[]);
    const config={...draft,enabled:true,collectTraffic:true,origins:[origin],expiresAt:new Date(Date.now()+3600000).toISOString()};
    assert.equal((await call('PUT','',config)).statusCode,200);
    const check=await prisma.test.create({data:{projectId:project.id,name:'Synthetic ordinary Check',url:origin,steps:[]}});
    const run=await prisma.testRun.create({data:{testId:check.id,environmentId:env.id,status:'RUNNING'}});
    const before=await getSecurityCollectionScope(project.id,env.id);assert.ok(before);
    const observation={...ns,runId:run.id,checkId:check.id,origin,method:'GET',path:'/session-secret',
      metadata:{scheme:'https' as const,cookies:general,sessionCookies:session,tls}};
    // Server refuses session aggregate while no names were configured.
    await recordSecurityObservation({...observation,revision:before.revision});
    assert.equal(await prisma.securityEndpoint.count({where:ns}),0);
    assert.equal((await call('PUT','',{...config,sessionCookieNames:names},editor)).statusCode,403);
    assert.equal((await call('PUT','',{...config,sessionCookieNames:['name=value']})).statusCode,400);
    const saved=await call('PUT','',{...config,sessionCookieNames:names});assert.equal(saved.statusCode,200,saved.body);
    assert.deepEqual(saved.json().sessionCookieNames,names);
    const after=await getSecurityCollectionScope(project.id,env.id);assert.ok(after);
    assert.deepEqual(after.sessionCookieNames,names);
    await recordSecurityObservation({...observation,revision:before.revision});
    assert.equal(await prisma.securityEndpoint.count({where:ns}),0);
    const actualReceipt=new Date('2023-01-15T00:00:00Z');
    const olderReceipt=new Date('2023-01-14T00:00:00Z');
    const oldMetadata={...observation.metadata,tls:{...tls,trusted:false}};
    // The later event can be persisted before the older response finishes.
    await Promise.all([
      recordSecurityObservation({...observation,revision:after.revision,observedAt:actualReceipt}),
      recordSecurityObservation({...observation,revision:after.revision,observedAt:olderReceipt,metadata:oldMetadata}),
    ]);
    await recordSecurityObservation({...observation,revision:after.revision,observedAt:olderReceipt,metadata:oldMetadata});
    await recordSecurityObservation({...observation,revision:after.revision,observedAt:actualReceipt,metadata:oldMetadata});
    await recordSecurityObservation({...observation,revision:after.revision,observedAt:new Date(Date.now()+3600000),metadata:oldMetadata});
    const endpoint=await prisma.securityEndpoint.findFirstOrThrow({where:ns,include:{observations:true}});
    assert.equal(endpoint.observations.length,1);
    assert.deepEqual(endpoint.observations[0].metadata,observation.metadata);
    assert.doesNotMatch(JSON.stringify(endpoint.observations[0].metadata),/FixtureSession|fixturesession|__Host-fixture/);
    assert.equal(endpoint.observations[0].observedAt.toISOString(),actualReceipt.toISOString());
    assert.equal(endpoint.lastObservedAt?.toISOString(),actualReceipt.toISOString());
    const olderRun=await prisma.testRun.create({data:{testId:check.id,environmentId:env.id,status:'RUNNING'}});
    await recordSecurityObservation({...observation,runId:olderRun.id,revision:after.revision,observedAt:olderReceipt,metadata:oldMetadata});
    const afterLateRun=await prisma.securityEndpoint.findUniqueOrThrow({where:{id:endpoint.id},include:{observations:true}});
    assert.equal(afterLateRun.observations.length,2);
    assert.equal(afterLateRun.lastObservedAt?.toISOString(),actualReceipt.toISOString());
    const analysis=await call('POST','/analyze',{endpointIds:[endpoint.id],categories:['https','cookies']});
    assert.equal(analysis.statusCode,200,analysis.body);
    const rows=Object.fromEntries(analysis.json().map((row:{ruleId:string})=>[row.ruleId,row]));
    assert.equal(rows['https-tls-metadata'].status,'PASS');
    assert.equal(rows['https-tls-metadata'].observedAt,'2023-01-15T00:00:00.000Z');
    assert.equal(rows['cookies-session-http-only'].status,'FAIL');
    const ai=await call('GET','/ai/context');assert.equal(ai.statusCode,200,ai.body);
    assert.equal(ai.json().rules.length,20);
    assert.doesNotMatch(ai.body,/FixtureSession|fixturesession|__Host-fixture|sessionCookieNames|session-secret/);
  }finally{await app.close();await prisma.$disconnect();}
});
