import test from 'node:test';
import assert from 'node:assert/strict';
import {importedBusinessValuesGrounded,importedApiWorkflowIntent,parseImportedWorkflowOutput} from '../src/services/ai-workspace-api-import';
import {importedWorkflowRequestSchema,genericModelContract} from '../src/services/ai-workspace-generic-policy';

const input=importedWorkflowRequestSchema.parse({kind:'IMPORT_API_WORKFLOW',name:'Synthetic workflow',previewId:'preview-one',version:'a'.repeat(64),selections:[{key:'products',operationId:'products-op',name:'Products',expectedStatus:200,assertSchema:true,assertions:[{type:'jsonPathEquals',path:'$.products[0].price',expected:3200}],captures:[]},{key:'orders',operationId:'orders-op',name:'Order',expectedStatus:201,assertSchema:true,assertions:[],captures:[{source:'jsonPath',path:'$.orderId',saveAs:'ORDER_ID'}]}],existingChecks:[],sqlChecks:[{key:'sql',name:'Verify order',connectionName:'orders-db',sql:'SELECT price FROM fixture_orders WHERE order_id = :order_id',parameters:{order_id:'{{ORDER_ID}}'},assertion:{type:'rowCountEquals',expected:'1'}}],mappings:[{sourceKey:'orders',outputVariable:'ORDER_ID',targetKey:'sql',targetVariable:'ORDER_ID',expectedType:'string',required:true}]});
test('only explicit API import creation is routed to imported workflow planner',()=>{
 assert(importedApiWorkflowIntent('Create API tests from imported preview'));
 assert(importedApiWorkflowIntent('Создай API тесты из импортированного OpenAPI'));
 assert(!importedApiWorkflowIntent('Show API import history'));
 assert(!importedApiWorkflowIntent('Create a Browser Check without source'));
});
test('model must preserve explicitly requested business value and expected statuses',()=>{
 assert(importedBusinessValuesGrounded(input,'Expected HTTP 200, HTTP 201, price 3200 and SQL row count 1'));
 assert(importedBusinessValuesGrounded(input,'Expected HTTP 200. HTTP 201. Price 3200. SQL row count 1.'));
 assert(!importedBusinessValuesGrounded(input,'Expected HTTP 200, HTTP 201, price 3200.5 and SQL row count 1'));
 assert(!importedBusinessValuesGrounded(input,'Expected HTTP 200, HTTP 201, price -3200 and SQL row count 1'));
 assert(!importedBusinessValuesGrounded(input,'Expected HTTP 200, HTTP 201, price 13200 and SQL count 1'));
 assert(!importedBusinessValuesGrounded(input,'Expected HTTP 200, price 3200 and SQL count 1'));
});
test('typed imported request cannot contain invented raw URL or headers',()=>{
 assert.deepEqual(parseImportedWorkflowOutput({operationJson:JSON.stringify(input),explanation:'Uses imported operations.'}).input,input);
 assert.throws(()=>parseImportedWorkflowOutput({operationJson:JSON.stringify({...input,selections:[{...input.selections[0],url:'https://example.test/other'}]}),explanation:'Uses imported operations.'}));
});

import {localExistingSuiteRun} from '../src/services/ai-workspace-api-sql-authoring';
test('exact synthetic run is deterministic; server-only metadata is excluded from model contract',()=>{
 const suite={name:'v070 mixed acceptance',id:'suite-test'};
 const cmd='Run existing Suite "v070 mixed acceptance" with Suite ID suite-test on the authorized isolated synthetic staging environment. I explicitly approve exactly one POST /orders. Do not retry or repeat writes. No passive analysis now.';
 assert.deepEqual(localExistingSuiteRun(cmd,[suite]),{kind:'RUN_SUITE',suiteId:'suite-test',passive:false});
 assert.equal(localExistingSuiteRun(cmd,[{...suite,id:'different'}]),null);
 assert.equal(localExistingSuiteRun(cmd+' Create a new Check.',[suite]),null);
 assert(!genericModelContract().includes('nativeSideEffects'));
});
