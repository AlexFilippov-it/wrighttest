import {randomUUID} from 'node:crypto';
import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import {Prisma} from '@prisma/client';
import {z} from 'zod';
import prisma from '../prisma';
import {getAuthUser,getProjectAccessStatusCode,isApiTokenRequest,requireProjectRole} from '../utils/project-access';
import {isVerifiedHumanSession} from '../utils/human-session';
import {IntegrationError,integrationName,assertIntegrationTarget,sealIntegrationConfig,openIntegrationConfig,configMask,safeId,type IssueProvider} from '../services/continuous-integrations';
import {prepareIssuePreview,approveIssueCreate,linkExistingIssue,publicIssueLink} from '../services/continuous-issues';
const types=z.enum(['jira','linear']);
const subject=z.enum(['FAILURE_GROUP','MONITOR_INCIDENT']);
const Create=z.strictObject({provider:types,name:integrationName,config:z.unknown(),confirmEgress:z.literal(true)});
const Patch=z.strictObject({name:integrationName.optional(),config:z.unknown().optional(),confirmEgress:z.literal(true),expectedRevision:z.number().int().positive()});
const Preview=z.strictObject({connectorId:safeId,subjectType:subject,subjectId:safeId,title:z.string().max(180).optional(),description:z.string().max(3800).optional()});
const Approve=z.strictObject({previewId:safeId,digest:z.string().regex(/^[a-f0-9]{64}$/),confirm:z.literal(true)});
const Link=z.strictObject({connectorId:safeId,subjectType:subject,subjectId:safeId,externalId:z.string().min(1).max(512),confirm:z.literal(true)});
const json=(v:unknown)=>v as Prisma.InputJsonValue;
const actor=(req:FastifyRequest)=>{if(!isVerifiedHumanSession(req)||isApiTokenRequest(req))throw new IntegrationError('FORBIDDEN',403);return getAuthUser(req).userId;};
function publicConnector(c:any){const {encryptedConfig:_secret,config,...rest}=c;return {...rest,config:configMask(c.provider as IssueProvider,config),egressApproved:!!c.egressApprovedAt&&!c.revokedAt};}
function fail(reply:FastifyReply,e:unknown){if(e instanceof IntegrationError)return reply.status(e.statusCode).send({code:e.code});if(e instanceof Prisma.PrismaClientKnownRequestError&&['P2002','P2034'].includes(e.code))return reply.status(409).send({code:'ISSUE_CONTEXT_CHANGED'});const status=getProjectAccessStatusCode(e);return reply.status(status===403||status===404?status:500).send({code:status===403?'FORBIDDEN':status===404?'NOT_FOUND':'ISSUE_UNAVAILABLE'});}
export async function continuousIssueRoutes(app:FastifyInstance){
 const base='/projects/:projectId/issue-connectors',issues='/projects/:projectId/issues';
 const scoped=(reply:FastifyReply)=>reply.header('Cache-Control','private, no-store');
 app.get<{Params:{projectId:string}}>(base,async(req,reply)=>{
  scoped(reply);try{const userId=actor(req),projectId=req.params.projectId;await requireProjectRole(projectId,userId,['OWNER','EDITOR','VIEWER']);return (await prisma.issueConnector.findMany({where:{projectId,revokedAt:null},orderBy:{createdAt:'asc'},take:50})).map(publicConnector);}catch(e){return fail(reply,e);}
 });
 app.post<{Params:{projectId:string}}>(base,async(req,reply)=>{
  scoped(reply);try{const userId=actor(req),projectId=req.params.projectId,d=Create.safeParse(req.body);if(!d.success)throw new IntegrationError('INTEGRATION_APPROVAL_REQUIRED');await requireProjectRole(projectId,userId,['OWNER']);const c=d.data,config=assertIntegrationTarget(c.provider,c.config),id=randomUUID();const row=await prisma.issueConnector.create({data:{id,projectId,provider:c.provider,name:c.name,config:json(configMask(c.provider,config)),encryptedConfig:sealIntegrationConfig(projectId,id,c.provider,1,config),egressApprovedAt:new Date()}});return reply.status(201).send(publicConnector(row));}catch(e){return fail(reply,e);}
 });
 app.patch<{Params:{projectId:string;id:string}}>(base+'/:id',async(req,reply)=>{
  scoped(reply);try{const userId=actor(req),projectId=req.params.projectId,d=Patch.safeParse(req.body);if(!d.success)throw new IntegrationError('INTEGRATION_APPROVAL_REQUIRED');const row=await prisma.$transaction(async tx=>{await requireProjectRole(projectId,userId,['OWNER'],tx);const c=await tx.issueConnector.findFirst({where:{id:req.params.id,projectId,revokedAt:null,revision:d.data.expectedRevision}});if(!c)throw new IntegrationError('ISSUE_CONTEXT_CHANGED',409);const t=types.parse(c.provider),config=assertIntegrationTarget(t,d.data.config??openIntegrationConfig(projectId,c.id,t,c.revision,c.encryptedConfig)),revision=c.revision+1;const changed=await tx.issueConnector.updateMany({where:{id:c.id,projectId,revision:c.revision,revokedAt:null},data:{revision,name:d.data.name??c.name,config:json(configMask(t,config)),encryptedConfig:sealIntegrationConfig(projectId,c.id,t,revision,config),egressApprovedAt:new Date()}});if(changed.count!==1)throw new IntegrationError('ISSUE_CONTEXT_CHANGED',409);return tx.issueConnector.findUniqueOrThrow({where:{id:c.id}});});return publicConnector(row);}catch(e){return fail(reply,e);}
 });
 app.delete<{Params:{projectId:string;id:string}}>(base+'/:id',async(req,reply)=>{
  try{const userId=actor(req),projectId=req.params.projectId;await requireProjectRole(projectId,userId,['OWNER']);const changed=await prisma.issueConnector.updateMany({where:{id:req.params.id,projectId,revokedAt:null},data:{revokedAt:new Date(),egressApprovedAt:null,encryptedConfig:'',revision:{increment:1}}});if(changed.count!==1)throw new IntegrationError('NOT_FOUND',404);return reply.status(204).send();}catch(e){return fail(reply,e);}
 });
 app.post<{Params:{projectId:string}}>(issues+'/preview',async(req,reply)=>{
  scoped(reply);try{const userId=actor(req),d=Preview.safeParse(req.body);if(!d.success)throw new IntegrationError('ISSUE_PREVIEW_INVALID');return await prepareIssuePreview({projectId:req.params.projectId,userId,...d.data});}catch(e){return fail(reply,e);}
 });
 app.post<{Params:{projectId:string}}>(issues+'/create',async(req,reply)=>{
  scoped(reply);try{const userId=actor(req),d=Approve.safeParse(req.body);if(!d.success)throw new IntegrationError('ISSUE_CONFIRMATION_REQUIRED',409);return await approveIssueCreate({projectId:req.params.projectId,userId,previewId:d.data.previewId,digest:d.data.digest});}catch(e){return fail(reply,e);}
 });
 app.post<{Params:{projectId:string}}>(issues+'/link',async(req,reply)=>{
  scoped(reply);try{const userId=actor(req),d=Link.safeParse(req.body);if(!d.success)throw new IntegrationError('ISSUE_CONFIRMATION_REQUIRED',409);return await linkExistingIssue({projectId:req.params.projectId,userId,connectorId:d.data.connectorId,subjectId:d.data.subjectId,subjectType:d.data.subjectType,externalId:d.data.externalId});}catch(e){return fail(reply,e);}
 });
 app.get<{Params:{projectId:string};Querystring:{subjectType?:string;subjectId?:string}}>(issues,async(req,reply)=>{
  scoped(reply);try{const userId=actor(req),projectId=req.params.projectId;await requireProjectRole(projectId,userId,['OWNER','EDITOR','VIEWER']);const query=z.strictObject({subjectType:subject,subjectId:safeId}).safeParse(req.query);if(!query.success)throw new IntegrationError('ISSUE_SUBJECT_INVALID');const rows=await prisma.externalIssueLink.findMany({where:{projectId,...query.data},orderBy:{createdAt:'desc'},take:100});return rows.map(publicIssueLink);}catch(e){return fail(reply,e);}
 });
}
