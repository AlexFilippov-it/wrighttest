
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { executionBase, executionIdentity, createExecutionToken, listExecutionTokens, revokeExecutionToken, tokenCreateSchema, triggerSchema, triggerExecution, getInvocation, cancelExecution, ExecutionError } from '../services/execution';
import { getAuthUser, isApiTokenRequest, getProjectAccessStatusCode } from '../utils/project-access';
import { getExecutionSummary, buildExecutionFiles, getNativeSummary } from '../services/execution-report';
import AdmZip from 'adm-zip';
import prisma from '../prisma';
import { requireProjectRole } from '../utils/project-access';
import {getPrivateConfiguration,savePrivateConfiguration} from '../services/private-execution';
import {listDatabaseBindings,saveDatabaseBinding} from '../services/database-bindings';
import {recurringPreview,activateRecurring,pauseRecurring} from '../services/recurring-execution';
import {schedulerService} from '../services/scheduler';
import {z} from 'zod';

function failure(reply:FastifyReply,error:unknown){
  const n=error instanceof ExecutionError?error.statusCode:getProjectAccessStatusCode(error);
  return reply.code(n>=400&&n<500?n:500).send({error:error instanceof ExecutionError?error.code:n>=400&&n<500?'EXECUTION_REJECTED':'EXECUTION_UNAVAILABLE'});
}
function human(req:FastifyRequest){if(isApiTokenRequest(req))throw new ExecutionError(403,'HUMAN_SESSION_REQUIRED');return getAuthUser(req).userId;}
export async function executionRoutes(app:FastifyInstance){
  const privateBase='/projects/:projectId/environments/:environmentId/private-execution';
  app.get(privateBase,async(req,reply)=>{try{const p=req.params as {projectId:string,environmentId:string};return await getPrivateConfiguration(p.projectId,p.environmentId,human(req));}catch(err){return failure(reply,err);}});
  app.put(privateBase,async(req,reply)=>{try{const p=req.params as {projectId:string,environmentId:string};await savePrivateConfiguration(p.projectId,p.environmentId,human(req),req.body);return await getPrivateConfiguration(p.projectId,p.environmentId,human(req));}catch(err){return failure(reply,err);}});
  const bindingsBase='/projects/:projectId/environments/:environmentId/database-bindings';
  app.get(bindingsBase,async(req,reply)=>{try{const p=req.params as {projectId:string,environmentId:string};return await listDatabaseBindings(p.projectId,p.environmentId,human(req));}catch(err){return failure(reply,err);}});
  app.put(bindingsBase,async(req,reply)=>{try{const p=req.params as {projectId:string,environmentId:string};return await saveDatabaseBinding(p.projectId,p.environmentId,human(req),req.body);}catch(err){return failure(reply,err);}});
  app.get('/schedules/:id/recurring',async(req,reply)=>{try{const p=req.params as {id:string};return await recurringPreview(p.id,human(req));}catch(err){return failure(reply,err);}});
  app.post('/schedules/:id/recurring',async(req,reply)=>{try{const p=req.params as {id:string};const input=z.strictObject({version:z.string().regex(/^[a-f0-9]{64}$/),confirmed:z.literal(true)}).parse(req.body);const row=await activateRecurring(p.id,human(req),input.version);schedulerService.register(row);return {id:row.id,enabled:true};}catch(err){return failure(reply,err);}});
  app.delete('/schedules/:id/recurring',async(req,reply)=>{try{const p=req.params as {id:string};const row=await pauseRecurring(p.id,human(req));schedulerService.unregister(row.id);return {id:row.id,enabled:false};}catch(err){return failure(reply,err);}});
  app.get('/projects/:projectId/ci-tokens',async(req,reply)=>{
    try{const p=req.params as {projectId:string};return await listExecutionTokens(human(req),p.projectId);}catch(err){return failure(reply,err);}
  });
  app.post('/projects/:projectId/ci-tokens',{config:{rateLimit:{max:5,timeWindow:'1 minute'}}},async(req,reply)=>{
    try{const p=req.params as {projectId:string};const actor=human(req),input=tokenCreateSchema.safeParse(req.body);
      if(!input.success||input.data.projectId!==p.projectId)return reply.code(400).send({error:'INVALID_INPUT'});
      return reply.code(201).header('Cache-Control','no-store').send(await createExecutionToken(actor,input.data));
    }catch(err){return failure(reply,err);}
  });
  app.delete('/projects/:projectId/ci-tokens/:tokenId',async(req,reply)=>{
    try{const p=req.params as {projectId:string,tokenId:string};await revokeExecutionToken(human(req),p.projectId,p.tokenId);return reply.code(204).send();}catch(err){return failure(reply,err);}
  });
  app.get('/projects/:projectId/ci-executions',async(req,reply)=>{
    try{const p=req.params as {projectId:string};await requireProjectRole(p.projectId,human(req),['OWNER','EDITOR','VIEWER']);
      const rows=await prisma.executionInvocation.findMany({where:{projectId:p.projectId},orderBy:{createdAt:'desc'},take:10});return await Promise.all(rows.map(getExecutionSummary));
    }catch(err){return failure(reply,err);}
  });
  app.get('/v1/reports/:kind/:id',async(req,reply)=>{
    try{const p=req.params as {kind:string,id:string},q=req.query as {format?:string};const actor=human(req);
      if(!['check','suite'].includes(p.kind)||!/^[A-Za-z0-9_-]{1,128}$/.test(p.id))return reply.code(400).send({error:'INVALID_INPUT'});
      const summary=await getNativeSummary(p.kind as 'check'|'suite',p.id,actor);reply.header('Cache-Control','private, no-store');
      if(!q.format||q.format==='summary')return summary;
      const bundle=buildExecutionFiles(summary);
      if(q.format==='junit')return reply.type('application/xml').header('Content-Disposition','attachment; filename="junit.xml"').send(bundle.files['junit.xml']);
      if(q.format==='allure'){const zip=new AdmZip();for(const [name,body] of Object.entries(bundle.files))if(name.startsWith('allure-results/'))zip.addFile(name,Buffer.from(body));return reply.type('application/zip').header('Content-Disposition','attachment; filename="allure-results.zip"').send(zip.toBuffer());}
      return reply.code(400).send({error:'INVALID_FORMAT'});
    }catch(err){return failure(reply,err);}
  });
  app.get(executionBase+'/version',async(req,reply)=>{
    if(!executionIdentity(req))return reply.code(403).send({error:'CI_TOKEN_REQUIRED'});
    return {apiVersion:1,version:'0.8.0'};
  });
  app.post(executionBase,async(req,reply)=>{
    try{const identity=executionIdentity(req);if(!identity)throw new ExecutionError(403,'CI_TOKEN_REQUIRED');
      const input=triggerSchema.safeParse(req.body);if(!input.success)return reply.code(400).send({error:'INVALID_INPUT'});
      const result=await triggerExecution(identity,input.data);
      const inv=await getInvocation(result.id,identity);
      return reply.code(result.replayed?200:202).header('Cache-Control','no-store').send({...await getExecutionSummary(inv),replayed:result.replayed});
    }catch(err){return failure(reply,err);}
  });
  app.get(executionBase+'/:id',async(req,reply)=>{
    try{const p=req.params as {id:string};const identity=executionIdentity(req);const inv=await getInvocation(p.id,identity,identity?undefined:human(req));
      return reply.header('Cache-Control','no-store').send(await getExecutionSummary(inv));
    }catch(err){return failure(reply,err);}
  });
  app.post(executionBase+'/:id/cancel',async(req,reply)=>{
    try{const identity=executionIdentity(req);if(!identity)throw new ExecutionError(403,'CI_TOKEN_REQUIRED');const p=req.params as {id:string};return await cancelExecution(identity,p.id);}catch(err){return failure(reply,err);}
  });
  app.get(executionBase+'/:id/report',async(req,reply)=>{
    try{const p=req.params as {id:string};const identity=executionIdentity(req);const inv=await getInvocation(p.id,identity,identity?undefined:human(req));
      const summary=await getExecutionSummary(inv);return reply.header('Cache-Control','no-store').send(buildExecutionFiles(summary));
    }catch(err){return failure(reply,err);}
  });
}
