import {test} from 'node:test';
import assert from 'node:assert/strict';
import {selectBrowserExecutionPolicy,assertBrowserRequestPolicy,scopeBrowserAuthentication,type BrowserIsolationPermission} from '../src/services/isolated-browser-guard-policy';
const a='https://owner-qa.example.test',b='https://assets.example.test',c='https://other.example.test';
const permission:BrowserIsolationPermission={enabled:true,revision:7,origins:[a],dependencyOrigins:[b],expiresAt:new Date('2099-01-01'),requestBudget:20,requestTimeoutMs:5000,runTimeoutMs:30000,maxConcurrency:1,allowSavedAuthentication:true};
const x={permission,navigationOrigins:[a],scopeOrigins:[a,b],runtimeAvailable:true,execute:true,legacyLoopback:false,savedAuthentication:false};
test('external browser default denied; exact independent permission and dependency required; no availability fallback',()=>{
 const p=selectBrowserExecutionPolicy(x)!;assert.equal(p.revision,7);assert.deepEqual(p.primaryOrigins,[a]);assert.deepEqual(p.dependencyOrigins,[b]);
 for(const v of [{permission:null},{runtimeAvailable:false},{navigationOrigins:[b]},{navigationOrigins:[c]},{scopeOrigins:[a]},{permission:{...permission,enabled:false}},{permission:{...permission,expiresAt:new Date(0)}},{permission:{...permission,maxConcurrency:2}}])assert.throws(()=>selectBrowserExecutionPolicy({...x,...v}));
 assert.equal(selectBrowserExecutionPolicy({...x,permission:null,navigationOrigins:['http://127.0.0.1:1234'],legacyLoopback:true}),null);
 assert.throws(()=>selectBrowserExecutionPolicy({...x,permission:{...permission,enabled:false},legacyLoopback:true}));
 assert.throws(()=>selectBrowserExecutionPolicy({...x,permission:null,configuredButUnavailable:true,legacyLoopback:true}),e=>(e as {code:string}).code==='SCOPE_DENIED');
});
test('read-only dependency cannot be a navigation or mutation, regardless of scope',()=>{
 const p=selectBrowserExecutionPolicy(x)!;assert.doesNotThrow(()=>assertBrowserRequestPolicy(p,b+'/asset.js','GET','script'));
 for(const [url,method,resource] of [[b,'POST','fetch'],[b,'GET','document'],[c,'GET','script']])assert.throws(()=>assertBrowserRequestPolicy(p,url,method,resource));
});
test('saved authentication requires explicit approval; no foreign or sibling state sent',()=>{
 assert.throws(()=>selectBrowserExecutionPolicy({...x,savedAuthentication:true,permission:{...permission,allowSavedAuthentication:false}}));
 const p=selectBrowserExecutionPolicy({...x,savedAuthentication:true})!;
 const ck=(domain:string)=>({name:'fixture',value:'synthetic',domain,path:'/',expires:-1,httpOnly:true,secure:true,sameSite:'Lax' as const});
 const st={cookies:[ck('.owner-qa.example.test'),ck('.example.test'),ck('other.example.test')],origins:[{origin:a,localStorage:[]},{origin:c,localStorage:[]}]};
 const result=scopeBrowserAuthentication(st,p);assert.deepEqual(result.cookies.map(o=>o.domain),['owner-qa.example.test']);assert.deepEqual(result.origins.map(o=>o.origin),[a]);
 assert.throws(()=>scopeBrowserAuthentication(st,{...p,dependencyOrigins:['https://owner-qa.example.test:8443']}));
 assert.throws(()=>scopeBrowserAuthentication(st,{...p,allowSavedAuthentication:false}));
});

test('V2 optional assets are denied without external scope widening, nonvisual-only heavy asset omission',async()=>{
 const {blockedOptionalBrowserAsset,semanticBrowserAssetsOptional,skipSemanticHeavyAsset}=await import('../src/services/isolated-browser-guard-policy');const policy={primaryOrigins:['https://logicradar.app'],dependencyOrigins:[],revision:1,expiresAt:'2027-01-01T00:00:00Z',requestBudget:180,requestTimeoutMs:12000,runTimeoutMs:180000,maxConcurrency:1,allowSavedAuthentication:false} as const;
 assert(blockedOptionalBrowserAsset(policy as any,'https://cdn.example.net/x.png','GET','image'));assert(!blockedOptionalBrowserAsset(policy as any,'https://cdn.example.net/page','GET','document'));assert(!blockedOptionalBrowserAsset(policy as any,'https://cdn.example.net/api','GET','xhr'));assert(!blockedOptionalBrowserAsset(policy as any,'https://logicradar.app/a.png','GET','image'));assert(!blockedOptionalBrowserAsset(policy as any,'https://cdn.example.net/x.png','POST','image'));
 assert(semanticBrowserAssetsOptional('Найди цену и проверь текст'));assert(!semanticBrowserAssetsOptional('Проверь видимость изображения'));assert(!semanticBrowserAssetsOptional('Run check', [{action:'assertVisible',selector:'role=img[name="product"]'}]));assert(skipSemanticHeavyAsset(true,'GET','font'));assert(!skipSemanticHeavyAsset(true,'GET','xhr'));assert(!skipSemanticHeavyAsset(true,'POST','image'));assert(!skipSemanticHeavyAsset(false,'GET','image'));
});

test('specific analytics only is dropped before transport, no other same-origin POST ignored',async()=>{const {blockedKnownOptionalTelemetry}=await import('../src/services/isolated-browser-guard-policy');const policy={primaryOrigins:['https://all-laminate.com']} as any;const url='https://all-laminate.com/wp-json/seller-platform/v1/analytics/events';assert(blockedKnownOptionalTelemetry(true,policy,url,'POST','fetch'));for(const x of [url+'?x=1',url+'/other','https://rentteh.com/wp-json/seller-platform/v1/analytics/events','https://all-laminate.com/wp-json/seller-platform/v1/orders'])assert(!blockedKnownOptionalTelemetry(true,policy,x,'POST','fetch'));assert(!blockedKnownOptionalTelemetry(false,policy,url,'POST','fetch'));assert(!blockedKnownOptionalTelemetry(true,policy,url,'POST','document'));});
