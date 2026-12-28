import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import prisma from '../prisma';
import {createNativeCheckRunRows} from '../services/native-execution';
import { enqueueTestRun } from '../queue/batch-sequencer';
import { DATA_DRIVEN_CASE_REQUIRED_ERROR, hasTestDataCases } from '../utils/test-data';
import { isWebhookSecretConfigured, verifyWebhookSignature } from '../services/webhook-security';
import { isProjectEnvironment } from '../utils/project-access';

const WebhookPayloadSchema = z.object({
  testId: z.string().optional(),
  projectId: z.string().optional(),
  environmentId: z.string().optional()
});

export async function webhookRoutes(fastify: FastifyInstance) {
  fastify.post('/webhooks/trigger', async (req, reply) => {
    const secret = process.env.WEBHOOK_SECRET;
    if (!isWebhookSecretConfigured(secret)) {
      return reply.status(503).send({ error: 'Webhook trigger is not configured' });
    }

    const signatureHeader = req.headers['x-wrighttest-secret'];
    const signature = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader;
    const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});

    if (!signature || !verifyWebhookSignature(secret!, rawBody, signature)) {
      return reply.status(401).send({ error: 'Invalid signature' });
    }

    const result = WebhookPayloadSchema.safeParse(req.body);
    if (!result.success) {
      return reply.status(400).send({ error: result.error.flatten() });
    }

    const { testId, projectId, environmentId } = result.data;
    const jobs: { testRunId: string; testId: string }[] = [];

    if (testId) {
      const test = await prisma.test.findUnique({ where: { id: testId } });
      if (!test || (projectId !== undefined && test.projectId !== projectId)) {
        return reply.status(404).send({ error: 'Test not found' });
      }
      if (!(await isProjectEnvironment(test.projectId, environmentId))) {
        return reply.status(404).send({ error: 'Environment not found' });
      }

      if (hasTestDataCases(test.testData)) {
        const run = await prisma.testRun.create({
          data: {
            testId,
            status: 'FAILED',
            environmentId,
            finishedAt: new Date(),
            durationMs: 0,
            error: DATA_DRIVEN_CASE_REQUIRED_ERROR
          }
        });
        jobs.push({ testRunId: run.id, testId });
        return reply.status(202).send({ queued: jobs.length, jobs });
      }

      const run = await prisma.$transaction(tx=>createNativeCheckRunRows(tx,test,{environmentId,source:'WEBHOOK'}));
      await enqueueTestRun({ id: run.id, testId, environmentId });
      jobs.push({ testRunId: run.id, testId });
    } else if (projectId) {
      if (!(await isProjectEnvironment(projectId, environmentId))) {
        return reply.status(404).send({ error: 'Environment not found' });
      }
      const tests = await prisma.test.findMany({ where: { projectId } });
      if (tests.length === 0) {
        return reply.status(404).send({ error: 'No tests found for project' });
      }

      for (const test of tests) {
        if (hasTestDataCases(test.testData)) {
          const run = await prisma.testRun.create({
            data: {
              testId: test.id,
              status: 'FAILED',
              environmentId,
              finishedAt: new Date(),
              durationMs: 0,
              error: DATA_DRIVEN_CASE_REQUIRED_ERROR
            }
          });
          jobs.push({ testRunId: run.id, testId: test.id });
          continue;
        }

        const run = await prisma.$transaction(tx=>createNativeCheckRunRows(tx,test,{environmentId,source:'WEBHOOK'}));
        await enqueueTestRun({ id: run.id, testId: test.id, environmentId });
        jobs.push({ testRunId: run.id, testId: test.id });
      }
    } else {
      return reply.status(400).send({ error: 'testId or projectId required' });
    }

    return reply.status(202).send({ queued: jobs.length, jobs });
  });
}
