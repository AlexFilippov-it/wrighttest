import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import {z} from 'zod';
import {getAuthUser,isApiTokenRequest,requireProjectRole,getProjectAccessStatusCode,isProjectEnvironment} from '../utils/project-access';
import {isVerifiedHumanSession} from '../utils/human-session';
import {BrowserFileError,listBrowserFileFixtures,registerBrowserFileFixture,revokeBrowserFileFixture} from '../services/browser-files';

const base='/projects/:projectId/environments/:environmentId/file-fixtures';
const identifier=z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
type Params={projectId:string;environmentId:string;assetId?:string};
async function actor(req:FastifyRequest<{Params:Params}>,reply:FastifyReply){
 reply.header('Cache-Control','private, no-store');
 if(!isVerifiedHumanSession(req)||isApiTokenRequest(req))throw new BrowserFileError('FORBIDDEN',403);
 const {projectId,environmentId}=req.params;
 if(!identifier.safeParse(projectId).success||!identifier.safeParse(environmentId).success)throw new BrowserFileError('FILE_FIXTURE_INVALID',400);
 const userId=getAuthUser(req).userId;
 await requireProjectRole(projectId,userId,['OWNER','EDITOR','VIEWER']);
 if(!await isProjectEnvironment(projectId,environmentId))throw new BrowserFileError('FILE_FIXTURE_UNAVAILABLE',404);
 return {ns:{projectId,environmentId},userId};
}
function fail(reply:FastifyReply,e:unknown){
 if(e instanceof BrowserFileError)return reply.status(e.statusCode).send({code:e.code});
 const status=getProjectAccessStatusCode(e);
 return reply.status(status===403||status===404?status:500).send({code:status===403?'FORBIDDEN':status===404?'NOT_FOUND':'FILE_FIXTURE_UNAVAILABLE'});
}
export async function browserFileRoutes(app:FastifyInstance){
 app.get<{Params:Params}>(base,async(req,reply)=>{try {const {ns}=await actor(req,reply);return await listBrowserFileFixtures(ns);}catch(e){return fail(reply,e);}});
 app.post<{Params:Params}>(base,{bodyLimit:360*1024},async(req,reply)=>{try{const {ns,userId}=await actor(req,reply);return reply.status(201).send(await registerBrowserFileFixture(ns,userId,req.body));}catch(e){return fail(reply,e);}});
 app.delete<{Params:Params}>(base+'/:assetId',async(req,reply)=>{try{const {ns,userId}=await actor(req,reply);const parsed=identifier.safeParse(req.params.assetId);if(!parsed.success)throw new BrowserFileError('FILE_FIXTURE_INVALID',400);await revokeBrowserFileFixture(ns,userId,parsed.data);return reply.status(204).send();}catch(e){return fail(reply,e);}});
}
