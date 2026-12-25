import {Prisma,type DatabaseConnection,type Test,type AiWorkspaceTask,type AiWorkspaceSession,type SuiteRun,type Schedule,type TestRun} from '@prisma/client';
import {z} from 'zod';
import prisma from '../prisma';
import {CreateTestSchema} from '../schemas/test.schema';
import {encryptRunVariablesSnapshot} from './project-variable-crypto';
import {normalizeSuiteConfig,validateSuiteConfiguration,type SuiteExecutionConfig} from './suite-runner';
import {WorkspaceError,exactWorkspaceTarget,workspaceShopPlanSchema,workspacePlanVersion,safeWorkspaceText,workspaceJobSchema,shopCheckoutInputSchema,shopFollowupInputSchema,type WorkspaceShopPlan} from './ai-workspace-policy';
import {requireProjectRole} from '../utils/project-access';
import {isCurrentScope,lockedSecurityScope} from './security-observations';
import {enqueueTestRun,buildTestRunJobId} from '../queue/batch-sequencer';
import {testQueue} from '../queue/queue';

type Tx=Prisma.TransactionClient;
type NS={projectId:string,environmentId:string};
type ShopInput=z.infer<typeof shopCheckoutInputSchema>;
export type ShopFollowupInput=z.infer<typeof shopFollowupInputSchema>;
type Task=AiWorkspaceTask&{session:AiWorkspaceSession};
const json=(value:unknown)=>value as Prisma.InputJsonValue;
const stable=(v:unknown):unknown=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,stable(x)])):v;
const equal=(a:unknown,b:unknown)=>JSON.stringify(stable(a))===JSON.stringify(stable(b));
export const shopOrderId=(v:unknown)=>typeof v==='string'&&/^[1-9][0-9]{0,8}$/.test(v);
export function shopFixtureOrigin() {
  // The synthetic checkout must never be enabled in a normal server, even
  // if fixture URL flags were accidentally configured.
  if(process.env.NODE_ENV!=='test'||process.env.WRIGHTTEST_DATABASE_TEST_MODE!=='1')return null;
  const origin=process.env.WRIGHTTEST_AI_WORKSPACE_SHOP_ORIGIN;
  if(!origin)return null;
  try{
    const url=new URL(origin);
    if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!url.port||url.origin!==origin||process.env.WRIGHTTEST_AI_WORKSPACE_SHOP_DB_HOST!=='127.0.0.1'||
      !process.env.WRIGHTTEST_AI_WORKSPACE_SHOP_DB_PORT||!process.env.WRIGHTTEST_AI_WORKSPACE_SHOP_DB_NAME)return null;
    return url.origin;
  }catch{return null;}
}
export function approvedShopDb(db:DatabaseConnection) {
  return db.provider==='POSTGRESQL'&&db.accessMode==='READ_ONLY'&&db.host===process.env.WRIGHTTEST_AI_WORKSPACE_SHOP_DB_HOST&&
    db.port===Number(process.env.WRIGHTTEST_AI_WORKSPACE_SHOP_DB_PORT)&&db.database===process.env.WRIGHTTEST_AI_WORKSPACE_SHOP_DB_NAME;
}
export async function getShopFixture(tx:Tx,ns:NS,origins:string[]){
  const origin=shopFixtureOrigin();if(!origin||!origins.includes(origin))return null;
  const connections=(await tx.databaseConnection.findMany({where:{projectId:ns.projectId,provider:'POSTGRESQL',accessMode:'READ_ONLY'}})).filter(approvedShopDb).map(x=>({id:x.id,name:x.name}));
  return connections.length?{origin,connections,timezone:'Europe/Moscow'}:null;
}
export function normalizeShopTask(input:z.infer<typeof workspaceJobSchema>){
  const origin=shopFixtureOrigin(),workflow=input.workflow;
  if(!origin||!workflow||workflow.kind!=='SHOP_CHECKOUT')throw new WorkspaceError(400,'UNSUPPORTED_TASK');
  const prompt=safeWorkspaceText(input.prompt,2000);
  if(!prompt||!/(заказ|order|checkout)/i.test(prompt)||!/(?:^|[^\d])(?:3200|3[ \u00a0]200)(?!\d)/.test(prompt)||/(плат[её]ж|оплатить|payment|credit card|shell|сканировани|exploit|bruteforce)/i.test(prompt))
    throw new WorkspaceError(400,'UNSUPPORTED_TASK');
  const amounts=[...prompt.matchAll(/(?:^|[^\d])([1-9]\d{0,8}(?:[ \u00a0]\d{3})*(?:[.,]\d+)?)[ \u00a0]*(?:руб|₽|rubles?)/gi)].map(x=>Number(x[1].replace(/\s/g,'').replace(',','.')));
  if(amounts.some(x=>x!==3200))throw new WorkspaceError(400,'UNSUPPORTED_TASK');
  const targetUrl=origin+'/workspace/shop';
  if(input.targetUrl&&exactWorkspaceTarget(input.targetUrl)!==targetUrl)throw new WorkspaceError(400,'INVALID_TARGET');
  const referenced=[...prompt.matchAll(/https?:\/\/[^\s<>"'«»]+/g)].map(x=>x[0].replace(/[.,;!)]+$/,''));
  if(referenced.some(x=>x!==targetUrl))throw new WorkspaceError(400,'INVALID_TARGET');
  const times=[...prompt.matchAll(/\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g)].map(x=>x[0].padStart(5,'0'));
  if(times.some(x=>x!==workflow.dailyTime)||input.expectedStatus!==undefined&&input.expectedStatus!==200)throw new WorkspaceError(400,'INVALID_STATUS');
  return {prompt,targetUrl,expectedStatus:200,workflow};
}
export function normalizeShopFollowup(input:z.infer<typeof workspaceJobSchema>,targetUrl:string) {
  const workflow=input.workflow,origin=shopFixtureOrigin(),prompt=safeWorkspaceText(input.prompt,2000);
  if(!origin||!workflow||(workflow.kind==='SHOP_CHECKOUT'||workflow.kind==='GENERIC')||!prompt||targetUrl!==origin+'/workspace/shop')throw new WorkspaceError(400,'UNSUPPORTED_TASK');
  if(input.targetUrl&&exactWorkspaceTarget(input.targetUrl)!==targetUrl||[...prompt.matchAll(/https?:\/\/[^\s<>"'«»]+/g)].some(x=>x[0].replace(/[.,;!)]+$/,'')!==targetUrl))throw new WorkspaceError(400,'INVALID_TARGET');
  if(input.expectedStatus!==undefined&&input.expectedStatus!==200||/(плат[её]ж|оплатить|payment|credit card|shell|сканировани|exploit|bruteforce)/i.test(prompt))throw new WorkspaceError(400,'UNSUPPORTED_TASK');
  const times=[...prompt.matchAll(/\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g)].map(x=>x[0].padStart(5,'0'));
  if(workflow.kind==='SHOP_RERUN'){
    if(!/(запуст|повтор|run|rerun)/i.test(prompt)||/(расписани|schedule|ежеднев)/i.test(prompt)||times.length||/(?:^|\s)(?:[2-9]|[1-9]\d+|два|две|три|четыре|пять|несколько)\s*(?:раз(?:а)?|times?)(?=\s|[.,!]|$)|\b(?:twice|thrice|multiple times)\b/i.test(prompt)||/(?:^|[^\p{L}])(?:цена|ценой|цену|price|руб(?:лей|ля)?)(?!\p{L})|₽|без\s+(?:SQL|API|провер)/iu.test(prompt))throw new WorkspaceError(400,'UNSUPPORTED_TASK');
  }else if(!/(расписани|schedule|ежеднев|время|time)/i.test(prompt)||!times.length||times.some(x=>x!==workflow.dailyTime)||/(запуст|повтор|rerun|run now)/i.test(prompt))throw new WorkspaceError(400,'UNSUPPORTED_TASK');
  return {prompt,targetUrl,expectedStatus:200,workflow};
}
export function makeShopFollowupPlan(source:WorkspaceShopPlan,workflow:ShopFollowupInput,sourcePlanVersion:string,suiteId:string,checkIds:string[],schedule:Schedule|null,language:string):WorkspaceShopPlan {
  const common={connectionId:source.workflow.connectionId,connectionRevision:source.workflow.connectionRevision,dailyTime:source.workflow.dailyTime,timezone:source.workflow.timezone,productName:source.workflow.productName,price:source.workflow.price};
  const lineage={sourceTaskId:workflow.sourceTaskId,sourcePlanVersion,suiteId,checkIds,scheduleId:schedule?.id??null,previousScheduleTaskId:schedule?.workspaceTaskRef??null,previousCron:schedule?.cron??null};
  const rerun=workflow.kind==='SHOP_RERUN';
  const explanation=language==='ru'?(rerun?'Повторить один тестовый заказ существующим Suite. Новые Checks, Suite и расписание не создаются.':'Изменить время существующего расписания. Заказ и проверки сейчас не запускаются.'):(rerun?'Run the existing Suite once. No new Checks, Suite or schedule.':'Update the existing schedule only. No order or checks will run now.');
  return workspaceShopPlanSchema.parse({...source,explanation,workflow:{...common,...lineage,kind:workflow.kind,...(!rerun?{dailyTime:workflow.dailyTime,timezone:workflow.timezone}:{})},
    steps:(rerun?[['RUN_SUITE','Повторить один тестовый заказ','Run one new synthetic order'],['PASSIVE_ANALYSIS','Проверить сохранённые наблюдения','Analyze saved observations'],['REPORT','Подготовить отчёт','Prepare report']]:[['UPDATE_SCHEDULE','Изменить расписание','Update schedule'],['REPORT','Подготовить отчёт','Prepare report']]).map(([kind,ru,en])=>({kind,title:language==='ru'?ru:en}))});
}
export async function authorizeShop(tx:Tx,ns:NS,actorId:string,target:string,workflow:ShopInput|WorkspaceShopPlan['workflow'],revision?:number,lock=false){
  try{await requireProjectRole(ns.projectId,actorId,['OWNER','EDITOR'],tx);}catch{throw new WorkspaceError(403,'FORBIDDEN');}
  const origin=shopFixtureOrigin();if(!origin||target!==origin+'/workspace/shop')throw new WorkspaceError(403,'SCOPE_DENIED');
  const config=lock?await lockedSecurityScope(tx,ns):await tx.securityConfiguration.findUnique({where:{projectId_environmentId:ns}});
  if(!config?.collectTraffic||!isCurrentScope(config)||!config.origins.includes(origin)||config.requestBudget<5||config.projectRequestsPerMinute<5||config.originRequestsPerMinute<5||
    (revision!==undefined&&revision!==config.revision))throw new WorkspaceError(403,'SCOPE_DENIED');
  const connection=await tx.databaseConnection.findFirst({where:{id:workflow.connectionId,projectId:ns.projectId}});
  if(!connection||!approvedShopDb(connection)||('connectionRevision' in workflow&&workflow.connectionRevision!==connection.updatedAt.toISOString()))throw new WorkspaceError(409,'CHECK_CHANGED');
  return {config,connection};
}
export function shopPlan(targetUrl:string,workflow:ShopInput,connectionRevision:string,timeoutMs:number,language:string,explanation:string):WorkspaceShopPlan {
  return workspaceShopPlanSchema.parse({targetUrl,expectedStatus:200,checkId:null,timeoutMs,explanation,
    workflow:{...workflow,connectionRevision,productName:'Лампа Тест',price:3200},
    checks:[
      {kind:'BROWSER',name:'AI Shop · Browser',assertions:['GET /workspace/shop','Товар: Лампа Тест','Цена и корзина: 3200','Один тестовый заказ, без оплаты','ORDER_ID: capture','Статус: CREATED']},
      {kind:'HTTP_PRODUCT',name:'AI Shop · Product API',assertions:['GET /workspace/api/product','HTTP 200','name = Лампа Тест, price = 3200']},
      {kind:'HTTP_ORDER',name:'AI Shop · Order API',assertions:['GET /workspace/api/orders/{{ORDER_ID}}','HTTP 200','id = ORDER_ID, status = CREATED, total = 3200']},
      {kind:'SQL',name:'AI Shop · Read-only SQL',assertions:['SELECT by :order_id (read-only)','1 row, id = ORDER_ID, status = CREATED, total = 3200']}
    ],steps:[
      ['CREATE_BROWSER_CHECK','Создать Browser Check','Create Browser Check'],['CREATE_HTTP_CHECKS','Создать HTTP Checks','Create HTTP Checks'],['CREATE_SQL_CHECK','Создать SQL Check','Create SQL Check'],
      ['CREATE_SUITE','Создать Suite с передачей ORDER_ID','Create Suite with ORDER_ID handoff'],['RUN_SUITE','Выполнить один тестовый заказ','Run one synthetic order'],['PASSIVE_ANALYSIS','Проверить сохранённые наблюдения','Analyze saved observations'],
      ['CREATE_SCHEDULE','Создать ежедневное расписание','Create daily schedule'],['REPORT','Подготовить отчёт','Prepare report']
    ].map(([kind,ru,en])=>({kind,title:language==='ru'?ru:en}))
  });
}
export function shopChecks(ns:NS,plan:WorkspaceShopPlan){
  const origin=new URL(plan.targetUrl).origin,timeout=plan.timeoutMs, options={exact:true,timeout};
  const text=(selector:string,expected:string)=>({action:'assertText',selector,expected,options});
  const http=(url:string,assertions:unknown[])=>({action:'httpRequest',http:{method:'GET',url,followRedirects:false,auth:{type:'none'},headers:[],queryParams:[],capture:[],body:{type:'none'},timeoutMs:timeout,assertions:[{type:'statusEquals',expected:200},...assertions]}});
  const eq=(path:string,expected:string|number)=>({type:'jsonPathEquals',path,expected});
  const sql=(assertion:unknown)=>({action:'assertDatabaseResult',databaseConnectionId:plan.workflow.connectionId,sql:'SELECT id, status, total FROM demo_orders WHERE id = :order_id',
    parameters:{order_id:'{{ORDER_ID}}'},assertion,captureRows:false});
  const steps=[
    [{action:'goto',value:plan.targetUrl},text('#product-name','Лампа Тест'),text('#product-price','3200'),{action:'click',selector:'#add-to-cart',options},text('#cart-total','3200'),
      {action:'click',selector:'#place-order',options},text('#order-status','CREATED'),{action:'captureValue',selector:'#order-number',captureSource:'text',saveAs:'ORDER_ID',secret:false}],
    [http(origin+'/workspace/api/product',[eq('$.name','Лампа Тест'),eq('$.price',3200)])],
    [http(origin+'/workspace/api/orders/{{ORDER_ID}}',[eq('$.id','{{ORDER_ID}}'),eq('$.status','CREATED'),eq('$.total',3200)])],
    [sql({type:'rowCountEquals',expected:'1'}),sql({type:'columnEquals',column:'id',expected:'{{ORDER_ID}}'}),sql({type:'columnEquals',column:'status',expected:'CREATED'}),sql({type:'columnEquals',column:'total',expected:'3200'})]
  ];
  return steps.map((value,i)=>({...CreateTestSchema.parse({name:plan.checks[i].name,url:plan.targetUrl,steps:value,testData:[],environmentId:ns.environmentId,useProjectAuthentication:false}),...ns}));
}
export function exactShopCheck(test:Test,input:ReturnType<typeof shopChecks>[number],steps?:unknown){
  return test.projectId===input.projectId&&test.environmentId===input.environmentId&&test.url===input.url&&!test.useProjectAuthentication&&!test.device&&
    equal(test.testData,[])&&equal(test.steps,input.steps)&&(steps===undefined||equal(steps,input.steps));
}
export function shopSuiteConfig(ids:string[]):SuiteExecutionConfig {
  return {orderedTestIds:ids,dataCaseIndexes:{},mappings:[2,3].map(i=>({sourceTestId:ids[0],outputVariable:'ORDER_ID',targetTestId:ids[i],targetVariable:'ORDER_ID',required:true,expectedType:'string'}))};
}
export async function verifyShopSuite(tx:Tx,task:Task,plan:WorkspaceShopPlan,suiteId:string){
  const ns={projectId:task.session.projectId,environmentId:task.session.environmentId};
  const suite=await tx.suite.findFirst({where:{id:suiteId,projectId:ns.projectId}});
  if(!suite||suite.executionMode!=='SEQUENTIAL'||!Array.isArray(suite.testIds)||suite.testIds.length!==4||!suite.testIds.every(x=>typeof x==='string'))throw new WorkspaceError(409,'CHECK_CHANGED');
  const ids=suite.testIds as string[],config=shopSuiteConfig(ids);
  if('checkIds' in plan.workflow&&!equal(ids,plan.workflow.checkIds))throw new WorkspaceError(409,'CHECK_CHANGED');
  if(!equal(normalizeSuiteConfig(suite),config))throw new WorkspaceError(409,'CHECK_CHANGED');
  const fixtures=shopChecks(ns,plan),checks=await tx.test.findMany({where:{id:{in:ids},projectId:ns.projectId}});
  if(ids.some((id,i)=>!checks.some(t=>t.id===id&&exactShopCheck(t,fixtures[i]))))throw new WorkspaceError(409,'CHECK_CHANGED');
  validateSuiteConfiguration({executionMode:'SEQUENTIAL',testIds:ids,config,tests:checks});
  return {suite,ids,config,checks};
}
export async function sourceShopFollowup(tx:Tx,session:AiWorkspaceSession,actorId:string,input:ShopFollowupInput,expected?:WorkspaceShopPlan,lock=false){
  const ns={projectId:session.projectId,environmentId:session.environmentId};
  const source=await tx.aiWorkspaceTask.findFirst({where:{id:input.sourceTaskId,sessionId:session.id,actorId,status:'SUCCEEDED'},include:{session:true}});
  if(!source?.suiteId||!source.suiteRunId||!(source.report&&typeof source.report==='object'&&!Array.isArray(source.report)&&source.report.functionalStatus==='PASSED'&&shopOrderId(source.report.orderId)))throw new WorkspaceError(409,'PLAN_STALE');
  const sourcePlan=readShopTaskPlan(source);
  if(sourcePlan.workflow.kind==='SHOP_RESCHEDULE'||expected&&('sourcePlanVersion' in expected.workflow&&expected.workflow.sourcePlanVersion!==source.planVersion))throw new WorkspaceError(409,'PLAN_STALE');
  const {config}=await authorizeShop(tx,ns,actorId,sourcePlan.targetUrl,sourcePlan.workflow,source.scopeRevision,lock);
  const completed=await tx.suiteRun.findUnique({where:{id:source.suiteRunId},include:{testRuns:true}});
  if(!completed||completed.status!=='PASSED'||completed.workspaceTaskRef!==source.id||completed.projectId!==ns.projectId||completed.environmentId!==ns.environmentId||completed.suiteId!==source.suiteId||completed.testRuns.length!==4||completed.testRuns.some(x=>x.status!=='PASSED'||x.workspaceTaskRef!==source.id))throw new WorkspaceError(409,'PLAN_STALE');
  const latest=await tx.suiteRun.findFirst({where:{suiteId:source.suiteId,projectId:ns.projectId,environmentId:ns.environmentId,workspaceTaskRef:{not:null}},orderBy:{createdAt:'desc'},select:{status:true}});
  if(latest?.status!=='PASSED')throw new WorkspaceError(409,'PLAN_STALE');
  const verified=await verifyShopSuite(tx,source,sourcePlan,source.suiteId);
  if(!equal(completed.testRuns.slice().sort((a,b)=>(a.suiteOrder??-1)-(b.suiteOrder??-1)).map(x=>x.testId),verified.ids))throw new WorkspaceError(409,'CHECK_CHANGED');
  let schedule:Schedule|null=null;
  if(input.kind==='SHOP_RESCHEDULE'){
    const rows=await tx.schedule.findMany({where:{projectId:ns.projectId,environmentId:ns.environmentId,suiteId:source.suiteId,workspaceTaskRef:{not:null}},take:2});
    if(rows.length!==1)throw new WorkspaceError(409,'PLAN_STALE');
    if(lock)await tx.$queryRaw`SELECT id FROM "Schedule" WHERE id=${rows[0].id} FOR UPDATE`;
    schedule=await tx.schedule.findUnique({where:{id:rows[0].id}});
    if(!schedule?.enabled||!schedule.workspaceTaskRef||schedule.projectId!==ns.projectId||schedule.environmentId!==ns.environmentId||schedule.suiteId!==source.suiteId)throw new WorkspaceError(409,'PLAN_STALE');
    const owner=await tx.aiWorkspaceTask.findFirst({where:{id:schedule.workspaceTaskRef,actorId,sessionId:session.id,status:{in:['SUCCEEDED','PARTIAL']}}});
    const ownerPlan=owner?readShopTaskPlan(owner):null;
    if(!owner||!ownerPlan||owner.scheduleId!==schedule.id||owner.suiteId!==source.suiteId||owner.scopeRevision!==source.scopeRevision||schedule.cron!==shopCron(ownerPlan)||schedule.timezone!==ownerPlan.workflow.timezone)throw new WorkspaceError(409,'PLAN_STALE');
  }
  if(expected){
    const planned=makeShopFollowupPlan(sourcePlan,input,source.planVersion!,source.suiteId,verified.ids,schedule,source.language);
    // Title language belongs to the new task, but all approved operations and
    // references (including prior schedule cron/ownership) must match.
    if(!equal(planned.workflow,expected.workflow)||planned.targetUrl!==expected.targetUrl||planned.timeoutMs!==expected.timeoutMs||!equal(planned.checks,expected.checks))throw new WorkspaceError(409,'PLAN_STALE');
  }
  return {source,sourcePlan,securityConfig:config,schedule,...verified};
}
export const emptyShopVariables=()=>encryptRunVariablesSnapshot({projectVariables:{},environmentVariables:{},testDataVariables:{},runInputs:{},secretNames:[],sources:{}});
export async function createShopSuiteRun(tx:Tx,task:Task,plan:WorkspaceShopPlan,suiteId:string,scheduleId?:string){
  const {suite,ids,config,checks}=await verifyShopSuite(tx,task,plan,suiteId);
  const scope={projectId:task.session.projectId,environmentId:task.session.environmentId};
  const suiteRun=await tx.suiteRun.create({data:{workspaceTaskRef:task.id,suiteId,projectId:scope.projectId,environmentId:scope.environmentId,suiteName:suite.name,
    scheduleId,triggeredBy:task.actorId,executionMode:'SEQUENTIAL',status:'RUNNING',currentOrder:0,configSnapshot:json(config),startedAt:new Date()}});
  const run=await tx.testRun.create({data:{workspaceTaskRef:task.id,suiteRunId:suiteRun.id,suiteOrder:0,testId:ids[0],environmentId:scope.environmentId,scheduleId,
    stepsSnapshot:json({steps:checks.find(x=>x.id===ids[0])!.steps,groups:[]}),variablesSnapshot:emptyShopVariables()}});
  return {suiteRun,run};
}
export function shopCron(plan:WorkspaceShopPlan){const [h,m]=plan.workflow.dailyTime.split(':').map(Number);return `${m} ${h} * * *`;}
export function readShopTaskPlan(task:AiWorkspaceTask){
  const plan=workspaceShopPlanSchema.safeParse(task.plan);
  if(!plan.success||!task.planVersion||workspacePlanVersion(task.id,task.scopeRevision,task.providerId,task.providerRevision,plan.data)!==task.planVersion)
    throw new WorkspaceError(409,'PLAN_STALE');
  return plan.data;
}
export async function validateShopRun(run:TestRun,steps:unknown,task:Task,plan:WorkspaceShopPlan){
  if(!run.suiteRunId||!task.suiteId)throw new WorkspaceError(409,'PLAN_STALE');
  const suiteRun=await prisma.suiteRun.findUnique({where:{id:run.suiteRunId}});
  if(!suiteRun||suiteRun.workspaceTaskRef!==task.id||suiteRun.suiteId!==task.suiteId||suiteRun.status!=='RUNNING'||
    suiteRun.projectId!==task.session.projectId||suiteRun.environmentId!==task.session.environmentId||run.environmentId!==task.session.environmentId||run.runMode!=='NORMAL'||
    run.suiteOrder===null||suiteRun.currentOrder!==run.suiteOrder)throw new WorkspaceError(409,'PLAN_STALE');
  if(suiteRun.scheduleId){
    const schedule=await prisma.schedule.findUnique({where:{id:suiteRun.scheduleId}});
    if(!schedule||!schedule.enabled||schedule.workspaceTaskRef!==task.id||task.scheduleId!==schedule.id||schedule.suiteId!==task.suiteId||schedule.environmentId!==task.session.environmentId||
      schedule.timezone!==plan.workflow.timezone||schedule.cron!==shopCron(plan)||!['SUCCEEDED','PARTIAL'].includes(task.status))throw new WorkspaceError(409,'PLAN_STALE');
  }else if(task.status!=='WAITING_RUN'||task.suiteRunId!==suiteRun.id||task.deadlineAt<=new Date())throw new WorkspaceError(409,'PLAN_STALE');
  if(suiteRun.startedAt&&Date.now()-suiteRun.startedAt.getTime()>300000)throw new WorkspaceError(409,'TIMEOUT');
  const ns={projectId:task.session.projectId,environmentId:task.session.environmentId};
  const {config:securityScope}=await authorizeShop(prisma,ns,task.actorId,plan.targetUrl,plan.workflow,task.scopeRevision);
  if(suiteRun.startedAt&&Date.now()-suiteRun.startedAt.getTime()>securityScope.runTimeoutMs)throw new WorkspaceError(409,'TIMEOUT');
  const {ids,config,checks}=await verifyShopSuite(prisma,task,plan,task.suiteId);
  if(ids[run.suiteOrder]!==run.testId||!equal(suiteRun.configSnapshot,config)||!exactShopCheck(checks.find(t=>t.id===run.testId)!,shopChecks(ns,plan)[run.suiteOrder],steps))throw new WorkspaceError(409,'CHECK_CHANGED');
  return {origin:new URL(plan.targetUrl).origin,order:run.suiteOrder,connectionId:plan.workflow.connectionId,connectionRevision:plan.workflow.connectionRevision,timeoutMs:plan.timeoutMs};
}
export async function runScheduledShop(schedule:Schedule) {
  if(!schedule.workspaceTaskRef)return 0;
  const queued=await prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM "Project" WHERE id=${schedule.projectId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "Schedule" WHERE id=${schedule.id} FOR UPDATE`;
    const current=await tx.schedule.findUnique({where:{id:schedule.id}});
    const task=await tx.aiWorkspaceTask.findUnique({where:{id:schedule.workspaceTaskRef!},include:{session:true}});
    if(!current?.enabled||!task||!task.suiteId||task.scheduleId!==current.id||current.workspaceTaskRef!==task.id||!['SUCCEEDED','PARTIAL'].includes(task.status))return null;
    const plan=readShopTaskPlan(task),ns={projectId:task.session.projectId,environmentId:task.session.environmentId};
    if(current.projectId!==ns.projectId||current.environmentId!==ns.environmentId||current.suiteId!==task.suiteId||current.timezone!==plan.workflow.timezone||current.cron!==shopCron(plan))return null;
    // At most one durable scheduled run per local calendar day, including an unknown previous result.
    const day=(date:Date)=>date.toLocaleDateString('en-CA',{timeZone:plan.workflow.timezone});
    if(current.lastRunAt&&day(current.lastRunAt)===day(new Date()))return null;
    if(await tx.suiteRun.count({where:{projectId:ns.projectId,workspaceTaskRef:{not:null},status:'RUNNING'}}))return null;
    if(await tx.aiWorkspaceTask.count({where:{session:{projectId:ns.projectId},status:{in:['RUNNING','WAITING_RUN']}}}))return null;
    const {config}=await authorizeShop(tx,ns,task.actorId,plan.targetUrl,plan.workflow,task.scopeRevision,true);
    const cutoff=new Date(Date.now()-60000);
    const recentTasks=await tx.aiWorkspaceTask.findMany({where:{session:{projectId:ns.projectId},runId:{not:null},updatedAt:{gte:cutoff}},select:{targetUrl:true,workflow:true}});
    const recentScheduled=await tx.suiteRun.count({where:{projectId:ns.projectId,workspaceTaskRef:{not:null},scheduleId:{not:null},createdAt:{gte:cutoff}}});
    const cost=(rows:typeof recentTasks)=>rows.reduce((n,x)=>n+(x.workflow?5:1),0)+recentScheduled*5+5;
    if(cost(recentTasks)>config.projectRequestsPerMinute||cost(recentTasks.filter(x=>new URL(x.targetUrl).origin===new URL(plan.targetUrl).origin))>config.originRequestsPerMinute)return null;
    const created=await createShopSuiteRun(tx,task,plan,task.suiteId,current.id);
    await tx.schedule.update({where:{id:current.id},data:{lastRunAt:new Date()}});
    return created.run;
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
  if(queued)await enqueueTestRun(queued);
  return queued?1:0;
}

// A scheduled checkout has no interactive parent task to time it out. A stale
// child is never replayed; stop future automatic orders until a person checks
// the uncertain external result.
export async function reconcileScheduledShopRuns(){
  const rows=await prisma.suiteRun.findMany({where:{workspaceTaskRef:{not:null},scheduleId:{not:null},status:'RUNNING'},take:20,orderBy:{createdAt:'asc'}});
  for(const suite of rows){
    if(!suite.workspaceTaskRef||!suite.scheduleId)continue;
    const task=await prisma.aiWorkspaceTask.findUnique({where:{id:suite.workspaceTaskRef},include:{session:true}});
    if(task?.workflow&&typeof task.workflow==='object'&&!Array.isArray(task.workflow)&&'kind' in task.workflow&&task.workflow.kind==='GENERIC')continue;
    let timeout=300000;
    try{
      if(!task)throw new WorkspaceError(409,'PLAN_STALE');
      const plan=readShopTaskPlan(task),ns={projectId:task.session.projectId,environmentId:task.session.environmentId};
      const {config}=await authorizeShop(prisma,ns,task.actorId,plan.targetUrl,plan.workflow,task.scopeRevision);
      timeout=Math.min(timeout,config.runTimeoutMs);
      if(Date.now()-(suite.startedAt??suite.createdAt).getTime()<=timeout){
        const child=await prisma.testRun.findFirst({where:{suiteRunId:suite.id,workspaceTaskRef:suite.workspaceTaskRef,status:'PENDING'}});
        if(child&&!await testQueue.getJob(buildTestRunJobId(child.id)))await enqueueTestRun(child);
        continue;
      }
    }catch{ /* fail closed and retain the uncertain attempt */ }
    await prisma.$transaction(async tx=>{
      const stopped=await tx.suiteRun.updateMany({where:{id:suite.id,status:'RUNNING',workspaceTaskRef:suite.workspaceTaskRef},data:{status:'FAILED',finishedAt:new Date(),error:'Workspace stopped: scheduled result uncertain or authorization expired.',outputSnapshot:null,handoffExpiresAt:null}});
      if(stopped.count){
        await tx.testRun.updateMany({where:{suiteRunId:suite.id,status:'PENDING',workspaceTaskRef:suite.workspaceTaskRef},data:{status:'FAILED',finishedAt:new Date(),durationMs:0,error:'Workspace stopped before start.'}});
        await tx.schedule.updateMany({where:{id:suite.scheduleId!,workspaceTaskRef:suite.workspaceTaskRef},data:{enabled:false}});
      }
    });
  }
}
