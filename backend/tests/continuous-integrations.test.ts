import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHmac} from 'node:crypto';
import {deliverNotification,sealIntegrationConfig,openIntegrationConfig,signedWebhook,IntegrationError,type IntegrationWire,type SafeDeliveryPayload} from '../src/services/continuous-integrations';
import {createExternalIssue,lookupExternalIssue,providerIssuePayload} from '../src/services/continuous-issue-adapters';
const payload:SafeDeliveryPayload={eventId:'fixture-event-1',kind:'OPEN',projectId:'test-project',monitorId:'test-monitor',incidentId:'test-incident',occurredAt:'2026-12-29T10:00:00.000Z',occurrence:2,verdict:'FAIL'};
const slack={webhookUrl:'https://hooks.slack.com/services/WT09/WT09/WT09_fixture_fake_token'};
const telegram={botToken:'900009:WT09_fixture_fake_bot_token',chatId:'-100900009'};
const webhook={url:'https://example.test/quality',signingSecret:'fixture-signing-secret-not-a-real-key-00001'};
const jira={siteUrl:'https://wt09-fixture.atlassian.net',email:'qa@example.test',apiToken:'synthetic-jira-api-token-nonreal',projectKey:'WTQA',issueTypeId:'10001'};
const linear={apiKey:'synthetic-linear-api-token-nonreal',teamId:'5b2ebbdb-d36b-40ef-a792-99f83d263177'};
const issueId='291041d7-fc78-4d08-9fd6-29a1be645176';
const fields={title:'Synthetic quality failure',description:'Observed assertion failed.\nCorrelation: WT-0123456789abcdef0123456789abcdef'};
const metadata={fields:['summary','description'].map(fieldId=>({fieldId,required:true,hasDefaultValue:false,operations:['set']})),startAt:0,maxResults:50,total:2};
test('integration config encryption binds project, destination, type and revision; no raw credential in envelope',()=>{
 const previous=process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY;process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY='aa'.repeat(32);
 try{const cipher=sealIntegrationConfig('project','channel','slack',1,slack);assert(!cipher.includes(slack.webhookUrl));assert.deepEqual(openIntegrationConfig('project','channel','slack',1,cipher),slack);for(const [p,c,v]of [['other','channel',1],['project','other',1],['project','channel',2]] as const)assert.throws(()=>openIntegrationConfig(p,c,'slack',v,cipher),IntegrationError);}
 finally{if(previous===undefined)delete process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY;else process.env.DATABASE_CREDENTIALS_ENCRYPTION_KEY=previous;}
});
test('faithful local HTTP protocol sink: Slack, Telegram, webhook, Jira v3/ADF, Linear GraphQL and ambiguous outcomes',async t=>{
 let mode='success',jiraCreates=0,linearCreates=0,slackSends=0,telegramSends=0,webhookSends=0,metadataRequests=0;
 const prior=process.env.WRIGHTTEST_INTEGRATION_WEBHOOK_URLS;process.env.WRIGHTTEST_INTEGRATION_WEBHOOK_URLS=JSON.stringify([webhook.url]);
 const server=createServer(async(req,res)=>{
  try{
   const chunks=[];for await(const chunk of req)chunks.push(chunk);const raw=Buffer.concat(chunks).toString('utf8');const url=new URL(req.url!,'http://127.0.0.1');const host=req.headers['x-fixture-logical-host'];const send=(status:number,body:any,headers:Record<string,string>={})=>{res.writeHead(status,headers);res.end(typeof body==='string'?body:JSON.stringify(body));};
   if(host==='hooks.slack.com'){assert.equal(req.method,'POST');assert.equal(url.pathname,new URL(slack.webhookUrl).pathname);assert.equal(JSON.parse(raw).unfurl_links,false);slackSends++;if(mode==='slack429')return send(429,'rate limited',{'Retry-After':'4'});if(mode==='bad200')return send(200,'not ok');if(mode==='drop'){req.socket.destroy();return;}return send(200,'ok');}
   if(host==='api.telegram.org'){assert.equal(url.pathname,'/bot'+telegram.botToken+'/sendMessage');const p=JSON.parse(raw);assert.equal(p.chat_id,telegram.chatId);assert.equal(p.parse_mode,undefined);telegramSends++;if(mode==='telegram429')return send(429,{ok:false,error_code:429,parameters:{retry_after:7}});if(mode==='bad200')return send(200,{ok:false,error_code:403});return send(200,{ok:true,result:{message_id:123}});}
   if(host==='example.test'){assert.equal(url.pathname,'/quality');assert.equal(req.headers['x-wrighttest-event-id'],payload.eventId);const ts=req.headers['x-wrighttest-timestamp'];assert.equal(req.headers['x-wrighttest-signature'],'sha256='+createHmac('sha256',webhook.signingSecret).update(ts+'.'+raw).digest('hex'));assert.deepEqual(JSON.parse(raw),payload);webhookSends++;return send(204,'');}
   if(host==='wt09-fixture.atlassian.net'){
    assert.equal(req.headers.authorization,'Basic '+Buffer.from(jira.email+':'+jira.apiToken).toString('base64'));
    if(url.pathname.includes('createmeta')){metadataRequests++;assert.equal(req.method,'GET');assert.equal(url.pathname,'/rest/api/3/issue/createmeta/WTQA/issuetypes/10001');return send(200,mode==='required'?{...metadata,total:3,fields:[...metadata.fields,{fieldId:'customfield_99999',required:true,hasDefaultValue:false,operations:['set']}]}:metadata);}
    if(req.method==='GET'){assert.equal(url.pathname,'/rest/api/3/issue/WTQA-1');return send(200,{id:'10000',key:'WTQA-1',fields:{project:{key:mode==='cross'?'OTHER':'WTQA'}}});}
    jiraCreates++;assert.equal(url.pathname,'/rest/api/3/issue');assert.deepEqual(JSON.parse(raw),providerIssuePayload('jira',jira,fields));
    if(mode==='drop'){req.socket.destroy();return;}if(mode==='forbidden')return send(403,{errorMessages:['private canary']});if(mode==='jira429')return send(429,{}, {'Retry-After':'5'});return send(201,{id:'10000',key:'WTQA-1',self:'https://ignored.example/secret'});
   }
   if(host==='api.linear.app'){assert.equal(req.headers.authorization,linear.apiKey);assert.equal(url.pathname,'/graphql');const p=JSON.parse(raw);if(p.query.includes('mutation')){linearCreates++;assert.deepEqual(p,providerIssuePayload('linear',linear,fields));if(mode==='errors')return send(200,{errors:[{message:'private canary'}]});if(mode==='partial')return send(200,{data:{issueCreate:{success:true,issue:{id:issueId}}},errors:[{message:'private canary'}]});if(mode==='linear429')return send(429,{errors:[{extensions:{code:'RATELIMITED'}}]},{'Retry-After':'6'});return send(200,{data:{issueCreate:{success:true,issue:{id:issueId,identifier:'WTQA-2',url:'https://linear.app/fixture/issue/WTQA-2/synthetic',team:{id:linear.teamId}}}}});}return send(200,{data:{issue:{id:issueId,identifier:'WTQA-2',url:'https://linear.app/fixture/issue/WTQA-2/synthetic',team:{id:mode==='cross'?'wrong-team':linear.teamId}}}});}
   throw Error('unapproved logical fixture');
  }catch{res.writeHead(500);res.end('fixture contract rejected');}
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const a=server.address();assert(a&&typeof a!=='string');const sink='http://127.0.0.1:'+a.port;
 t.after(async()=>{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));if(prior===undefined)delete process.env.WRIGHTTEST_INTEGRATION_WEBHOOK_URLS;else process.env.WRIGHTTEST_INTEGRATION_WEBHOOK_URLS=prior;});
 // Test-only injected transport. The actual generated provider request is observed
 // by a real loopback HTTP protocol sink, never addressed to a real provider.
 const wire:IntegrationWire=async(r)=>{const u=new URL(r.url),response=await fetch(sink+u.pathname+u.search,{method:r.method,headers:{...r.headers,'x-fixture-logical-host':u.hostname},...(r.body===undefined?{}:{body:r.body}),redirect:'error'});return {status:response.status,body:await response.text(),headers:Object.fromEntries(response.headers)};};
 assert.equal((await deliverNotification('slack',slack,payload,wire)).status,'DELIVERED');
 assert.equal((await deliverNotification('telegram',telegram,payload,wire)).status,'DELIVERED');
 assert.equal((await deliverNotification('webhook',webhook,payload,wire)).status,'DELIVERED');
 mode='bad200';assert.equal((await deliverNotification('slack',slack,payload,wire)).status,'UNKNOWN');assert.equal((await deliverNotification('telegram',telegram,payload,wire)).status,'FAILED');
 mode='slack429';assert((await deliverNotification('slack',slack,payload,wire)).retryMs!>=4000);
 mode='telegram429';assert((await deliverNotification('telegram',telegram,payload,wire)).retryMs!>=7000);
 mode='drop';assert.equal((await deliverNotification('slack',slack,payload,wire)).status,'UNKNOWN');
 mode='success';const j=await createExternalIssue('jira',jira,fields,wire);assert.equal(j.status,'CREATED');assert.equal(j.externalUrl,'https://wt09-fixture.atlassian.net/browse/WTQA-1');
 const l=await createExternalIssue('linear',linear,fields,wire);assert.equal(l.status,'CREATED');
 assert.equal((await lookupExternalIssue('jira',jira,j.externalUrl!,wire)).status,'LINKED');assert.equal((await lookupExternalIssue('linear',linear,l.externalUrl!,wire)).status,'LINKED');
 mode='cross';assert.equal((await lookupExternalIssue('jira',jira,'WTQA-1',wire)).status,'FAILED');assert.equal((await lookupExternalIssue('linear',linear,'WTQA-2',wire)).status,'FAILED');
 mode='required';const count=jiraCreates;assert.equal((await createExternalIssue('jira',jira,fields,wire)).code,'ISSUE_REQUIRED_FIELD_MISSING');assert.equal(jiraCreates,count);
 mode='forbidden';assert.equal((await createExternalIssue('jira',jira,fields,wire)).code,'ISSUE_PROVIDER_AUTH_DENIED');
 mode='jira429';assert.equal((await createExternalIssue('jira',jira,fields,wire)).status,'RATE_LIMITED');
 mode='drop';assert.equal((await createExternalIssue('jira',jira,fields,wire)).status,'UNKNOWN');
 for(const m of ['errors','partial']){mode=m;assert.equal((await createExternalIssue('linear',linear,fields,wire)).status,'UNKNOWN');}
 mode='linear429';assert.equal((await createExternalIssue('linear',linear,fields,wire)).status,'RATE_LIMITED');
 assert(slackSends>=4&&telegramSends>=3&&webhookSends===1&&metadataRequests>=5&&linearCreates===4);
 const signed=signedWebhook(payload,webhook.signingSecret);assert.notEqual(signed.headers['x-wrighttest-signature'],signedWebhook({...payload,occurrence:3},webhook.signingSecret).headers['x-wrighttest-signature']);
 await assert.rejects(async()=>providerIssuePayload('jira',jira,{title:'invalid',description:'token=private-canary-secret'}));
});

test('Linear configured project is bound to create receipt and link lookup; partial mutation rate limits are never retryable',async()=>{
 const projectId='950bd45e-ce30-4207-9cdf-0c55d2980269',wrongProject='bd090640-3c94-4f4e-976b-747c16da5788';
 const config={...linear,projectId};
 const issue={id:issueId,identifier:'WTQA-2',url:'https://linear.app/fixture/issue/WTQA-2/synthetic',team:{id:linear.teamId},project:{id:projectId}};
 const wireFor=(data:unknown,status=200):IntegrationWire=>async request=>{
  assert.equal(request.url,'https://api.linear.app/graphql');
  const body=JSON.parse(request.body!);assert.match(body.query,/project\{id\}/);
  if(body.query.includes('mutation'))assert.equal(body.variables.input.projectId,projectId);
  return {status,body:JSON.stringify(data),headers:{'retry-after':'6'}};
 };
 assert.equal((await createExternalIssue('linear',config,fields,wireFor({data:{issueCreate:{success:true,issue}}}))).status,'CREATED');
 assert.equal((await lookupExternalIssue('linear',config,issue.identifier,wireFor({data:{issue}}))).status,'LINKED');
 for(const mismatched of [{...issue,project:{id:wrongProject}},{...issue,project:null},{...issue,project:undefined}]){
  assert.equal((await createExternalIssue('linear',config,fields,wireFor({data:{issueCreate:{success:true,issue:mismatched}}}))).status,'UNKNOWN');
  assert.equal((await lookupExternalIssue('linear',config,issue.identifier,wireFor({data:{issue:mismatched}}))).code,'ISSUE_LOOKUP_DESTINATION_DENIED');
 }
 const limit={errors:[{extensions:{code:'RATELIMITED'}}]};
 assert.equal((await createExternalIssue('linear',config,fields,wireFor(limit,429))).status,'RATE_LIMITED');
 assert.equal((await createExternalIssue('linear',config,fields,wireFor({...limit,data:{issueCreate:null}}))).status,'RATE_LIMITED');
 for(const httpStatus of [200,429,403])for(const partial of [{success:true},{success:false},{issue:null},{success:true,issue}]){
  const result=await createExternalIssue('linear',config,fields,wireFor({...limit,data:{issueCreate:partial}},httpStatus));assert.equal(result.status,'UNKNOWN');
 }
});
