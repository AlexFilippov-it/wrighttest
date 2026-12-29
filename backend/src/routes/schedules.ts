import { sanitizeRunDiagnostic } from '../utils/run-output-privacy';
import {isBoundedCron} from '../utils/bounded-cron';
import { CronExpressionParser } from 'cron-parser';
import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import prisma from '../prisma';
import { schedulerService } from '../services/scheduler';
import { getAuthUser, getProjectAccessStatusCode, requireProjectRole, isApiTokenRequest } from '../utils/project-access';
import {isVerifiedHumanSession} from '../utils/human-session';
import {WorkspaceError} from '../services/ai-workspace-policy';
import {isRecurringSchedule,pauseRecurring} from '../services/recurring-execution';
import {isControlledGenericSchedule,genericScheduleActivationSchema} from '../services/ai-workspace-schedule-policy';
import {activateGenericSchedule,makeGenericSchedulePreview,revokeGenericSchedule,updateGenericScheduleTime} from '../services/ai-workspace-generic-schedule';

const ScheduleSchema = z.object({
  name: z.string().min(1).max(100),
  cron: z.string().min(1).max(256),
  suiteId: z.string().optional(),
  testId: z.string().optional(),
  environmentId: z.string().optional(),
  enabled: z.boolean().default(false)
}).refine((value) => Boolean(value.suiteId) !== Boolean(value.testId), {
  message: 'Either suiteId or testId is required'
});

const UpdateScheduleSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  cron: z.string().min(1).max(256).optional(),
  timezone: z.string().min(1).max(100).optional(),
  suiteId: z.string().optional().nullable(),
  testId: z.string().optional().nullable(),
  environmentId: z.string().optional().nullable(),
  enabled: z.boolean().optional()
});

async function validateScheduleTarget(projectId: string, suiteId?: string | null, testId?: string | null, environmentId?: string | null) {
  if (suiteId) {
    const suite = await prisma.suite.findUnique({ where: { id: suiteId } });
    if (!suite || suite.projectId !== projectId) {
      throw new Error('Suite not found');
    }
  }

  if (testId) {
    const test = await prisma.test.findUnique({ where: { id: testId } });
    if (!test || test.projectId !== projectId) {
      throw new Error('Test not found');
    }
  }

  if (environmentId) {
    const environment = await prisma.environment.findUnique({ where: { id: environmentId } });
    if (!environment || environment.projectId !== projectId) {
      throw new Error('Environment not found');
    }
  }
}

async function loadScheduleOr404(id: string) {
  return prisma.schedule.findUnique({ where: { id } });
}

type RunStatus = 'PENDING' | 'RUNNING' | 'PASSED' | 'FAILED';

function groupRunsByTick(runs: Array<{
  id: string;
  status: RunStatus;
  startedAt: Date;
  durationMs: number | null;
  error: string | null;
  test: { name: string };
}>) {
  const buckets = new Map<string, typeof runs>();

  for (const run of runs) {
    const tick = new Date(run.startedAt);
    tick.setSeconds(0, 0);
    const key = tick.toISOString();
    const current = buckets.get(key) ?? [];
    current.push(run);
    buckets.set(key, current);
  }

  return Array.from(buckets.entries()).map(([tick, tickRuns]) => {
    const passed = tickRuns.filter((run) => run.status === 'PASSED').length;
    const failed = tickRuns.filter((run) => run.status === 'FAILED').length;
    const total = tickRuns.length;
    const allDone = tickRuns.every((run) => run.status === 'PASSED' || run.status === 'FAILED');

    return {
      tick,
      status: !allDone ? 'RUNNING' : failed > 0 ? 'FAILED' : 'PASSED',
      summary: `${passed}/${total} passed`,
      durationMs: tickRuns.reduce((sum, run) => sum + (run.durationMs ?? 0), 0),
      runs: tickRuns.map((run) => ({
        id: run.id,
        testName: run.test.name,
        status: run.status,
        durationMs: run.durationMs,
        startedAt: run.startedAt,
        error: run.error
      }))
    };
  });
}

function getNextRunAt(cronExpression: string, referenceDate: Date, timezone?:string|null) {
  try {
    if (!isBoundedCron(cronExpression)) return null;
    const interval = CronExpressionParser.parse(cronExpression, {
      currentDate: referenceDate, ...(timezone?{tz:timezone}:{})
    });
    return interval.next().toDate();
  } catch {
    return null;
  }
}

export async function scheduleRoutes(fastify: FastifyInstance) {
  fastify.get<{ Params: { projectId: string } }>('/projects/:projectId/schedules', async (req, reply) => {
    const { userId } = getAuthUser(req);
    try {
      await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR', 'VIEWER']);
    } catch (error) {
      return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Forbidden' });
    }

    return prisma.schedule.findMany({
      where: { projectId: req.params.projectId },
      include: {
        suite: { select: { id: true, name: true, projectId: true, testIds: true } },
        test: { select: { id: true, name: true, projectId: true, device: true, steps: true } },
        environment: { select: { id: true, name: true, projectId: true } },
        qualityMonitor: {select:{id:true}},
        runs: {
          orderBy: { startedAt: 'desc' },
          take: 1,
          select: { status: true, startedAt: true }
        }
      },
      orderBy: { createdAt: 'desc' }
    }).then((schedules) => schedules.map((schedule) => {
      const lastRun = schedule.runs[0];
      const suite = schedule.suite?.projectId === schedule.projectId ? schedule.suite : null;
      const test = schedule.test?.projectId === schedule.projectId ? schedule.test : null;
      const environment = schedule.environment?.projectId === schedule.projectId ? schedule.environment : null;

      return {
        id: schedule.id,
        name: schedule.name,
        cron: schedule.cron,
        timezone: schedule.timezone,
        projectId: schedule.projectId,
        suiteId: suite?.id ?? null,
        suite: suite ? { id: suite.id, name: suite.name, testIds: suite.testIds } : null,
        testId: test?.id ?? null,
        test: test ? {
          id: test.id, name: test.name, device: test.device,
          stepCount: Array.isArray(test.steps) ? test.steps.length : 0
        } : null,
        environmentId: environment?.id ?? null,
        environment: environment ? { id: environment.id, name: environment.name } : null,
        enabled: schedule.enabled,
        workspaceControlled:isControlledGenericSchedule(schedule)||isRecurringSchedule(schedule),
        monitorId:schedule.qualityMonitor?.id??null,
        lastRunAt: lastRun?.startedAt ?? schedule.lastRunAt,
        lastRunStatus: lastRun?.status ?? null,
        nextRunAt: schedule.enabled
          ? getNextRunAt(schedule.cron, lastRun?.startedAt ?? schedule.lastRunAt ?? schedule.createdAt,schedule.timezone)
          : null,
        createdAt: schedule.createdAt
      };
    }));
  });

  fastify.get<{
    Params: { id: string };
    Querystring: { page?: string; limit?: string };
  }>('/schedules/:id/history', async (req, reply) => {
    const schedule = await prisma.schedule.findUnique({
      where: { id: req.params.id },
      include: { suite: {select:{id:true,name:true,projectId:true}},test:{select:{id:true,projectId:true}} }
    });

    if (!schedule) {
      return reply.status(404).send({ error: 'Schedule not found' });
    }

    const { userId } = getAuthUser(req);
    let metadataOnly:boolean;
    try {
      const access=await requireProjectRole(schedule.projectId, userId, ['OWNER', 'EDITOR', 'VIEWER']);
      metadataOnly=access.member.role==='VIEWER'||isApiTokenRequest(req);
    } catch (error) {
      return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Forbidden' });
    }

    const page = Math.max(1, Math.min(10000, Math.trunc(Number(req.query.page ?? 1))||1));
    const limit = Math.max(1, Math.min(100, Math.trunc(Number(req.query.limit ?? 20))||20));
    const skip = (page - 1) * limit;

    const runs = await prisma.testRun.findMany({
      where: { scheduleId: schedule.id,test:{projectId:schedule.projectId} },
      select: {id:true,status:true,startedAt:true,durationMs:true,error:true,environmentId:true,environment:{select:{projectId:true}},test:{select:{name:true}}},
      orderBy: { startedAt: 'desc' },
      skip,
      take: limit
    });

    const total = await prisma.testRun.count({
      where: { scheduleId: schedule.id,test:{projectId:schedule.projectId} }
    });

    reply.header('Cache-Control','private, no-store');
    return {
      schedule: {
        id: schedule.id,
        name: sanitizeRunDiagnostic(schedule.name),
        cron: schedule.cron,
        timezone: schedule.timezone,
        projectId: schedule.projectId,
        target: schedule.suite?.projectId===schedule.projectId?sanitizeRunDiagnostic(schedule.suite.name):schedule.test?.projectId===schedule.projectId?schedule.test.id:null,
        lastRunAt: schedule.lastRunAt
      },
      batches: groupRunsByTick(runs.map(run=>({...run,test:{name:sanitizeRunDiagnostic(run.test.name) as string},error:metadataOnly||Boolean(run.environmentId&&run.environment?.projectId!==schedule.projectId)||run.environmentId!==schedule.environmentId?null:sanitizeRunDiagnostic(run.error) as string|null}))),
      pagination: {
        total,
        page,
        limit,
        pages: Math.ceil(total / limit)
      }
    };
  });

  fastify.post<{ Params: { projectId: string } }>('/projects/:projectId/schedules', async (req, reply) => {
    const result = ScheduleSchema.safeParse(req.body);
    if (!result.success) {
      return reply.status(400).send({ error: result.error.flatten() });
    }

    if (!isBoundedCron(result.data.cron)) {
      return reply.status(400).send({ error: 'Invalid cron expression' });
    }

    const { userId } = getAuthUser(req);
    try {
      await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR']);
      await validateScheduleTarget(
        req.params.projectId,
        result.data.suiteId ?? undefined,
        result.data.testId ?? undefined,
        result.data.environmentId ?? undefined
      );

      const schedule = await prisma.schedule.create({
        data: {
          ...result.data,
          projectId: req.params.projectId,
          suiteId: result.data.suiteId ?? null,
          testId: result.data.testId ?? null,
          environmentId: result.data.environmentId ?? null
        }
      });

      schedulerService.register(schedule);
      return reply.status(201).send(schedule);
    } catch (error) {
      if (error instanceof Error) {
        return reply.status(404).send({ error: error.message });
      }
      return reply.status(500).send({ error: 'Failed to create schedule' });
    }
  });

  fastify.get<{Params:{id:string}}>('/schedules/:id/workspace-activation',async(req,reply)=>{
    if(!isVerifiedHumanSession(req)||isApiTokenRequest(req))return reply.status(403).send({code:'FORBIDDEN'});
    const row=await loadScheduleOr404(req.params.id);if(!row)return reply.status(404).send({code:'NOT_FOUND'});
    const {userId}=getAuthUser(req);
    try{await requireProjectRole(row.projectId,userId,['OWNER','EDITOR']);}catch{return reply.status(403).send({code:'FORBIDDEN'});}
    const workspaceControlled=isControlledGenericSchedule(row),activation=genericScheduleActivationSchema.safeParse(row.workspaceActivation).data;
    const status={workspaceControlled,enabled:row.enabled,cron:row.cron,timezone:row.timezone??'UTC',consumedAt:activation?.state==='CONSUMED'?activation.consumedAt:null,lastRunAt:row.lastRunAt?.toISOString()??null,state:activation?.state??null,...(activation?.state==='ARMED'?{nextRunAt:activation.nextRunAt}:{})};
    if(!workspaceControlled)return {...status,eligible:false,code:'UNSUPPORTED_TASK'};
    try{const {preview}=await makeGenericSchedulePreview(prisma,row,userId,new Date());return {...status,eligible:true,preview};}
    catch(e){return {...status,eligible:false,code:e instanceof WorkspaceError?e.code:'PLAN_STALE'};}
  });
  fastify.post<{Params:{id:string}}>('/schedules/:id/workspace-activation',{bodyLimit:1024},async(req,reply)=>{
    if(!isVerifiedHumanSession(req)||isApiTokenRequest(req))return reply.status(403).send({code:'FORBIDDEN'});
    const payload=z.strictObject({version:z.string().regex(/^[a-f0-9]{64}$/),confirmed:z.literal(true)}).safeParse(req.body);
    if(!payload.success)return reply.status(400).send({code:'INVALID_INPUT'});
    const row=await loadScheduleOr404(req.params.id);if(!row)return reply.status(404).send({code:'NOT_FOUND'});
    const {userId}=getAuthUser(req);
    try{await requireProjectRole(row.projectId,userId,['OWNER','EDITOR']);
      const activated=await activateGenericSchedule(row,userId,payload.data.version),state=genericScheduleActivationSchema.safeParse(activated.workspaceActivation).data;
      schedulerService.register(activated);
      return {id:activated.id,workspaceControlled:true,enabled:activated.enabled,nextRunAt:state?.state==='ARMED'?state.nextRunAt:null,oneShot:true};
    }catch(e){if(e instanceof WorkspaceError)return reply.status(e.statusCode).send({code:e.code});return reply.status(409).send({code:'PLAN_STALE'});}
  });

  fastify.patch<{ Params: { id: string } }>('/schedules/:id', async (req, reply) => {
    const result = UpdateScheduleSchema.safeParse(req.body);
    if (!result.success) {
      return reply.status(400).send({ error: result.error.flatten() });
    }

    const current = await loadScheduleOr404(req.params.id);
    if (!current) return reply.status(404).send({ error: 'Schedule not found' });

    const { userId } = getAuthUser(req);
    try {
      await requireProjectRole(current.projectId, userId, ['OWNER', 'EDITOR']);
    } catch (error) {
      return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Forbidden' });
    }

    if(isRecurringSchedule(current)){
      if(!isVerifiedHumanSession(req)||isApiTokenRequest(req))return reply.status(403).send({code:'FORBIDDEN'});
      if(Object.keys(result.data).length===1&&result.data.enabled===false){try{const row=await pauseRecurring(current.id,userId);schedulerService.unregister(row.id);return row;}catch{return reply.status(403).send({code:'FORBIDDEN'});}}
      return reply.status(409).send({code:'PLAN_STALE'});
    }
    if(isControlledGenericSchedule(current)){
      if(!isVerifiedHumanSession(req)||isApiTokenRequest(req))return reply.status(403).send({code:'FORBIDDEN'});
      try{
        const keys=Object.keys(result.data);
        if(keys.length===1&&result.data.enabled===false){
          const revoked=await revokeGenericSchedule(current,userId);schedulerService.unregister(revoked.id);return revoked;
        }
        if(keys.length>0&&keys.every(key=>key==='cron'||key==='timezone')){
          const updated=await updateGenericScheduleTime(current,userId,result.data.cron??current.cron,result.data.timezone??current.timezone??'UTC');return updated;
        }
        return reply.status(409).send({code:'PLAN_STALE'});
      }catch(e){if(e instanceof WorkspaceError)return reply.status(e.statusCode).send({code:e.code});return reply.status(409).send({code:'PLAN_STALE'});}
    }
    if(current.workspaceTaskRef&&Object.keys(result.data).some(key=>key!=='enabled'||result.data.enabled!==false))return reply.status(409).send({code:'PLAN_STALE'});
    const next = {
      name: result.data.name ?? current.name,
      cron: result.data.cron ?? current.cron,
      suiteId: result.data.suiteId === undefined ? current.suiteId : result.data.suiteId,
      testId: result.data.testId === undefined ? current.testId : result.data.testId,
      environmentId: result.data.environmentId === undefined ? current.environmentId : result.data.environmentId,
      enabled: result.data.enabled ?? current.enabled
    };

    if (!isBoundedCron(next.cron)) {
      return reply.status(400).send({ error: 'Invalid cron expression' });
    }

    if (Boolean(next.suiteId) === Boolean(next.testId)) {
      return reply.status(400).send({ error: 'Either suiteId or testId is required' });
    }

    try {
      await validateScheduleTarget(current.projectId, next.suiteId, next.testId, next.environmentId);

      const schedule = await prisma.schedule.update({
        where: { id: req.params.id },
        data: {
          name: next.name,
          cron: next.cron,
          suiteId: next.suiteId ?? null,
          testId: next.testId ?? null,
          environmentId: next.environmentId ?? null,
          enabled: next.enabled
        }
      });

      schedulerService.register(schedule);
      return schedule;
    } catch (error) {
      if (error instanceof Error) {
        return reply.status(404).send({ error: error.message });
      }
      return reply.status(500).send({ error: 'Failed to update schedule' });
    }
  });

  fastify.delete<{ Params: { id: string } }>('/schedules/:id', async (req, reply) => {
    try {
      const current = await loadScheduleOr404(req.params.id);
      if (!current) return reply.status(404).send({ error: 'Schedule not found' });

      const { userId } = getAuthUser(req);
      await requireProjectRole(current.projectId, userId, ['OWNER', 'EDITOR']);
      if(isControlledGenericSchedule(current)&&(!isVerifiedHumanSession(req)||isApiTokenRequest(req)))return reply.status(403).send({code:'FORBIDDEN'});

      if(await prisma.qualityMonitor.findUnique({where:{scheduleId:current.id},select:{id:true}}))return reply.status(409).send({code:'MONITOR_MANAGED'});
      if(isRecurringSchedule(current)){if(!isVerifiedHumanSession(req)||isApiTokenRequest(req))return reply.status(403).send({code:'FORBIDDEN'});await pauseRecurring(current.id,userId);}
      schedulerService.unregister(req.params.id);
      await prisma.schedule.delete({ where: { id: req.params.id } });
      return reply.status(204).send();
    } catch (error) {
      return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Schedule not found' });
    }
  });
}
