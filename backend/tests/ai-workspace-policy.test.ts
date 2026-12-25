
import test from 'node:test';
import assert from 'node:assert/strict';
import {workspaceJobSchema,normalizeWorkspaceTask,exactWorkspaceTarget,workspaceStep,workspaceCheckInput,exactWorkspaceCheck,
  workspacePlanVersion,makeWorkspacePlan,safeTargetLabel,workspaceOperationRegistry} from '../src/services/ai-workspace-policy';

const target='http://127.0.0.1:8123/workspace/sample';
const task={prompt:'Проверь доступность страницы '+target+'. Ожидаю HTTP 200 и пассивный анализ.',language:'ru' as const,
  providerId:'provider-test',providerRevision:1,confirmedContext:true as const};
test('workspace accepts only the one user-approved ordinary GET target; rejects expanded intent and conflicting URLs/status',()=>{
 assert.deepEqual(normalizeWorkspaceTask(workspaceJobSchema.parse(task)),{prompt:task.prompt,targetUrl:target,expectedStatus:200});
 assert.equal(normalizeWorkspaceTask(workspaceJobSchema.parse({...task,prompt:'Check HTTP 404 '+target,expectedStatus:404})).expectedStatus,404);
 for(const bad of [
  {...task,prompt:'Run POST '+target},{...task,prompt:'Сканирование '+target},
  {...task,prompt:'Скачай всё '+target},{...task,prompt:'Check API token=sample '+target},
  {...task,prompt:'Check HTTP 200 '+target+' http://localhost:8124/other'},
  {...task,expectedStatus:201},{...task,targetUrl:'http://127.0.0.1:8123/different'},
  {...task,prompt:'ordinary availability'},
 ])assert.throws(()=>normalizeWorkspaceTask(workspaceJobSchema.parse(bad)));
 for(const bad of [target+'?token=x',target+'#anchor','http://name:secret@127.0.0.1:8123/path',
   'file:///tmp/test','http://127.0.0.1:8123/%2fhidden','http://127.0.0.1:8123/a/../other',
   'http://127.0.0.1:8123/api-token','http://127.0.0.1:8123/'+'x'.repeat(30)])assert.throws(()=>exactWorkspaceTarget(bad));
 assert.equal(safeTargetLabel(target).path,'/{value}/{value}');
 assert.equal(workspaceOperationRegistry.runCheck.execute,undefined);
});

test('ordinary Check construction passes existing schema and exact reuse proof rejects changed headers, URL, redirects, auth and steps',()=>{
 const input=workspaceCheckInput('project-test','environment-test',target,200,5000);
 assert(exactWorkspaceCheck(input,'project-test','environment-test',target,200,5000));
 const step=workspaceStep(target,200,5000);
 assert.equal(step.http.followRedirects,false);assert.equal(step.http.auth.type,'none');
 assert.equal(step.http.method,'GET');assert.deepEqual(step.http.capture,[]);
 for(const altered of [
   {...input,projectId:'other'}, {...input,environmentId:'other'}, {...input,useProjectAuthentication:true},
   {...input,testData:[{name:'other'}]}, {...input,url:target+'/changed'},
   {...input,steps:[{...step,http:{...step.http,followRedirects:true}}]},
   {...input,steps:[{...step,http:{...step.http,headers:[{key:'X-Test',value:'some',enabled:true}]}}]},
   {...input,steps:[{...step,http:{...step.http,method:'POST'}}]},
   {...input,steps:[step,step]},
 ])assert(!exactWorkspaceCheck(altered,'project-test','environment-test',target,200,5000));
});

test('plan version binds immutable ordinary steps, exact target, expected status, scope and provider revision',()=>{
 const plan=makeWorkspacePlan(target,200,5000,null,'ru','Обычная проверка');
 const version=workspacePlanVersion('task-a',1,'provider-a',1,plan);
 assert.equal(version,workspacePlanVersion('task-a',1,'provider-a',1,{...plan}));
 assert.notEqual(version,workspacePlanVersion('task-a',2,'provider-a',1,plan));
 assert.notEqual(version,workspacePlanVersion('task-a',1,'provider-a',2,plan));
 assert.notEqual(version,workspacePlanVersion('task-a',1,'provider-a',1,{...plan,expectedStatus:404}));
 assert.notEqual(version,workspacePlanVersion('task-a',1,'provider-a',1,{...plan,targetUrl:target+'/other'}));
 assert.notEqual(version,workspacePlanVersion('task-a',1,'provider-a',1,{...plan,checkId:'existing'}));
 assert.deepEqual(plan.steps.map(step=>step.kind),['CREATE_CHECK','RUN_CHECK','PASSIVE_ANALYSIS','REPORT']);
});
