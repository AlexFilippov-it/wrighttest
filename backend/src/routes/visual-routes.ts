import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import {z} from 'zod';import {Prisma} from '@prisma/client';
import {getAuthUser,isApiTokenRequest,getProjectAccessStatusCode} from '../utils/project-access';
import {isVerifiedHumanSession} from '../utils/human-session';
import {getVisualState,approveVisualCapture,activateVisualVersion,getVisualCaptureImage,getVisualVersionImage} from '../services/visual-store';
import {VisualError} from '../services/visual-types';
const id=z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);const base='/projects/:projectId/visual';
const scope=z.strictObject({checkId:id,environmentId:id,stepInstanceId:id});
const approve=z.strictObject({expectedRevision:z.number().int().min(0),reason:z.string().trim().min(1).max(300)});
const activate=approve.extend({versionId:id});
function human(req:FastifyRequest,reply:FastifyReply){reply.header('Cache-Control','private, no-store');if(!isVerifiedHumanSession(req)||isApiTokenRequest(req)){reply.status(403).send({code:'FORBIDDEN'});return;}return getAuthUser(req).userId;}
function fail(reply:FastifyReply,e:unknown){if(e instanceof VisualError)return reply.status(e.statusCode).send({code:e.code});if(e instanceof Prisma.PrismaClientKnownRequestError&&['P2002','P2034'].includes(e.code))return reply.status(409).send({code:'VISUAL_BASELINE_STALE'});const status=getProjectAccessStatusCode(e);if(status===403||status===404)return reply.status(status).send({code:status===403?'FORBIDDEN':'NOT_FOUND'});return reply.status(500).send({code:'VISUAL_UNAVAILABLE'});}
export async function visualRoutes(app:FastifyInstance){
 app.get<{Params:{projectId:string}}>(base,async(req,reply)=>{const userId=human(req,reply);if(!userId)return;const parsed=scope.safeParse(req.query);if(!parsed.success)return reply.status(400).send({code:'INVALID_INPUT'});try{return await getVisualState({projectId:req.params.projectId,userId,...parsed.data});}catch(e){return fail(reply,e);}});
 app.post<{Params:{projectId:string;captureId:string}}>(base+'/captures/:captureId/approve',async(req,reply)=>{const userId=human(req,reply);if(!userId)return;const parsed=approve.safeParse(req.body);if(!parsed.success)return reply.status(400).send({code:'INVALID_INPUT'});try{return await approveVisualCapture({projectId:req.params.projectId,userId,captureId:req.params.captureId,...parsed.data});}catch(e){return fail(reply,e);}});
 app.post<{Params:{projectId:string;baselineId:string}}>(base+'/baselines/:baselineId/activate',async(req,reply)=>{const userId=human(req,reply);if(!userId)return;const parsed=activate.safeParse(req.body);if(!parsed.success)return reply.status(400).send({code:'INVALID_INPUT'});try{return await activateVisualVersion({projectId:req.params.projectId,userId,baselineId:req.params.baselineId,...parsed.data});}catch(e){return fail(reply,e);}});
 app.get<{Params:{projectId:string;captureId:string};Querystring:{kind?:string}}>(base+'/captures/:captureId/image',async(req,reply)=>{const userId=human(req,reply);if(!userId)return;const kind=req.query.kind;if(kind!=='actual'&&kind!=='diff')return reply.status(400).send({code:'INVALID_INPUT'});try{const image=await getVisualCaptureImage({projectId:req.params.projectId,userId,captureId:req.params.captureId,kind});return reply.type('image/png').header('X-Content-Type-Options','nosniff').send(image);}catch(e){return fail(reply,e);}});
 app.get<{Params:{projectId:string;versionId:string}}>(base+'/versions/:versionId/image',async(req,reply)=>{const userId=human(req,reply);if(!userId)return;try{const image=await getVisualVersionImage({projectId:req.params.projectId,userId,versionId:req.params.versionId});return reply.type('image/png').header('X-Content-Type-Options','nosniff').send(image);}catch(e){return fail(reply,e);}});
}
