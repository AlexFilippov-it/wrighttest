import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AiProvider } from '@prisma/client';
import { normalizeProviderUrl,encryptAiKey,listProviderModels,completeWithProvider,callProvider,publicProvider,ProviderError,completionPayload,testProviderConnection,safeProviderErrorDetails } from '../src/services/ai-provider';
import { validateSecurityAiOutput, securityAiResponseSchema, securityAiOutputSchema } from '../src/services/security-ai-output';

test('provider destinations are explicit, HTTPS public or literal local, without credentials or URL parameters',()=>{
 for(const value of ['http://127.0.0.1:11434/v1/','http://192.168.1.10:1234/v1','http://[::1]:11434/v1','https://api.example.test/v1'])assert.doesNotThrow(()=>normalizeProviderUrl(value));
 for(const value of ['http://example.test/v1','https://169.254.169.254/v1','http://0.0.0.0/v1','https://[::ffff:127.0.0.1]/v1','https://user:pass@example.test/v1','https://example.test/v1?secret=x','https://example.test/v1#x','https://machine.internal/v1','https://192.0.2.1/v1','ftp://localhost/v1'])assert.throws(()=>normalizeProviderUrl(value),ProviderError);
});
test('encrypted credentials, model list, chat completion, abort, redirect and bounded response via local synthetic provider',async()=>{
 const previous=process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY;process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY='ab'.repeat(32);
 let hits=0,mode='ok';const secret='fixture-key-example-only';
 const server=http.createServer((req,res)=>{hits++;assert.equal(req.headers.authorization,'Bearer '+secret);if(mode==='redirect'){res.writeHead(302,{location:'/elsewhere'});res.end();return;}if(mode==='oversize'){res.end('x'.repeat(270000));return;}if(mode==='delay'){setTimeout(()=>{if(!res.destroyed)res.end('{}');},2000);return;}if(req.url==='/v1/models')res.end(JSON.stringify({data:[{id:'fixture-model'}]}));else res.end(JSON.stringify({choices:[{message:{content:mode==='echo'?JSON.stringify({secret}):mode==='empty'||mode==='refused'||mode==='truncated'?null:'OK',...(mode==='refused'?{refusal:'Synthetic refusal text'}:{})},finish_reason:mode==='truncated'?'length':'stop'}]}));});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const addr=server.address();assert(addr&&typeof addr!=='string');const url=`http://127.0.0.1:${addr.port}/v1`;const ciphertext=encryptAiKey(secret,'fixture-provider',url);const row:AiProvider={id:'fixture-provider',name:'Fixture',preset:'CUSTOM',baseUrl:url,model:'fixture-model',encryptedApiKey:ciphertext,timeoutMs:1000,maxTokens:128,revision:1,createdAt:new Date(),updatedAt:new Date()};
 try{
  assert(!ciphertext.includes(secret));assert(!JSON.stringify(publicProvider(row)).includes(ciphertext));assert.equal(publicProvider(row).hasApiKey,true);
  assert.deepEqual(await listProviderModels(row),['fixture-model']);assert.equal(await completeWithProvider(row,[{role:'user',content:'Synthetic test'}]),'OK');
  const before=hits;await assert.rejects(callProvider({...row,baseUrl:url+'/different'},'/models'),{code:'KEY_UNAVAILABLE'});assert.equal(hits,before);
  mode='redirect';await assert.rejects(listProviderModels(row),{code:'HTTP_ERROR'});assert.equal(hits,before+1);
  mode='oversize';await assert.rejects(listProviderModels(row),{code:'RESPONSE_LIMIT'});
  mode='echo';await assert.rejects(completeWithProvider(row,[{role:'user',content:'Synthetic test'}]),{code:'INVALID_RESPONSE'});
  for(const [fixture,code] of [['empty','RESPONSE_EMPTY'],['refused','RESPONSE_REFUSED'],['truncated','RESPONSE_TRUNCATED']]){mode=fixture;await assert.rejects(completeWithProvider(row,[{role:'user',content:'Synthetic test'}]),{code,message:code});}
  mode='delay';const controller=new AbortController();const pending=listProviderModels(row);await assert.rejects(pending,{code:'TIMEOUT'});
  const cancelled=completeWithProvider(row,[{role:'user',content:'Synthetic test'}],controller.signal);setTimeout(()=>controller.abort(),30);await assert.rejects(cancelled,{code:'CANCELLED'});
 }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));if(previous===undefined)delete process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY;else process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY=previous;}
});
test('AI result validates structured known-only plans; prose and empty plans never trigger execution',()=>{
 const endpoints=new Set(['fixture-endpoint']),rules=new Set(['contract-status']);const valid={summary:'Stored evidence only',recommendations:['Review observed result'],plan:{items:[{endpointId:'fixture-endpoint',ruleIds:['contract-status'],priority:'LOW',rationale:'Review original assertion'}],additionalObservations:[]}};
 assert.deepEqual(validateSecurityAiOutput(JSON.stringify(valid),endpoints,rules),valid);
 assert.equal(validateSecurityAiOutput(JSON.stringify({...valid,plan:{items:[],additionalObservations:[]}}),endpoints,rules).plan.items.length,0);
 for(const item of [{...valid.plan.items[0],endpointId:'foreign'},{...valid.plan.items[0],ruleIds:['unknown']},{...valid.plan.items[0],command:'curl'}])assert.throws(()=>validateSecurityAiOutput(JSON.stringify({...valid,plan:{items:[item],additionalObservations:[]}}),endpoints,rules));
 assert.throws(()=>validateSecurityAiOutput(JSON.stringify({...valid,summary:'wts_abcdefghijklmnopqrstuvwxyz'}),endpoints,rules));
});

test('official OpenAI uses max_completion_tokens while local compatible servers retain max_tokens',()=>{
 const base={id:'fixture',name:'Fixture',preset:'CUSTOM',baseUrl:'https://api.openai.com/v1',model:'gpt-6-luna',encryptedApiKey:null,timeoutMs:1000,maxTokens:2048,revision:1,createdAt:new Date(),updatedAt:new Date()};const messages=[{role:'user' as const,content:'OK'}];
 const openai=completionPayload(base,messages,128);assert.equal(openai.max_completion_tokens,128);assert(!('max_tokens' in openai));
 const local=completionPayload({...base,baseUrl:'http://127.0.0.1:11434/v1'},messages,128);assert.equal(local.max_tokens,128);assert(!('max_completion_tokens' in local));
});

test('Luna schema and safe plan diagnostics distinguish invalid fields without retaining model text',()=>{
 const endpoints=new Set(['fixture-endpoint']),rules=new Set(['contract-status']);
 const valid={summary:'Stored evidence only',recommendations:['Review observed result'],plan:{items:[{endpointId:'fixture-endpoint',ruleIds:['contract-status'],priority:'LOW',rationale:'Review original assertion'}],additionalObservations:[]}};
 const item=valid.plan.items[0];
 const cases:[unknown,string][]=[
  ['not JSON','PLAN_JSON_INVALID'],
  [{...valid,summary:'a'.repeat(2001)},'PLAN_SUMMARY_INVALID'],
  [{...valid,recommendations:['a'.repeat(501)]},'PLAN_RECOMMENDATIONS_INVALID'],
  [{...valid,plan:{...valid.plan,additionalObservations:[42]}},'PLAN_OBSERVATIONS_INVALID'],
  [{...valid,plan:{...valid.plan,items:[{...item,priority:'medium'}]}},'PLAN_ITEM_PRIORITY_INVALID'],
  [{...valid,plan:{...valid.plan,items:[{...item,command:'unexpected'}]}},'PLAN_ITEM_FIELDS_INVALID'],
  [{...valid,plan:{...valid.plan,items:[{...item,endpointId:'invalid space'}]}},'PLAN_ITEM_ENDPOINT_INVALID'],
  [{...valid,plan:{...valid.plan,items:[{...item,ruleIds:[]}]}},'PLAN_ITEM_RULES_INVALID'],
  [{...valid,plan:{...valid.plan,items:[{...item,rationale:'x'.repeat(501)}]}},'PLAN_ITEM_RATIONALE_INVALID'],
  [{...valid,plan:{...valid.plan,items:Array(21).fill(item)}},'PLAN_ITEMS_INVALID'],
  [{...valid,plan:{...valid.plan,items:[{...item,endpointId:'private-id'}]}},'PLAN_UNKNOWN_ENDPOINT'],
  [{...valid,plan:{...valid.plan,items:[{...item,ruleIds:['private-rule']}]}},'PLAN_UNKNOWN_RULE'],
  [{...valid,'private-unknown-key':'do not leak'},'PLAN_SCHEMA_INVALID'],
  [{...valid,summary:'Bearer secretvalue01234567890123456789'},'PLAN_SENSITIVE'],
 ];
 for(const [value,code] of cases){
  assert.throws(()=>validateSecurityAiOutput(typeof value==='string'?value:JSON.stringify(value),endpoints,rules),{code,message:code});
 }
 assert.throws(()=>validateSecurityAiOutput('a'.repeat(65537),endpoints,rules),{code:'PLAN_TOO_LARGE'});
 const schema=securityAiResponseSchema(endpoints,rules);
 const base:AiProvider={id:'fixture',name:'Fixture',preset:'CUSTOM',baseUrl:'https://api.openai.com/v1',model:'gpt-6-luna',encryptedApiKey:null,timeoutMs:1000,maxTokens:2048,revision:1,createdAt:new Date(),updatedAt:new Date()};
 const messages=[{role:'user' as const,content:'JSON'}];
 assert.deepEqual(completionPayload(base,messages,2048,schema).response_format,{type:'json_schema',json_schema:{name:'security_analysis',strict:true,schema}});
 assert(!('response_format' in completionPayload({...base,baseUrl:'http://127.0.0.1:11434/v1'},messages,2048,schema)));
 assert(!('response_format' in completionPayload({...base,model:'other'},messages,2048,schema)));
 assert(!('response_format' in completionPayload(base,messages,128)));
 assert.match(JSON.stringify(schema),/"enum":\["fixture-endpoint"\]/);
 assert.match(JSON.stringify(schema),/"enum":\["contract-status"\]/);
});

test('schema-valid duplicate proposals merge without losing rule IDs or weakening context checks',()=>{
 const endpoints=new Set(['fixture-endpoint','fixture-other']),rules=new Set(['contract-status','contract-json-assertions','headers-csp']);
 const original={summary:'Stored observations',recommendations:[],plan:{items:[
  {endpointId:'fixture-endpoint',ruleIds:['contract-status','contract-status'],priority:'LOW',rationale:'Review status'},
  {endpointId:'fixture-endpoint',ruleIds:['contract-json-assertions','contract-status'],priority:'HIGH',rationale:'Review contract'},
  {endpointId:'fixture-other',ruleIds:['headers-csp'],priority:'MEDIUM',rationale:'Review header'}],additionalObservations:[]}};
 const result=validateSecurityAiOutput(JSON.stringify(original),endpoints,rules);
 assert.equal(result.plan.items.length,2);
 assert.deepEqual(result.plan.items[0].ruleIds,['contract-status','contract-json-assertions']);
 assert.equal(result.plan.items[0].priority,'HIGH');
 assert.match(result.plan.items[0].rationale,/Review contract/);
 assert.match(result.plan.items[0].rationale,/Review status/);
 assert.equal(securityAiOutputSchema.safeParse(result).success,true);
 assert.throws(()=>validateSecurityAiOutput(JSON.stringify({...original,plan:{...original.plan,items:[...original.plan.items,{...original.plan.items[0],ruleIds:['wrong-id']}]}}),endpoints,rules),{code:'PLAN_UNKNOWN_RULE'});
 const unicode={...original,plan:{...original.plan,items:[{...original.plan.items[0],rationale:'😀'.repeat(500)}]}};
 const accepted=validateSecurityAiOutput(JSON.stringify(unicode),endpoints,rules);
 assert(accepted.plan.items[0].rationale.length<=500);assert(accepted.plan.items[0].rationale.endsWith('…'));
 assert(!/[\\uD800-\\uDBFF]$/.test(accepted.plan.items[0].rationale));
 const long={...original,plan:{...original.plan,items:[{...original.plan.items[0],rationale:'A'.repeat(500)},{...original.plan.items[1],rationale:'B'.repeat(500)}]}};
 const merged=validateSecurityAiOutput(JSON.stringify(long),endpoints,rules);
 assert(merged.plan.items[0].rationale.length<=500);assert.equal(merged.plan.items[0].ruleIds.length,2);
});

test('stored provider error details expose only transport-allowlisted diagnostics',()=>{
 assert.deepEqual(safeProviderErrorDetails(new ProviderError('HTTP_ERROR',401,'invalid_api_key','model')),{providerStatus:401,providerCode:'invalid_api_key',providerParam:'model'});
 assert.deepEqual(safeProviderErrorDetails(new ProviderError('HTTP_ERROR',500,'private-provider-value','credential')),{providerStatus:500});
 assert.deepEqual(safeProviderErrorDetails(new ProviderError('TIMEOUT',500,'invalid_api_key','model')),{});
 assert.deepEqual(safeProviderErrorDetails(new Error('private upstream body')),{});
});

test('provider token telemetry is bounded, numeric, consistent or absent',async()=>{
 const {providerTokenUsage}=await import('../src/services/ai-provider');
 assert.deepEqual(providerTokenUsage({usage:{prompt_tokens:120,completion_tokens:30,total_tokens:150,extra:'ignored'}}),{promptTokens:120,completionTokens:30,totalTokens:150});
 for(const value of [{},{usage:null},{usage:{prompt_tokens:1,completion_tokens:2,total_tokens:4}},{usage:{prompt_tokens:'1',completion_tokens:0,total_tokens:1}},{usage:{prompt_tokens:1.5,completion_tokens:1,total_tokens:2.5}},{usage:{prompt_tokens:10000001,completion_tokens:1,total_tokens:10000002}}])assert.equal(providerTokenUsage(value),undefined);
});
