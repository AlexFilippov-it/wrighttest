import {Prisma} from '@prisma/client';
import {randomUUID} from 'node:crypto';
import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import {z} from 'zod';
import prisma from '../prisma';
import {getAuthUser,getProjectAccessStatusCode,isApiTokenRequest,requireProjectRole} from '../utils/project-access';
import {isVerifiedHumanSession} from '../utils/human-session';
import {IntegrationError,integrationName,assertIntegrationTarget,parseIntegrationConfig,sealIntegrationConfig,openIntegrationConfig,configMask,safeId,type ChannelType} from '../services/continuous-integrations';
import {enqueueTestDelivery,processContinuousDelivery,publicDelivery} from '../services/continuous-delivery';
const type=z.enum(['telegram','slack','webhook','smtp']);
const Create=z.strictObject({type,name:integrationName,config:z.unknown(),confirmEgress:z.literal(true),onFailed:z.boolean().default(true),onRecovered:z.boolean().default(true),onPassed:z.boolean().default(false),enabled:z.boolean().default(true)});
const Update=z.strictObject({name:integrationName.optional(),config:z.unknown().optional(),confirmEgress:z.boolean().optional(),onFailed:z.boolean().optional(),onRecovered:z.boolean().optional(),onPassed:z.boolean().optional(),enabled:z.boolean().optional(),expectedRevision:z.number().int().positive().optional()});
function dbJson(v:unknown){return v as Prisma.InputJsonValue;}
function publicChannel(row:any){const {encryptedConfig:_secret,config,...rest}=row;return {...rest,config:configMask(row.type as ChannelType,config),egressApproved:!!row.egressApprovedAt&&!!row.encryptedConfig&&!row.revokedAt};}
function human(req:FastifyRequest){if(!isVerifiedHumanSession(req)||isApiTokenRequest(req))throw new IntegrationError('FORBIDDEN',403);return getAuthUser(req).userId;}
function fail(reply:FastifyReply,e:unknown){if(e instanceof IntegrationError)return reply.status(e.statusCode).send({code:e.code,error:e.code});if(e instanceof Prisma.PrismaClientKnownRequestError&&['P2002','P2034'].includes(e.code))return reply.status(409).send({code:'INTEGRATION_CHANGED'});const status=getProjectAccessStatusCode(e);return reply.status([403,404].includes(status)?status:500).send({code:status===403?'FORBIDDEN':status===404?'NOT_FOUND':'INTEGRATION_UNAVAILABLE'});}
export async function channelRoutes(app:FastifyInstance){
 app.get<{Params:{projectId:string}}>('/projects/:projectId/channels',async(req,reply)=>{
  reply.header('Cache-Control','private, no-store');try{const userId=getAuthUser(req).userId;await requireProjectRole(req.params.projectId,userId,['OWNER','EDITOR','VIEWER']);const rows=await prisma.notificationChannel.findMany({where:{projectId:req.params.projectId,revokedAt:null},orderBy:{createdAt:'asc'},take:100});return rows.map(publicChannel);}catch(e){return fail(reply,e);}
 });
 app.post<{Params:{projectId:string}}>('/projects/:projectId/channels',async(req,reply)=>{
  reply.header('Cache-Control','private, no-store');try{const userId=human(req),input=Create.safeParse(req.body);if(!input.success)throw new IntegrationError('INTEGRATION_APPROVAL_REQUIRED');const c=input.data,projectId=req.params.projectId;await requireProjectRole(projectId,userId,['OWNER']);const config=assertIntegrationTarget(c.type,c.config);
   const id=randomUUID();const row=await prisma.notificationChannel.create({data:{id,projectId,type:c.type,name:c.name,config:dbJson(configMask(c.type,config)),encryptedConfig:sealIntegrationConfig(projectId,id,c.type,1,config),egressApprovedAt:c.enabled?new Date():null,enabled:c.enabled,onFailed:c.onFailed,onRecovered:c.onRecovered,onPassed:c.onPassed}});
   return reply.status(201).send(publicChannel(row));
  }catch(e){return fail(reply,e);}
 });
 app.patch<{Params:{id:string}}>('/channels/:id',async(req,reply)=>{
  reply.header('Cache-Control','private, no-store');try{const userId=human(req),input=Update.safeParse(req.body);if(!input.success)throw new IntegrationError('INTEGRATION_CONFIG_INVALID');const patch=input.data;
   const row=await prisma.$transaction(async tx=>{
    const existing=await tx.notificationChannel.findFirst({where:{id:req.params.id,revokedAt:null}});if(!existing)throw new IntegrationError('NOT_FOUND',404);
    await requireProjectRole(existing.projectId,userId,['OWNER'],tx);
    if(patch.expectedRevision!==undefined&&patch.expectedRevision!==existing.revision)throw new IntegrationError('INTEGRATION_CHANGED',409);
    const parsedType=type.safeParse(existing.type);if(!parsedType.success)throw new IntegrationError('INTEGRATION_CONFIG_INVALID');
    const t=parsedType.data,enabled=patch.enabled??existing.enabled;
    if((patch.config!==undefined||enabled&&(!existing.egressApprovedAt||!existing.enabled))&&patch.confirmEgress!==true)throw new IntegrationError('INTEGRATION_APPROVAL_REQUIRED',409);
    const raw=patch.config!==undefined?patch.config:existing.encryptedConfig?openIntegrationConfig(existing.projectId,existing.id,t,existing.revision,existing.encryptedConfig):existing.config;
    const config=enabled?assertIntegrationTarget(t,raw):parseIntegrationConfig(t,raw);
    const revision=existing.revision+1;const changed=await tx.notificationChannel.updateMany({where:{id:existing.id,revision:existing.revision,revokedAt:null},data:{revision,name:patch.name??existing.name,config:dbJson(configMask(t,config)),encryptedConfig:sealIntegrationConfig(existing.projectId,existing.id,t,revision,config),enabled,egressApprovedAt:enabled?(patch.confirmEgress?new Date():existing.egressApprovedAt):null,onFailed:patch.onFailed??existing.onFailed,onRecovered:patch.onRecovered??existing.onRecovered,onPassed:patch.onPassed??existing.onPassed}});
    if(changed.count!==1)throw new IntegrationError('INTEGRATION_CHANGED',409);return tx.notificationChannel.findUniqueOrThrow({where:{id:existing.id}});
   });return publicChannel(row);
  }catch(e){return fail(reply,e);}
 });
 app.delete<{Params:{id:string}}>('/channels/:id',async(req,reply)=>{
  try{const userId=human(req);await prisma.$transaction(async tx=>{const c=await tx.notificationChannel.findFirst({where:{id:req.params.id,revokedAt:null}});if(!c)throw new IntegrationError('NOT_FOUND',404);await requireProjectRole(c.projectId,userId,['OWNER'],tx);await tx.notificationChannel.updateMany({where:{id:c.id,revision:c.revision},data:{enabled:false,revokedAt:new Date(),egressApprovedAt:null,encryptedConfig:null,config:dbJson(configMask(c.type as ChannelType,c.config)),revision:{increment:1}}});});return reply.status(204).send();}catch(e){return fail(reply,e);}
 });
 app.post<{Params:{id:string}}>('/channels/:id/test',async(req,reply)=>{
  reply.header('Cache-Control','private, no-store');try{const userId=human(req);if(!z.strictObject({confirm:z.literal(true)}).safeParse(req.body).success)throw new IntegrationError('INTEGRATION_APPROVAL_REQUIRED',409);const c=await prisma.notificationChannel.findUnique({where:{id:req.params.id},select:{projectId:true}});if(!c)throw new IntegrationError('NOT_FOUND',404);await requireProjectRole(c.projectId,userId,['OWNER']);const d=await enqueueTestDelivery(req.params.id,c.projectId);await processContinuousDelivery(d.id);const actual=await prisma.notificationDelivery.findUniqueOrThrow({where:{id:d.id}});return {ok:actual.status==='DELIVERED',deliveryId:d.id,status:actual.status,code:actual.code};}catch(e){return fail(reply,e);}
 });
 // A draft is a preview only, not a bypass around destination authorization.
 app.post<{Params:{projectId:string}}>('/projects/:projectId/channels/test',async(req,reply)=>{
  try{const userId=human(req);await requireProjectRole(req.params.projectId,userId,['OWNER']);return reply.status(409).send({code:'SAVE_AND_CONFIRM_CHANNEL_REQUIRED'});}catch(e){return fail(reply,e);}
 });
 app.get<{Params:{projectId:string};Querystring:{limit?:string;cursor?:string}}>('/projects/:projectId/deliveries',async(req,reply)=>{
  reply.header('Cache-Control','private, no-store');try{const userId=human(req),projectId=req.params.projectId;await requireProjectRole(projectId,userId,['OWNER','EDITOR','VIEWER']);const limit=z.coerce.number().int().min(1).max(100).default(50).parse(req.query.limit);
   const cursor=req.query.cursor;if(cursor&&!safeId.safeParse(cursor).success)throw new IntegrationError('DELIVERY_CURSOR_INVALID');if(cursor&&!await prisma.notificationDelivery.findFirst({where:{id:cursor,projectId},select:{id:true}}))throw new IntegrationError('DELIVERY_CURSOR_INVALID');
   const rows=await prisma.notificationDelivery.findMany({where:{projectId},orderBy:[{createdAt:'desc'},{id:'desc'}],take:limit+1,...(cursor?{cursor:{id:cursor},skip:1}:{})});return {items:rows.slice(0,limit).map(publicDelivery),nextCursor:rows.length>limit?rows[limit-1].id:null};
  }catch(e){return fail(reply,e);}
 });
}
