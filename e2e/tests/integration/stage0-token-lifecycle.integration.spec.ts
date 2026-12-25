import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, test } from '../support/workspace';
import { apiBaseUrl } from '../../support/workspace-state';

test('real API and MCP enforce live membership, role and API-token revocation', async ({ workspace }, testInfo) => {
  testInfo.setTimeout(120_000);
  let otherProjectId: string | undefined;
  let viewerTokenId: string | undefined;
  let ownerTokenId: string | undefined;
  let client: Client | undefined;
  let ownerClient: Client | undefined;
  let variableId: string | undefined;
  let removed = false;
  try {
    const other = await workspace.adminApi.post('/projects', { data: { name: `Stage0 isolated B ${Date.now()}` } });
    expect(other.status()).toBe(201);
    otherProjectId = ((await other.json()) as {id:string}).id;
    const createToken = async (session: string) => {
      const response = await workspace.adminApi.post('/auth/api-tokens', {
        headers: { Authorization: `Bearer ${session}` }, data: { name: 'stage0 isolated token', expiresInDays: 1 }
      });
      expect(response.status()).toBe(201);
      return await response.json() as {id:string; token:string};
    };
    const owner = await createToken(workspace.owner.token);
    ownerTokenId = owner.id;
    const viewer = await createToken(workspace.viewer.token);
    viewerTokenId = viewer.id;
    const auth = { Authorization: `Bearer ${viewer.token}` };
    expect((await workspace.adminApi.get(`/projects/${workspace.projectId}/tests`, { headers: auth })).status()).toBe(200);
    expect((await workspace.adminApi.get(`/projects/${otherProjectId}/tests`, { headers: auth })).status()).toBe(403);
    expect((await workspace.adminApi.get(`/projects/${workspace.projectId}/tests`, {headers:{Authorization:`Bearer ${owner.token}`}})).status()).toBe(200);
    const ownerAuth = {Authorization:`Bearer ${owner.token}`};
    const memberBody = {email: `stage0-never-created-${Date.now()}@example.test`, password: 'stage0-password', role:'VIEWER'};
    expect((await workspace.adminApi.post(`/projects/${workspace.projectId}/members`, {headers:ownerAuth, data:memberBody})).status()).toBe(403);
    const variableUrl = `/projects/${workspace.projectId}/variables`;
    const secret = {name:'STAGE0_SYNTHETIC_SECRET',type:'string',value:'stage0-not-a-real-secret',secret:true};
    expect((await workspace.adminApi.post(variableUrl,{headers:ownerAuth,data:secret})).status()).toBe(403);
    const createdSecret = await workspace.adminApi.post(variableUrl,{data:secret});
    expect(createdSecret.status()).toBe(201);
    variableId = ((await createdSecret.json()) as {id:string}).id;
    expect((await workspace.adminApi.patch(`/variables/${variableId}`,{headers:ownerAuth,data:{value:'synthetic-replacement'}})).status()).toBe(403);
    expect((await workspace.adminApi.delete(`/variables/${variableId}`,{headers:ownerAuth})).status()).toBe(403);
    expect((await workspace.adminApi.patch(`/variables/${variableId}`,{data:{value:'synthetic-jwt-replacement'}})).status()).toBe(200);
    ownerClient = new Client({name:'stage0-owner-token',version:'1.0.0'});
    await ownerClient.connect(new StdioClientTransport({command:process.execPath,args:[path.join(process.cwd(),'node_modules/tsx/dist/cli.mjs'),path.join(process.cwd(),'mcp-server/src/index.ts')],env:{...process.env,WRIGHTTEST_URL:apiBaseUrl,WRIGHTTEST_API_TOKEN:owner.token} as Record<string,string>,cwd:process.cwd(),stderr:'pipe'}));
    const createSecretViaMcp = await ownerClient.callTool({name:'create_project_variable',arguments:{projectId:workspace.projectId,name:'STAGE0_SECOND_SECRET',type:'string',value:'another-synthetic-secret',secret:true}});
    expect(createSecretViaMcp.isError).toBe(true);
    const safeMetadata = await ownerClient.callTool({name:'list_project_variables',arguments:{projectId:workspace.projectId}});
    expect(safeMetadata.isError).not.toBe(true);
    expect(JSON.stringify(safeMetadata)).not.toContain('synthetic-jwt-replacement');

    const root = process.cwd();
    client = new Client({ name: 'stage0-token-lifecycle', version: '1.0.0' });
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [path.join(root, 'node_modules/tsx/dist/cli.mjs'), path.join(root, 'mcp-server/src/index.ts')],
      env: { ...process.env, WRIGHTTEST_URL: apiBaseUrl, WRIGHTTEST_API_TOKEN: viewer.token } as Record<string,string>,
      cwd: root, stderr: 'pipe'
    }));
    const list = async (projectId:string) => client!.callTool({name:'list_checks', arguments:{projectId}});
    const create = async () => client!.callTool({name:'create_check', arguments:{projectId:workspace.projectId, name:'Stage0 synthetic check', url:'data:text/html,<title>stage0</title>', steps:[], useProjectAuthentication:false}});
    expect((await list(workspace.projectId)).isError).not.toBe(true);
    expect((await list(otherProjectId!)).isError).toBe(true);
    expect((await create()).isError).toBe(true);

    const membersResponse = await workspace.adminApi.get(`/projects/${workspace.projectId}/members`);
    expect(membersResponse.status()).toBe(200);
    const members = await membersResponse.json() as Array<{id:string;email:string}>;
    const viewerMember = members.find((member) => member.email === workspace.viewer.email);
    expect(viewerMember).toBeTruthy();
    const memberUrl = `/projects/${workspace.projectId}/members/${viewerMember!.id}`;
    expect((await workspace.adminApi.patch(memberUrl,{data:{role:'EDITOR'}})).status()).toBe(200);
    expect((await create()).isError).not.toBe(true);
    expect((await workspace.adminApi.patch(memberUrl,{data:{role:'VIEWER'}})).status()).toBe(200);
    expect((await create()).isError).toBe(true);
    expect((await workspace.adminApi.delete(memberUrl)).status()).toBe(204);
    removed = true;
    expect((await workspace.adminApi.get(`/projects/${workspace.projectId}/tests`,{headers:auth})).status()).toBe(403);
    expect((await list(workspace.projectId)).isError).toBe(true);
    expect((await workspace.adminApi.delete(`/auth/api-tokens/${viewerTokenId}`, {headers:{Authorization:`Bearer ${workspace.viewer.token}`}})).status()).toBe(204);
    viewerTokenId = undefined;
    expect((await workspace.adminApi.get('/auth/me',{headers:auth})).status()).toBe(401);
    expect((await list(workspace.projectId)).isError).toBe(true);
  } finally {
    await client?.close().catch(() => undefined);
    await ownerClient?.close().catch(() => undefined);
    if (variableId) await workspace.adminApi.delete(`/variables/${variableId}`).catch(() => undefined);
    if (viewerTokenId) await workspace.adminApi.delete(`/auth/api-tokens/${viewerTokenId}`,{headers:{Authorization:`Bearer ${workspace.viewer.token}`}}).catch(() => undefined);
    if (ownerTokenId) await workspace.adminApi.delete(`/auth/api-tokens/${ownerTokenId}`).catch(() => undefined);
    if (removed) await workspace.adminApi.post(`/projects/${workspace.projectId}/members`,{data:{email:workspace.viewer.email,role:'VIEWER'}}).catch(() => undefined);
    if (otherProjectId) await workspace.adminApi.delete(`/projects/${otherProjectId}`).catch(() => undefined);
  }
});
