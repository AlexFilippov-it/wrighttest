import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import {z} from 'zod';
import prisma from '../prisma';
import {getAuthUser,isApiTokenRequest,getProjectAccessStatusCode} from '../utils/project-access';
import {isVerifiedHumanSession} from '../utils/human-session';
import {ExecutionError} from '../services/execution';
import {monitorDraftSchema} from '../services/monitor-policy';
import {activateMonitor,createMonitorDraft,editMonitor,getMonitor,listMonitors,monitorPreview,pauseMonitor,setMonitorMaintenance} from '../services/quality-monitor';
import {schedulerService} from '../services/scheduler';
function human(req:FastifyRequest){if(!isVerifiedHumanSession(req)||isApiTokenRequest(req))throw new ExecutionError(403,'HUMAN_SESSION_REQUIRED');return getAuthUser(req).userId;}
function fail(reply:FastifyReply,e:unknown){const n=e instanceof ExecutionError?e.statusCode:getProjectAccessStatusCode(e);return reply.status(n>=400&&n<500?n:500).send({code:e instanceof ExecutionError?e.code:n>=400&&n<500?'MONITOR_FORBIDDEN':'MONITOR_UNAVAILABLE'});}
async function scope(projectId:string,id:string){if(!await prisma.qualityMonitor.findFirst({where:{id,projectId},select:{id:true}}))throw new ExecutionError(404,'MONITOR_NOT_FOUND');}
type Params={projectId:string;id:string};
export async function qualityMonitorRoutes(app:FastifyInstance){const base='/projects/:projectId/monitors';
 app.get<{Params:{projectId:string}}>(base,async(req,reply)=>{try{return {items:await listMonitors(req.params.projectId,human(req))};}catch(e){return fail(reply,e);}});
 app.post<{Params:{projectId:string}}>(base,{bodyLimit:8192},async(req,reply)=>{try{const input=monitorDraftSchema.safeParse(req.body);if(!input.success)throw new ExecutionError(400,'MONITOR_INVALID_INPUT');const m=await createMonitorDraft(req.params.projectId,human(req),input.data);return reply.code(201).send(await getMonitor(req.params.projectId,m.id,human(req)));}catch(e){return fail(reply,e);}});
 app.get<{Params:Params}>(base+'/:id',async(req,reply)=>{try{return await getMonitor(req.params.projectId,req.params.id,human(req));}catch(e){return fail(reply,e);}});
 app.patch<{Params:Params}>(base+'/:id',{bodyLimit:8192},async(req,reply)=>{try{const actor=human(req);await scope(req.params.projectId,req.params.id);const input=monitorDraftSchema.safeParse(req.body);if(!input.success)throw new ExecutionError(400,'MONITOR_INVALID_INPUT');await editMonitor(req.params.id,actor,input.data);return await getMonitor(req.params.projectId,req.params.id,actor);}catch(e){return fail(reply,e);}});
 app.get<{Params:Params}>(base+'/:id/preview',async(req,reply)=>{try{const actor=human(req);await scope(req.params.projectId,req.params.id);return await monitorPreview(req.params.id,actor);}catch(e){return fail(reply,e);}});
 app.post<{Params:Params}>(base+'/:id/activate',{bodyLimit:1024},async(req,reply)=>{try{const actor=human(req);await scope(req.params.projectId,req.params.id);const b=z.strictObject({version:z.string().regex(/^[a-f0-9]{64}$/),confirmed:z.literal(true)}).safeParse(req.body);if(!b.success)throw new ExecutionError(400,'MONITOR_INVALID_INPUT');const s=await activateMonitor(req.params.id,actor,b.data.version);schedulerService.register(s);return await getMonitor(req.params.projectId,req.params.id,actor);}catch(e){return fail(reply,e);}});
 app.post<{Params:Params}>(base+'/:id/pause',async(req,reply)=>{try{const actor=human(req);await scope(req.params.projectId,req.params.id);const s=await pauseMonitor(req.params.id,actor);schedulerService.unregister(s.id);return await getMonitor(req.params.projectId,req.params.id,actor);}catch(e){return fail(reply,e);}});
 app.post<{Params:Params}>(base+'/:id/maintenance',{bodyLimit:1024},async(req,reply)=>{try{const actor=human(req);await scope(req.params.projectId,req.params.id);const b=z.strictObject({until:z.string().datetime({offset:true}).nullable()}).safeParse(req.body);if(!b.success)throw new ExecutionError(400,'MONITOR_INVALID_INPUT');await setMonitorMaintenance(req.params.id,actor,b.data.until?new Date(b.data.until):null);return await getMonitor(req.params.projectId,req.params.id,actor);}catch(e){return fail(reply,e);}});
}
