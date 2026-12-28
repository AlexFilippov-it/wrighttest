import type {FastifyInstance,FastifyReply,FastifyRequest} from 'fastify';
import {Prisma} from '@prisma/client';
import {z} from 'zod';
import prisma from '../prisma';
import {getAuthUser,getProjectAccessStatusCode,isApiTokenRequest} from '../utils/project-access';
import {isVerifiedHumanSession} from '../utils/human-session';
import {ApiImportError,applyApiImport,createApiImportPreview,getApiImportInventory,getApiImportPreview} from '../services/api-import';
const base='/projects/:projectId/api-import';
const id=z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/);
const previewSchema=z.strictObject({format:z.enum(['curl','postman','openapi']),source:z.string().min(1).max(524288),environmentId:id.nullable().optional()});
const selection=z.strictObject({operationId:id,name:z.string().trim().min(1).max(200).optional(),expectedStatus:z.number().int().min(100).max(599),assertSchema:z.boolean().optional()});
const applySchema=z.strictObject({version:z.string().regex(/^[a-f0-9]{64}$/),operationIds:z.array(id).min(1).max(100),checks:z.array(selection).min(1).max(100),suiteName:z.string().trim().min(1).max(100).optional()});
function actor(req:FastifyRequest,reply:FastifyReply){reply.header('Cache-Control','private, no-store');if(!isVerifiedHumanSession(req)||isApiTokenRequest(req)){reply.status(403).send({code:'FORBIDDEN'});return;}return getAuthUser(req).userId;}
function error(reply:FastifyReply,e:unknown){if(e instanceof ApiImportError)return reply.status(e.statusCode).send({code:e.code});if(e instanceof Prisma.PrismaClientKnownRequestError&&['P2002','P2034'].includes(e.code))return reply.status(409).send({code:'IMPORT_CONTEXT_CHANGED'});const status=getProjectAccessStatusCode(e);if(status===403||status===404)return reply.status(status).send({code:status===403?'FORBIDDEN':'NOT_FOUND'});return reply.status(500).send({code:'IMPORT_UNAVAILABLE'});}
export async function apiImportRoutes(app:FastifyInstance){
 app.post<{Params:{projectId:string}}>(base+'/preview',{bodyLimit:1024*1024},async(req,reply)=>{
  const userId=actor(req,reply);if(!userId)return;const parsed=previewSchema.safeParse(req.body);if(!parsed.success)return reply.status(400).send({code:'IMPORT_INVALID_INPUT'});
  try{return await createApiImportPreview({projectId:req.params.projectId,userId,environmentId:parsed.data.environmentId??null,format:parsed.data.format,source:parsed.data.source});}catch(e){return error(reply,e);}
 });
 app.get<{Params:{projectId:string};Querystring:{environmentId?:string}}>(base,async(req,reply)=>{
  const userId=actor(req,reply);if(!userId)return;const environmentId=req.query.environmentId??null;if(environmentId&&!id.safeParse(environmentId).success)return reply.status(400).send({code:'IMPORT_INVALID_INPUT'});
  try{return await prisma.$transaction(tx=>getApiImportInventory(tx,{userId},{projectId:req.params.projectId,environmentId}));}catch(e){return error(reply,e);}
 });
 app.get<{Params:{projectId:string;previewId:string}}>(base+'/:previewId',async(req,reply)=>{
  const userId=actor(req,reply);if(!userId)return;try{return await getApiImportPreview(req.params.projectId,userId,req.params.previewId);}catch(e){return error(reply,e);}
 });
 app.post<{Params:{projectId:string;previewId:string}}>(base+'/:previewId/apply',async(req,reply)=>{
  const userId=actor(req,reply);if(!userId)return;const parsed=applySchema.safeParse(req.body);if(!parsed.success)return reply.status(400).send({code:'IMPORT_SELECTION_INVALID'});
  try{return await applyApiImport({projectId:req.params.projectId,userId,previewId:req.params.previewId,...parsed.data});}catch(e){return error(reply,e);}
 });
}
