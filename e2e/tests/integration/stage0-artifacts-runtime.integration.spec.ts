import { expect, test } from '../support/workspace';

async function waitForRun(api: any, id: string) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const response = await api.get(`/runs/${id}`);
    expect(response.status()).toBe(200);
    const run = await response.json();
    if (['PASSED','FAILED'].includes(run.status)) return run;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error('Synthetic run timed out');
}

test('artifact ticket is denied after project membership removal on real backend', async ({ workspace }, testInfo) => {
  testInfo.setTimeout(120_000);
  let checkId: string | undefined;
  let removed = false;
  try {
    const created = await workspace.adminApi.post(`/projects/${workspace.projectId}/tests`, {data: {
      name:'Stage0 synthetic failure', url:'data:text/html,<title>stage0 actual</title>',
      steps:[{action:'goto',value:'data:text/html,<title>stage0 actual</title>'},{action:'assertTitle',expected:'stage0 deliberate mismatch',options:{timeout:500}}],
      useProjectAuthentication:false
    }});
    expect(created.status()).toBe(201);
    checkId = (await created.json()).id;
    const started = await workspace.adminApi.post(`/tests/${checkId}/run`,{data:{}});
    expect(started.status()).toBe(202);
    const runId = (await started.json()).testRunId;
    const completed = await waitForRun(workspace.adminApi,runId);
    expect(completed.status).toBe('FAILED');
    const editorHeaders = {Authorization:`Bearer ${workspace.editor.token}`};
    const editorResponse = await workspace.adminApi.get(`/runs/${runId}`,{headers:editorHeaders});
    expect(editorResponse.status()).toBe(200);
    const editorRun = await editorResponse.json();
    const ticket = editorRun.screenshots?.[0] as string | undefined;
    expect(ticket).toMatch(/^\/api\/artifacts\?ticket=/);
    const fetched = await workspace.adminApi.get(ticket!);
    expect(fetched.status()).toBe(200);
    expect(fetched.headers()['content-type']).toContain('image/png');
    expect(fetched.headers()['cache-control']).toContain('no-store');
    const members = await (await workspace.adminApi.get(`/projects/${workspace.projectId}/members`)).json() as Array<{id:string;email:string}>;
    const editor = members.find(x=>x.email===workspace.editor.email);
    expect(editor).toBeTruthy();
    expect((await workspace.adminApi.delete(`/projects/${workspace.projectId}/members/${editor!.id}`)).status()).toBe(204);
    removed = true;
    expect((await workspace.adminApi.get(ticket!)).status()).toBe(403);
    expect((await workspace.adminApi.get(`/runs/${runId}`,{headers:editorHeaders})).status()).toBe(403);
    expect((await workspace.adminApi.get(`/runs/${runId}`)).status()).toBe(200);
  } finally {
    if (removed) await workspace.adminApi.post(`/projects/${workspace.projectId}/members`,{data:{email:workspace.editor.email,role:'EDITOR'}}).catch(()=>undefined);
    if (checkId) await workspace.adminApi.delete(`/tests/${checkId}`).catch(()=>undefined);
  }
});

test('runtime captured secret stays private and disables artifacts on real worker', async ({ workspace }, testInfo) => {
  testInfo.setTimeout(120_000);
  const value = 'stage0-synthetic-sensitive-value-48296';
  let variableId: string | undefined;
  let checkId: string | undefined;
  try {
    const v = await workspace.adminApi.post(`/projects/${workspace.projectId}/variables`,{data:{name:'STAGE0_PRIVATE',type:'string',value,secret:true}});
    expect(v.status()).toBe(201);
    variableId = (await v.json()).id;
    const created = await workspace.adminApi.post(`/projects/${workspace.projectId}/tests`,{data:{
      name:'Stage0 secret runtime', url:'about:blank', useProjectAuthentication:false,
      steps:[
        {action:'goto',value:'data:text/html,<main id="target">{{STAGE0_PRIVATE}}</main>'},
        {action:'captureValue',selector:"page.locator('#target')",captureSource:'text',saveAs:'STAGE0_CAPTURE',secret:false},
        {action:'assertText',selector:"page.locator('#target')",expected:'{{STAGE0_PRIVATE}}'}
      ]
    }});
    expect(created.status()).toBe(201);
    checkId = (await created.json()).id;
    const started = await workspace.adminApi.post(`/tests/${checkId}/run`,{data:{}});
    expect(started.status()).toBe(202);
    const run = await waitForRun(workspace.adminApi,(await started.json()).testRunId);
    expect(run.status).toBe('PASSED');
    expect(JSON.stringify(run)).not.toContain(value);
    expect(run.screenshots).toEqual([]);
    expect(run.trace?.available).toBe(false);
    const captured = run.stepResults.find((s:any)=>s.action==='captureValue')?.captured;
    expect(captured?.secret).toBe(true);
    expect(captured?.value).toBeUndefined();
  } finally {
    if (checkId) await workspace.adminApi.delete(`/tests/${checkId}`).catch(()=>undefined);
    if (variableId) await workspace.adminApi.delete(`/variables/${variableId}`).catch(()=>undefined);
  }
});
