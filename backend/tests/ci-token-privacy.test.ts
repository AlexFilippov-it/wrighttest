import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sanitizeRunDiagnostic,hasArtifactSensitiveUrl} from '../src/utils/run-output-privacy';
import {serializeRequestForLog} from '../src/utils/request-logging';
import {RunResultSecretRedactor} from '../src/utils/run-result-secret-redaction';
import {safeWorkspaceText} from '../src/services/ai-workspace-policy';
import {validateSecurityAiOutput} from '../src/services/security-ai-output';
import {safeDiagnosticText,sanitizeToolOutput} from '../../mcp-server/src/output-privacy';
const tokens=['wtm_','wts_','wtc_'].map(prefix=>prefix+'A'.repeat(42)+'-');
test('all three bearer token profiles are removed from nested Run and MCP diagnostics, including embedded/trailing characters',()=>{
 for(const token of tokens){const input={detail:'prefix'+token+' suffix',[token]:'https://fixture.test/'+token};const run=JSON.stringify(sanitizeRunDiagnostic(input));const mcp=JSON.stringify(sanitizeToolOutput(input));assert(!run.includes(token));assert(!mcp.includes(token));assert(!safeDiagnosticText('prefix'+token+' suffix').includes(token));assert(hasArtifactSensitiveUrl('https://fixture.test/'+token));}
 assert.equal(sanitizeRunDiagnostic('ordinary fixture data'),'ordinary fixture data');assert.equal(safeDiagnosticText('ordinary fixture data'),'ordinary fixture data');
});
test('workspace and Security AI reject CI tokens in raw, nested and escaped output',()=>{
 for(const token of tokens){assert.equal(safeWorkspaceText('prefix'+token,100),null);const plan={summary:'Synthetic '+token,recommendations:[],plan:{items:[],additionalObservations:[]}};assert.throws(()=>validateSecurityAiOutput(JSON.stringify(plan),new Set(),new Set()),{code:'PLAN_SENSITIVE'});const escaped=JSON.stringify(plan).replace(token,token.replace('_','\\u005f'));assert.throws(()=>validateSecurityAiOutput(escaped,new Set(),new Set()),{code:'PLAN_SENSITIVE'});}
 assert.equal(safeWorkspaceText('Synthetic ordinary review',100),'Synthetic ordinary review');
});

test('captured bearer-shaped literals mark previously ordinary aliases and restrict artifact classification before persistence',()=>{
 for(const token of tokens){const input=new RunResultSecretRedactor({projectVariables:{UNRELATED:'x'+token}});assert(input.hasSensitiveValues);assert(!input.text('prefix'+token).includes(token));const r=new RunResultSecretRedactor();const rows=[{index:1,action:'executeSql',status:'passed',database:{rowCount:1,rows:[{item:token}]}},{index:2,action:'captureValue',status:'passed',captured:{variableName:'ORDINARY',secret:false,value:token}}];r.observeTokenLiterals(rows);assert(r.hasSensitiveValues);const clean=r.stepResults(rows);assert(!JSON.stringify(clean).includes(token));assert.equal(clean[0].database?.rowCount,1);assert.equal(clean[1].captured?.secret,true);const entries=[{name:'ORDINARY',value:token,secret:false,type:'string',source:'runtime'}] as any;assert.equal(r.handoffEntries(entries)[0].secret,true);assert.equal(entries[0].value,token);}
});

test('request logging strips query and masks token-shaped route path/host strings',()=>{for(const token of tokens){const row=serializeRequestForLog({method:'GET',url:'/invalid/'+token+'?ticket=synthetic',hostname:token+'.example.test',ip:'127.0.0.1',socket:{}} as any);assert(!JSON.stringify(row).includes(token));assert(!row.url.includes('ticket'));}});
