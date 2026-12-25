import {test} from 'node:test';
import assert from 'node:assert/strict';
import {boundedWorkspacePlannerContext,WORKSPACE_CONTEXT_WIRE_LIMIT} from '../src/services/ai-workspace-context-budget';
const wire=(x:unknown)=>Buffer.byteLength(JSON.stringify(JSON.stringify(x)));
const core={request:'Проверь последнее бронирование',approvedOrigins:['http://127.0.0.1:19000'],dialogue:[{checkId:'check-59',runId:'run-39'}]};
test('keeps current prompt and original full small rows; ignores unexpected projection categories',()=>{
  const checks=[{id:'one',steps:[{action:'httpRequest'}]}];
  const ctx=boundedWorkspacePlannerContext(core,{checks,irrelevant:['not a planner field']});
  assert.deepEqual(ctx.checks,checks);assert.deepEqual(ctx.contextWindow,{truncated:false,omitted:{},detailReduced:{}});
  assert.deepEqual(ctx.dialogue,core.dialogue);assert.equal(ctx.request,core.request);assert(!('irrelevant' in ctx));
});
test('large permissible inventory fits provider envelope; preserves identities and prioritizes dialogue refs',()=>{
  const steps=Array.from({length:40},(_,index)=>({index,action:'httpRequest',method:'GET',assertionTypes:['statusEquals','jsonPathExists']}));
  const facts=Array.from({length:40},(_,index)=>({index,action:'httpRequest',status:'passed',passed:true,httpStatus:200,assertions:[{type:'statusEquals',passed:true},{type:'jsonPathExists',passed:true}]}));
  const inv={checks:Array.from({length:60},(_,i)=>({id:'check-'+i,name:'Demo '+i,steps})),recentRuns:Array.from({length:40},(_,i)=>({id:'run-'+i,status:'PASSED',steps:facts})),rules:[{id:'passive'}]};
  assert(wire(inv)>262144);
  const ctx=boundedWorkspacePlannerContext(core,inv);
  assert(wire(ctx)<=WORKSPACE_CONTEXT_WIRE_LIMIT);
  const checks=ctx.checks as typeof inv.checks;const runs=ctx.recentRuns as typeof inv.recentRuns;
  assert.equal(checks.length,60);assert.equal(runs.length,40);assert.deepEqual(checks[0],inv.checks[59]);assert.deepEqual(runs[0],inv.recentRuns[39]);
  assert.deepEqual(ctx.rules,inv.rules);assert((ctx.contextWindow as {truncated:boolean}).truncated);
  assert.equal(inv.checks[0].id,'check-0'); // no mutation
});
test('counts UTF-8/escaping exactly, preserves representation of omitted rows and small categories',()=>{
  const names=Array.from({length:60},(_,i)=>({id:String(i),name:'😀"\\'.repeat(5000)}));
  const ctx=boundedWorkspacePlannerContext(core,{checks:names,databaseConnections:[{id:'read-only'}],rules:[{id:'r'}]});
  assert(wire(ctx)<=WORKSPACE_CONTEXT_WIRE_LIMIT);
  const w=ctx.contextWindow as {omitted:Record<string,number>};
  assert(w.omitted.checks>0);assert.equal(w.omitted.checks+(ctx.checks as unknown[]).length,60);
  assert.deepEqual(ctx.databaseConnections,[{id:'read-only'}]);assert.deepEqual(ctx.rules,[{id:'r'}]);
});
