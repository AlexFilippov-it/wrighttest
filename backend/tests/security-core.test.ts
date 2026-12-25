import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEndpoint, normalizeObservedEndpoint, parseOpenApi } from '../src/services/security-endpoints';
import { securityObservationSchema } from '../src/services/security-observation-schema';
import { analyzeSecurityObservation, categories } from '../src/services/security-rules';

const origin='https://shop.example.test';
const key=(path:string)=>({origin,method:'GET',path});
test('endpoint keys are exact, and unfamiliar observed segments never leave the normalizer',()=>{
  assert.deepEqual(normalizeEndpoint({...key('/items/{itemId}'),origin:'HTTPS://SHOP.example.test:443/'}),key('/items/{value}'));
  assert.deepEqual(normalizeObservedEndpoint(key('/api/items/shortSecret/private123'),[]),key('/api/items/{value}/{value}'));
  assert.deepEqual(normalizeObservedEndpoint(key('/custom/secret'),['/custom/{id}']),key('/custom/{value}'));
  for(const path of ['/path?secret=value','/path#fragment','/../admin','/a/%2e%2e','/a@secret','//a'])assert.throws(()=>normalizeEndpoint(key(path)));
  for(const path of ['/path?secret=value','/../admin','//a'])assert.throws(()=>normalizeObservedEndpoint(key(path),[]));
});
test('OpenAPI imports only explicit operation keys with selected origin, never external refs or descriptions',()=>{
  const parsed=parseOpenApi(origin,{openapi:'3.0.0',servers:[{url:'https://elsewhere.test'}],paths:{
    '/items/{id}':{get:{description:'synthetic sensitive text',$extra:'value'},post:{responses:{'200':{description:'secret'}}}},
    '/external':{$ref:'https://elsewhere.test/spec'},'/skipped':{get:{$ref:'https://elsewhere.test/op'}}
  }});
  assert.deepEqual(parsed,[key('/items/{value}'),{...key('/items/{value}'),method:'POST'}]);
  assert.throws(()=>parseOpenApi(origin,{swagger:'2.0',basePath:'/prefix',paths:{'/items':{get:{}}}}));
  assert.throws(()=>parseOpenApi(origin,{openapi:'3.0.0',paths:Object.fromEntries(Array.from({length:101},(_,i)=>['/p'+i,{get:{}}]))}));
});
test('evidence is typed and deterministic: unobserved, inapplicable, and public wildcard distinguished',()=>{
  const absent=analyzeSecurityObservation(undefined,categories);
  assert.ok(absent.length>=6&&absent.every(item=>item.status==='NOT_TESTED'));
  const evidence={scheme:'https',status:200,contentType:'json',headers:{accessControlAllowOrigin:'wildcard',accessControlAllowCredentials:false},cookies:{
    count:0,secureCount:0,httpOnlyCount:0,sameSiteStrictCount:0,sameSiteLaxCount:0,sameSiteNoneCount:0,sameSiteUnspecifiedCount:0},
    contract:{expectedStatus:200,passed:true},jsonContract:{count:2,passedCount:1}};
  const byRule=Object.fromEntries(analyzeSecurityObservation(evidence,categories).map(row=>[row.ruleId,row]));
  assert.equal(byRule['cors-credentials-wildcard'].status,'PASS');
  assert.equal(byRule['headers-hsts'].status,'NOT_TESTED');
  assert.equal(byRule['headers-csp'].status,'N/A');
  assert.equal(byRule['cookies-secure'].status,'N/A');
  assert.equal(byRule['authorization-context'].status,'NOT_TESTED');
  assert.equal(byRule['contract-status'].status,'PASS');
  assert.equal(byRule['contract-json-assertions'].status,'FAIL');
  assert.equal(byRule['https-tls-metadata'].status,'NOT_TESTED');
  assert.equal(analyzeSecurityObservation({...evidence,status:403,contract:{expectedStatus:403,passed:true}},['authorization'])[0].status,'PASS');
  assert.equal(analyzeSecurityObservation({...evidence,status:200,contract:{expectedStatus:403,passed:false}},['authorization'])[0].status,'FAIL');
  assert.equal(analyzeSecurityObservation({...evidence,headers:{accessControlAllowOrigin:'wildcard',accessControlAllowCredentials:true}},['cors'])[0].status,'FAIL');
  assert.equal(analyzeSecurityObservation({...evidence,scheme:'http'},['https'])[0].status,'FAIL');
  assert.equal(securityObservationSchema.safeParse({...evidence,body:'never store this'}).success,false);
  assert.equal(securityObservationSchema.safeParse({...evidence,headers:{authorization:'never store this'}}).success,false);
  assert.equal(securityObservationSchema.safeParse({...evidence,cookies:{...evidence.cookies,count:1}}).success,false);
});
