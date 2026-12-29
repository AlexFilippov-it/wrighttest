import {createHash,randomUUID} from 'node:crypto';
import type {Prisma} from '@prisma/client';
import prisma from '../prisma';
import {requireProjectRole} from '../utils/project-access';
import {IntegrationError,openIntegrationConfig,assertIntegrationTarget,type IssueProvider,type IntegrationWire} from './continuous-integrations';
import {createExternalIssue,lookupExternalIssue,providerIssuePayload,safeIssueText,type IssueFields,type IssueResult} from './continuous-issue-adapters';
export type IssueSubjectType='FAILURE_GROUP'|'MONITOR_INCIDENT';
type SubjectInput={projectId:string;userId:string;subjectType:IssueSubjectType;subjectId:string;connectorId?:string};
type SubjectDraft={title:string;description:string;episode:number;revision:number};
const dbJson=(v:unknown)=>v as Prisma.InputJsonValue;
function canonical(v:unknown):unknown{if(Array.isArray(v))return v.map(canonical);if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v as Record<string,unknown>).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,value])=>[k,canonical(value)]));return v;}
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
const safeCode=(value:string)=>/^[A-Za-z0-9_]{1,80}$/.test(value)?value:'UNKNOWN';
function connectorApproved(c:{egressApprovedAt:Date|null;revokedAt:Date|null;encryptedConfig:string} | null){return Boolean(c?.egressApprovedAt&&!c.revokedAt&&c.encryptedConfig);}
export async function getIssueDraft(input:SubjectInput,tx:Prisma.TransactionClient=prisma):Promise<SubjectDraft>{
 await requireProjectRole(input.projectId,input.userId,['OWNER','EDITOR','VIEWER'],tx);
 if(input.subjectType==='FAILURE_GROUP'){
  const group=await tx.failureGroup.findFirst({where:{id:input.subjectId,projectId:input.projectId},select:{id:true,projectId:true,checkId:true,environmentId:true,comparisonKey:true,checkRevision:true,stepIndex:true,code:true,category:true,confidence:true,count:true,firstSeen:true,lastSeen:true,lastRunId:true,episode:true,revision:true}});
  if(!group)throw new IntegrationError('ISSUE_SUBJECT_NOT_FOUND',404);
  const lastGood=group.comparisonKey?await tx.failureRunFact.findFirst({where:{projectId:group.projectId,environmentId:group.environmentId,checkId:group.checkId,comparisonKey:group.comparisonKey,finishedAt:{lt:group.lastSeen},verdict:'PASS'},orderBy:{finishedAt:'desc'},select:{runId:true}}):null;
  return {title:'WrightTest '+safeCode(group.code)+' in Check '+group.checkId,description:['Observed failure: '+safeCode(group.code),'Category: '+safeCode(group.category),'Confidence: '+safeCode(group.confidence),'Check ID: '+group.checkId,'Environment ID: '+(group.environmentId??'unknown'),'Step index: '+(group.stepIndex===null?'unknown':String(group.stepIndex+1)),'Failure group: '+group.id,'Occurrence count: '+group.count,'First seen: '+group.firstSeen.toISOString(),'Last seen: '+group.lastSeen.toISOString(),'Latest Run ID: '+group.lastRunId,'Comparable last PASS: '+(lastGood?.runId??'unknown'),'Root cause not established; investigate recorded Run evidence.'].join('\n'),episode:group.episode,revision:group.revision};
 }
 const inc=await tx.qualityMonitorIncident.findFirst({where:{projectId:input.projectId,id:input.subjectId},select:{id:true,monitorId:true,revision:true,openedAt:true,recoveredAt:true,openingTickId:true,recoveryTickId:true,monitor:{select:{projectId:true,environmentId:true,targetId:true,targetKind:true}}}});
 if(!inc||inc.monitor.projectId!==input.projectId)throw new IntegrationError('ISSUE_SUBJECT_NOT_FOUND',404);
 return {title:'WrightTest monitoring incident '+inc.id,description:['Synthetic monitor incident '+inc.id,'Monitor ID: '+inc.monitorId,'Environment ID: '+inc.monitor.environmentId,'Target '+inc.monitor.targetKind+': '+inc.monitor.targetId,'Opened: '+inc.openedAt.toISOString(),'Recovered: '+(inc.recoveredAt?.toISOString()??'not recorded'),'Opening observation: '+inc.openingTickId,'Recovery observation: '+(inc.recoveryTickId??'not recorded'),'Synthetic failure observation; target outage or root cause not independently established.'].join('\n'),episode:1,revision:inc.revision+(inc.recoveredAt?1000000:0)};
}
function marker(projectId:string,subjectType:string,subjectId:string,episode:number,connectorId:string){return 'WT-'+digest([projectId,subjectType,subjectId,episode,connectorId]).slice(0,32);}
function safeHistory(previous:unknown,entry:Record<string,unknown>){return dbJson([...(Array.isArray(previous)?previous:[]).slice(-29),entry]);}
export function publicIssueLink(row:any){return {id:row.id,connectorId:row.connectorId,connectorRevision:row.connectorRevision,subjectType:row.subjectType,subjectId:row.subjectId,episode:row.episode,status:row.status,code:row.code,correlationId:row.correlationId,externalId:row.externalId,externalKey:row.externalKey,externalUrl:row.externalUrl,retryAfterAt:row.retryAfterAt,history:row.history,createdAt:row.createdAt,updatedAt:row.updatedAt};}
export async function prepareIssuePreview(input:SubjectInput&{connectorId:string;title?:string;description?:string}){
 return prisma.$transaction(async tx=>{
  await requireProjectRole(input.projectId,input.userId,['OWNER','EDITOR'],tx);const subject=await getIssueDraft(input,tx);
  const connector=await tx.issueConnector.findFirst({where:{id:input.connectorId,projectId:input.projectId,revokedAt:null}});if(!connector||!connectorApproved(connector))throw new IntegrationError('ISSUE_CONNECTOR_UNAVAILABLE',409);
  const provider=connector.provider as IssueProvider,c=assertIntegrationTarget(provider,openIntegrationConfig(connector.projectId,connector.id,provider,connector.revision,connector.encryptedConfig));
  const correlationId=marker(input.projectId,input.subjectType,input.subjectId,subject.episode,connector.id);
  const title=input.title??subject.title,base=input.description??subject.description;
  if(!safeIssueText(title,180)||!safeIssueText(base,3800))throw new IntegrationError('ISSUE_PAYLOAD_UNSAFE');
  const description=base+'\nCorrelation: '+correlationId,providerPayload=providerIssuePayload(provider,c,{title,description});
  const payload={title,description,providerPayload,correlationId,subjectBinding:digest(subject)};
  const binding=digest({projectId:input.projectId,actorId:input.userId,subjectType:input.subjectType,subjectId:input.subjectId,episode:subject.episode,subjectRevision:subject.revision,connectorId:connector.id,connectorRevision:connector.revision,payload});
  const preview=await tx.externalIssuePreview.create({data:{projectId:input.projectId,actorId:input.userId,connectorId:connector.id,connectorRevision:connector.revision,subjectType:input.subjectType,subjectId:input.subjectId,episode:subject.episode,subjectRevision:subject.revision,payload:dbJson(payload),digest:binding,expiresAt:new Date(Date.now()+10*60000)}});
  return {previewId:preview.id,digest:binding,title,description,provider,providerPayload,correlationId,destination:connector.name,expiresAt:preview.expiresAt};
 });
}
export async function approveIssueCreate(input:{projectId:string;userId:string;previewId:string;digest:string},wire?:IntegrationWire){
 const reserved=await prisma.$transaction(async tx=>{
  // Lock the exact preview before reserving unique group/destination episode.
  await tx.$queryRaw`SELECT id FROM "ExternalIssuePreview" WHERE id=${input.previewId} AND "projectId"=${input.projectId} FOR UPDATE`;
  await requireProjectRole(input.projectId,input.userId,['OWNER','EDITOR'],tx);
  const p=await tx.externalIssuePreview.findFirst({where:{id:input.previewId,projectId:input.projectId,actorId:input.userId,digest:input.digest}});if(!p)throw new IntegrationError('ISSUE_PREVIEW_STALE',409);
  const identity={projectId:p.projectId,connectorId:p.connectorId,subjectType:p.subjectType,subjectId:p.subjectId,episode:p.episode};
  const existing=await tx.externalIssueLink.findUnique({where:{projectId_connectorId_subjectType_subjectId_episode:identity}});
  if(existing&&existing.previewId===p.id)return {existing};
  if(existing&&['CREATING','CREATED','LINKED','UNKNOWN'].includes(existing.status))return {existing};
  if(p.expiresAt<=new Date())throw new IntegrationError('ISSUE_PREVIEW_STALE',409);
  if(existing?.retryAfterAt&&existing.retryAfterAt>new Date())throw new IntegrationError('ISSUE_RATE_LIMITED',409);
  const subject=await getIssueDraft({...input,subjectType:p.subjectType as IssueSubjectType,subjectId:p.subjectId},tx);
  const c=await tx.issueConnector.findFirst({where:{id:p.connectorId,projectId:p.projectId,revision:p.connectorRevision,revokedAt:null}});
  if(!c||!connectorApproved(c)||subject.episode!==p.episode||subject.revision!==p.subjectRevision)throw new IntegrationError('ISSUE_PREVIEW_STALE',409);
  const provider=c.provider as IssueProvider,config=openIntegrationConfig(c.projectId,c.id,provider,c.revision,c.encryptedConfig);
  const payload=p.payload as unknown as IssueFields&{providerPayload:unknown;correlationId:string;subjectBinding:string};
  if(payload.subjectBinding!==digest(subject))throw new IntegrationError('ISSUE_PREVIEW_STALE',409);
  if(digest(providerIssuePayload(provider,config,payload))!==digest(payload.providerPayload))throw new IntegrationError('ISSUE_PREVIEW_STALE',409);
  const now=new Date(),record={status:'CREATING',code:null,previewId:p.id,payloadDigest:p.digest,connectorRevision:c.revision,actorId:input.userId,retryAfterAt:null,history:safeHistory(existing?.history,{status:'CREATING',at:now.toISOString(),actorId:input.userId})};
  // INSERT ... ON CONFLICT DO NOTHING handles independent concurrent previews.
  if(!existing){const created=await tx.externalIssueLink.createMany({data:[{...identity,...record,correlationId:payload.correlationId}],skipDuplicates:true});if(!created.count)return {existing:await tx.externalIssueLink.findUniqueOrThrow({where:{projectId_connectorId_subjectType_subjectId_episode:identity}})};}
  else {const changed=await tx.externalIssueLink.updateMany({where:{id:existing.id,status:existing.status,updatedAt:existing.updatedAt},data:record});if(!changed.count)return {existing:await tx.externalIssueLink.findUniqueOrThrow({where:{id:existing.id}})};}
  const row=await tx.externalIssueLink.findUniqueOrThrow({where:{projectId_connectorId_subjectType_subjectId_episode:identity}});
  return {row,provider,config,payload,p};
 });
 if('existing'in reserved)return publicIssueLink(reserved.existing);
 const {row,provider,config,payload,p}=reserved;
 const outcome=await createExternalIssue(provider,config,payload,wire,async()=>{
  // Metadata lookup cannot authorize a later stale external write.
  const c=await prisma.issueConnector.findFirst({where:{id:p.connectorId,projectId:p.projectId,revision:p.connectorRevision,revokedAt:null}});
  if(!connectorApproved(c))throw new IntegrationError('ISSUE_CONNECTOR_REVOKED',409);
  await requireProjectRole(input.projectId,input.userId,['OWNER','EDITOR']);
  const subject=await getIssueDraft({...input,subjectType:p.subjectType as IssueSubjectType,subjectId:p.subjectId});
  if(subject.episode!==p.episode||subject.revision!==p.subjectRevision||payload.subjectBinding!==digest(subject))throw new IntegrationError('ISSUE_PREVIEW_STALE',409);
 });
 return finishIssue(row,outcome,input.userId);
}
async function finishIssue(row:any,outcome:IssueResult,actorId:string){
 const update=await prisma.externalIssueLink.updateMany({where:{id:row.id,status:'CREATING',updatedAt:row.updatedAt},data:{...outcome,history:safeHistory(row.history,{status:outcome.status,code:outcome.code,at:new Date().toISOString(),actorId})}});
 const actual=await prisma.externalIssueLink.findUniqueOrThrow({where:{id:row.id}});return publicIssueLink(actual);
}
export async function linkExistingIssue(input:SubjectInput&{connectorId:string;externalId:string},wire?:IntegrationWire){
 const reservation=await prisma.$transaction(async tx=>{
  await requireProjectRole(input.projectId,input.userId,['OWNER','EDITOR'],tx);const subject=await getIssueDraft(input,tx);
  const c=await tx.issueConnector.findFirst({where:{id:input.connectorId,projectId:input.projectId,revokedAt:null}});if(!c||!connectorApproved(c))throw new IntegrationError('ISSUE_CONNECTOR_UNAVAILABLE',409);
  const identity={projectId:input.projectId,connectorId:c.id,subjectType:input.subjectType,subjectId:input.subjectId,episode:subject.episode};
  const existing=await tx.externalIssueLink.findUnique({where:{projectId_connectorId_subjectType_subjectId_episode:identity}});
  if(existing&&['CREATING','CREATED','LINKED'].includes(existing.status))return {existing};
  const provider=c.provider as IssueProvider,config=openIntegrationConfig(c.projectId,c.id,provider,c.revision,c.encryptedConfig);
  const record={status:'CREATING',code:null,connectorRevision:c.revision,actorId:input.userId,history:safeHistory(existing?.history,{status:'LINK_LOOKUP',at:new Date().toISOString(),actorId:input.userId})};
  if(!existing){const created=await tx.externalIssueLink.createMany({data:[{...identity,...record,correlationId:marker(input.projectId,input.subjectType,input.subjectId,subject.episode,c.id)}],skipDuplicates:true});if(!created.count)return {existing:await tx.externalIssueLink.findUniqueOrThrow({where:{projectId_connectorId_subjectType_subjectId_episode:identity}})};}
  else{const changed=await tx.externalIssueLink.updateMany({where:{id:existing.id,status:existing.status,updatedAt:existing.updatedAt},data:record});if(!changed.count)return {existing:await tx.externalIssueLink.findUniqueOrThrow({where:{id:existing.id}})};}
  return {row:await tx.externalIssueLink.findUniqueOrThrow({where:{projectId_connectorId_subjectType_subjectId_episode:identity}}),provider,config,priorStatus:existing?.status};
 });
 if('existing'in reservation)return publicIssueLink(reservation.existing);
 const {row,provider,config,priorStatus}=reservation;
 const outcome=await lookupExternalIssue(provider,config,input.externalId,wire);
 const c=await prisma.issueConnector.findFirst({where:{id:row.connectorId,projectId:row.projectId,revision:row.connectorRevision,revokedAt:null}});
 const final:IssueResult=!connectorApproved(c)?{status:'FAILED',code:'ISSUE_CONNECTOR_REVOKED'}:outcome;
 // A failed manual lookup cannot clear uncertainty about an earlier create.
 return finishIssue(row,priorStatus==='UNKNOWN'&&final.status!=='LINKED'?{status:'UNKNOWN',code:final.code}:final,input.userId);
}
export async function recoverContinuousIssues(){
 const now=new Date();const stale=await prisma.externalIssueLink.findMany({where:{status:'CREATING',updatedAt:{lt:new Date(now.getTime()-120000)}},take:50});
 for(const row of stale)await prisma.externalIssueLink.updateMany({where:{id:row.id,status:'CREATING',updatedAt:row.updatedAt},data:{status:'UNKNOWN',code:'ISSUE_DELIVERY_UNKNOWN',history:safeHistory(row.history,{status:'UNKNOWN',at:now.toISOString(),code:'ISSUE_DELIVERY_UNKNOWN'})}});
 await prisma.externalIssuePreview.deleteMany({where:{expiresAt:{lt:new Date(now.getTime()-24*3600000)}}});
}
