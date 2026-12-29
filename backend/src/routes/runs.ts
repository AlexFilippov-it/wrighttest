import { FastifyInstance } from 'fastify';
import path from 'node:path';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import prisma from '../prisma';
import {createBrowserUploadApproval,BrowserFileError} from '../services/browser-files';
import {isVerifiedHumanSession} from '../utils/human-session';
import {expandSharedBlockReferences} from '../services/shared-blocks';
import {resolveLogicalDatabaseBindings} from '../services/database-bindings';
import type {Step} from '../types/step';
import {createNativeCheckRunRows,nativeDefinitionBinding} from '../services/native-execution';
import { enqueueTestRun, prepareRunVariableSnapshot } from '../queue/batch-sequencer';
import { getAccessibleProjectIds, getAuthUser, getProjectAccessStatusCode, isApiTokenRequest, requireProjectRole } from '../utils/project-access';
import { buildDataCaseSnapshot, getTestDataCases } from '../utils/test-data';
import { isSecretVariableName } from '../utils/variable-context';
import { decryptRunVariablesSnapshot } from '../services/project-variable-crypto';
import { parseByteRange } from '../services/artifact-path';
import {
  ARTIFACT_QUARANTINED, inspectArtifact, openVerifiedArtifact, validationArtifactFilename, type ArtifactScope
} from '../services/artifact-provenance';
import { issueArtifactUrl, verifyArtifactTicket } from '../services/artifact-tickets';
import {
  collectRunSecrets, hasCredentialBrowserStep, maskRunVariables, sanitizeRunDiagnostic, sanitizeRunStepDefinition,
  type RunVariableSnapshot
} from '../utils/run-output-privacy';

const TRACES_DIR = path.resolve(process.env.TRACES_DIR || './traces');
const SCREENSHOTS_DIR = path.resolve(process.env.SCREENSHOTS_DIR || './screenshots');
const QUARANTINE_REASON = 'Archived: artifact provenance could not be verified.';

const RunSchema = z.object({
  environmentId: z.string().optional(),
  dataCaseIndex: z.number().int().nonnegative().optional(),
  confirmSyntheticUpload:z.boolean().optional()
});

export async function runRoutes(fastify: FastifyInstance) {
  fastify.get<{ Querystring: { ticket?: string } }>('/api/artifacts', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store').header('Referrer-Policy', 'no-referrer');
    if (isApiTokenRequest(req) || /^Bearer\s+wt[msc]_/i.test(req.headers.authorization ?? '')) {
      return reply.status(403).send({ error: 'Artifact links are not available to API tokens.' });
    }
    const ticket = verifyArtifactTicket(fastify, req.query.ticket);
    if (!ticket) return reply.status(401).send({ error: 'Artifact link is invalid or expired.' });

    const requestUser = (req.user as { userId?: string } | undefined)?.userId;
    if (requestUser && requestUser !== ticket.userId) {
      return reply.status(403).send({ error: 'Artifact link belongs to another user.' });
    }

    let viewerOnly: boolean;
    try {
      const access = await requireProjectRole(ticket.projectId, ticket.userId, ['OWNER', 'EDITOR', 'VIEWER']);
      viewerOnly = access.member.role === 'VIEWER';
    } catch {
      return reply.status(403).send({ error: 'Project access is no longer available.' });
    }

    let scope: ArtifactScope | undefined;
    if (ticket.kind === 'validationTrace') {
      // Validation can use environment-backed credentials and is an editing
      // operation; do not honor a saved ticket after a downgrade to Viewer.
      if (viewerOnly) return reply.status(403).send({ error: 'Project access is no longer available.' });
      scope = {
        kind: ticket.kind, projectId: ticket.projectId, userId: ticket.userId, validationId: ticket.validationId,
        filename: validationArtifactFilename(ticket.validationId)
      };
    } else {
      const run = await prisma.testRun.findUnique({
        where: { id: ticket.runId },
        select: {
          tracePath: true, screenshots: true, runMode: true, environmentId: true, stepsSnapshot: true,
          variablesSnapshot: true, traceUnavailableReason: true,
          environment: { select: { projectId: true, variables: true } },
          test: { select: { projectId: true, useProjectAuthentication: true, steps: true } }
        }
      });
      if (!run || run.test.projectId !== ticket.projectId) return reply.status(404).send({ error: 'Artifact not found.' });
      if (await artifactUnavailableReason(run, viewerOnly)) return reply.status(404).send({ error: 'Artifact not found.' });
      if (ticket.kind === 'trace' && run.tracePath) {
        scope = { kind: ticket.kind, projectId: ticket.projectId, runId: ticket.runId, filename: run.tracePath };
      } else if (ticket.kind === 'screenshot' && Array.isArray(run.screenshots)) {
        const value = run.screenshots[ticket.index];
        if (typeof value === 'string') {
          scope = { kind: ticket.kind, projectId: ticket.projectId, runId: ticket.runId, index: ticket.index, filename: value };
        }
      }
    }

    if (!scope) return reply.status(404).send({ error: 'Artifact not found.' });
    const root = ticket.kind === 'screenshot' ? SCREENSHOTS_DIR : TRACES_DIR;
    const verified = await openVerifiedArtifact(root, scope, ticket.artifactId);
    if (verified.status !== 'verified') return reply.status(404).send({ error: 'Artifact not found.' });
    const { artifact } = verified;

    const range = parseByteRange(req.headers.range, artifact.size);
    reply.header('Cache-Control', 'private, no-store')
      .header('Accept-Ranges', 'bytes')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cross-Origin-Resource-Policy', 'cross-origin');

    if (range === false) {
      await artifact.handle.close();
      return reply.status(416).header('Content-Range', `bytes */${artifact.size}`).send();
    }
    const start = range?.start ?? 0;
    const end = range?.end ?? artifact.size - 1;
    reply.type(ticket.kind === 'screenshot' ? 'image/png' : 'application/zip')
      .header('Content-Length', String(Math.max(0, end - start + 1)));
    if (range) reply.status(206).header('Content-Range', `bytes ${start}-${end}/${artifact.size}`);
    if (req.method === 'HEAD') {
      await artifact.handle.close();
      return reply.send();
    }
    return reply.send(artifact.handle.createReadStream({ start, end, autoClose: true }));
  });

  function parseVariableSnapshot(value: string | null): RunVariableSnapshot | undefined {
    if (!value) return undefined;
    try {
      const decoded = decryptRunVariablesSnapshot(value);
      if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) return decoded as RunVariableSnapshot;
    } catch { /* fail closed without including encrypted data or parser errors */ }
    return undefined;
  }

  type ArtifactRun = {
    runMode: string;
    environmentId: string | null;
    stepsSnapshot: Prisma.JsonValue | null;
    variablesSnapshot: string | null;
    traceUnavailableReason: string | null;
    environment: { projectId: string; variables: Prisma.JsonValue } | null;
    test: { projectId: string; useProjectAuthentication: boolean; steps: Prisma.JsonValue };
  };

  function wrongEnvironment(run: ArtifactRun) {
    return Boolean(run.environment && run.environment.projectId !== run.test.projectId);
  }

  function runSteps(run: ArtifactRun): unknown[] {
    const snapshot = run.stepsSnapshot as { steps?: unknown[] } | null;
    return Array.isArray(snapshot?.steps) ? snapshot.steps : Array.isArray(run.test.steps) ? run.test.steps : [];
  }

  async function artifactUnavailableReason(
    run: ArtifactRun, viewerOnly: boolean, snapshot = parseVariableSnapshot(run.variablesSnapshot)
  ): Promise<string | undefined> {
    if (wrongEnvironment(run)) return 'The run environment is unavailable in this project.';
    if (run.runMode === 'AUTH_REFRESH') return 'Artifacts are omitted for authentication refresh runs.';
    if ((run.variablesSnapshot && !snapshot) || collectRunSecrets(snapshot ?? {}).length ||
        snapshot?.secretNames?.length || runSteps(run).some(hasCredentialBrowserStep) ||
        /omitted/i.test(run.traceUnavailableReason ?? '')) {
      return 'Artifacts are omitted for runs that may contain secret values.';
    }
    if (viewerOnly && (
      run.environmentId || Object.keys(snapshot?.projectVariables ?? {}).length ||
      Object.keys(snapshot?.environmentVariables ?? {}).length
    )) return 'Viewer access excludes artifacts that may expose environment or project variables.';

    // Legacy runs lack a marker saying whether a saved state was loaded.
    // Suppress identifiable historical artifacts if an enabled profile exists.
    if (run.test.useProjectAuthentication && run.environmentId) {
      const profile = await prisma.projectAuthState.findUnique({
        where: { projectId_environmentId: { projectId: run.test.projectId, environmentId: run.environmentId } },
        select: { enabled: true }
      });
      if (profile?.enabled) return 'Artifacts are omitted for runs that may use saved authentication.';
    }
    return undefined;
  }

  function safeVariableSnapshot(snapshot: RunVariableSnapshot | undefined, metadataOnly: boolean, secrets: readonly string[]) {
    if (!snapshot) return undefined;
    const secretNames = new Set(snapshot.secretNames ?? []);
    const items = [
      ...Object.entries(snapshot.projectVariables ?? {}).map(([name, item]) => ({ name, value: item, source: 'project' })),
      ...Object.entries(snapshot.environmentVariables ?? {}).map(([name, item]) => ({ name, value: item, source: 'environment' })),
      ...Object.entries(snapshot.testDataVariables ?? {}).map(([name, item]) => ({ name, value: item, source: snapshot.sources?.[name] ?? 'testData' })),
      ...Object.entries(snapshot.runInputs ?? {}).map(([name, item]) => ({ name, value: item, source: 'runInput' }))
    ];
    const deduped = new Map<string, typeof items[number]>();
    for (const item of items) deduped.set(item.name, item);
    return [...deduped.values()].map(({ name, value: itemValue, source }) => {
      const secret = secretNames.has(name) || isSecretVariableName(name);
      const hideValue = secret || (metadataOnly && (source === 'project' || source === 'environment' || source === 'runInput'));
      return {
        name: sanitizeRunDiagnostic(name, secrets),
        source,
        type: itemValue === null ? 'null' : Array.isArray(itemValue) || typeof itemValue === 'object' ? 'json' : typeof itemValue,
        secret,
        ...(!hideValue ? { value: sanitizeRunDiagnostic(itemValue, secrets) } : {})
      };
    });
  }

  async function buildTraceMetadata(req: Parameters<typeof issueArtifactUrl>[1], run: {
    id: string;
    projectId: string;
    userId: string;
    tracePath: string | null;
    traceUnavailableReason: string | null;
  }) {
    if (!run.tracePath) {
      return {
        available: false,
        reason:
          run.traceUnavailableReason ??
          'Trace was not created because browser context failed before tracing started.'
      };
    }

    const proof = await inspectArtifact(TRACES_DIR, { projectId: run.projectId, kind: 'trace', runId: run.id, filename: run.tracePath });
    if (proof.status === 'quarantined') {
      return { available: false, reason: QUARANTINE_REASON, unavailableReason: ARTIFACT_QUARANTINED };
    }
    if (proof.status !== 'verified') {
      return { available: false, reason: run.traceUnavailableReason ?? 'Trace file is missing or could not be read.' };
    }
    const downloadUrl = issueArtifactUrl(fastify, req, {
      userId: run.userId, projectId: run.projectId, kind: 'trace', runId: run.id, artifactId: proof.artifactId
    });
    if (!downloadUrl) return { available: true };
    return {
      available: true,
      downloadUrl,
      viewerUrl: `/trace-viewer/?trace=${encodeURIComponent(downloadUrl)}`
    };
  }

  fastify.post<{ Params: { id: string } }>('/tests/:id/run', async (req, reply) => {
    const body = RunSchema.safeParse(req.body ?? {});
    if (!body.success) {
      return reply.status(400).send({ error: body.error.flatten() });
    }

    const test = await prisma.test.findUnique({
      where: { id: req.params.id }
    });

    if (!test) return reply.status(404).send({ error: 'Test not found' });

    const { userId } = getAuthUser(req);
    try {
      await requireProjectRole(test.projectId, userId, ['OWNER', 'EDITOR']);
    } catch (error) {
      return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Forbidden' });
    }

    const testDataCases = getTestDataCases(test.testData);
    let dataCaseSnapshot: ReturnType<typeof buildDataCaseSnapshot> | null = null;

    if (testDataCases.length === 0) {
      if (body.data.dataCaseIndex !== undefined) {
        return reply.status(400).send({ error: 'This test does not have test data cases.' });
      }
    } else {
      if (body.data.dataCaseIndex === undefined) {
        return reply.status(400).send({ error: 'Select a test data case before running this test.' });
      }

      try {
        dataCaseSnapshot = buildDataCaseSnapshot(test.testData, body.data.dataCaseIndex);
      } catch (error) {
        return reply.status(400).send({ error: error instanceof Error ? error.message : 'Invalid test data case.' });
      }
    }

    if (body.data.environmentId) {
      const environment = await prisma.environment.findUnique({
        where: { id: body.data.environmentId }
      });

      if (!environment || environment.projectId !== test.projectId) {
        return reply.status(404).send({ error: 'Environment not found' });
      }
    }

    let run;
    try{run=await prisma.$transaction(async tx=>{
      // Bind the approval to the same Check/expanded shared blocks and bindings
      // that the queue will materialize. Only a verified human UI action may consent.
      await tx.$queryRaw`SELECT id FROM "Test" WHERE id=${test.id} FOR UPDATE`;
      const current=await tx.test.findUniqueOrThrow({where:{id:test.id}});
      await requireProjectRole(current.projectId,userId,['OWNER','EDITOR'],tx);
      const raw=Array.isArray(current.steps)?current.steps as Array<Record<string,unknown>>:[];
      const refs=raw.filter(step=>step.action==='sharedBlockRef').map(step=>step.sharedBlockId).filter((id):id is string=>typeof id==='string');
      const blocks=refs.length?await tx.sharedBlock.findMany({where:{id:{in:refs},projectId:current.projectId}}):[];
      const expanded=expandSharedBlockReferences(raw,blocks);
      const environmentId=body.data.environmentId;
      const resolved=await resolveLogicalDatabaseBindings(tx,current.projectId,environmentId,expanded.steps);
      const qualitySteps=resolved.steps as Step[];
      let fileUploadApproval;
      if(qualitySteps.some(step=>step.action==='uploadFile')){
        if(!body.data.confirmSyntheticUpload||!isVerifiedHumanSession(req)||isApiTokenRequest(req)||!environmentId)throw new BrowserFileError('FILE_UPLOAD_CONFIRMATION_REQUIRED',409);
        await requireProjectRole(current.projectId,userId,['OWNER','EDITOR'],tx);
        fileUploadApproval=await createBrowserUploadApproval({projectId:current.projectId,environmentId,steps:qualitySteps},tx);
      }
      return createNativeCheckRunRows(tx,current,{environmentId,dataCaseIndex:body.data.dataCaseIndex,source:isApiTokenRequest(req)?'API':'UI',...(fileUploadApproval?{fileUploadApproval:fileUploadApproval as Prisma.InputJsonValue}:{})});
    },{isolationLevel:'Serializable'});}catch(e){if(e instanceof BrowserFileError)return reply.code(e.statusCode).send({error:e.code});throw e;}

    const job = await enqueueTestRun(run);

    return reply.status(202).send({
      testRunId: run.id,
      jobId: job.id,
      status: 'PENDING'
    });
  });

  fastify.post<{ Params: { id: string } }>('/tests/:id/runs/all-cases', async (req, reply) => {
    const body = RunSchema.pick({ environmentId: true }).safeParse(req.body ?? {});
    if (!body.success) {
      return reply.status(400).send({ error: body.error.flatten() });
    }

    const test = await prisma.test.findUnique({
      where: { id: req.params.id }
    });

    if (!test) return reply.status(404).send({ error: 'Test not found' });

    const { userId } = getAuthUser(req);
    try {
      await requireProjectRole(test.projectId, userId, ['OWNER', 'EDITOR']);
    } catch (error) {
      return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Forbidden' });
    }

    if (body.data.environmentId) {
      const environment = await prisma.environment.findUnique({
        where: { id: body.data.environmentId }
      });

      if (!environment || environment.projectId !== test.projectId) {
        return reply.status(404).send({ error: 'Environment not found' });
      }
    }

    const testDataCases = getTestDataCases(test.testData);
    if (testDataCases.length === 0) {
      return reply.status(400).send({ error: 'This test does not have test data cases.' });
    }

    const enabledCases = testDataCases
      .map((testCase, dataCaseIndex) => ({ testCase, dataCaseIndex }))
      .filter(({ testCase }) => testCase.enabled);

    if (enabledCases.length === 0) {
      return reply.status(400).send({ error: 'This test does not have enabled test data cases.' });
    }

    const { batch, runs } = await prisma.$transaction(async (tx) => {
      const batch = await tx.testRunBatch.create({
        data: {
          testId: test.id,
          environmentId: body.data.environmentId,
          totalCases: enabledCases.length
        }
      });

      const runs = [];
      for (const [batchOrder, { dataCaseIndex }] of enabledCases.entries()) {
        const dataCaseSnapshot = buildDataCaseSnapshot(test.testData, dataCaseIndex);
        const run = await tx.testRun.create({
          data: {
            testId: test.id,
            status: 'PENDING',
            environmentId: body.data.environmentId,
            batchId: batch.id,
            batchOrder,
            ...dataCaseSnapshot,
            dataCaseVariables: dataCaseSnapshot.dataCaseVariables as Prisma.InputJsonValue
          }
        });

        runs.push({
          id: run.id,
          testId: run.testId,
          environmentId: run.environmentId,
          batchOrder: run.batchOrder,
          dataCaseName: dataCaseSnapshot.dataCaseName,
          dataCaseIndex: dataCaseSnapshot.dataCaseIndex
        });
      }

      return { batch, runs };
    });

    try {
      await Promise.all(runs.map((run) => prepareRunVariableSnapshot(run.id)));
    } catch (error) {
      const safeMessage = error instanceof Error ? error.message : 'Could not prepare run variables.';
      await prisma.testRun.updateMany({
        where: { batchId: batch.id, status: 'PENDING' },
        data: { status: 'FAILED', error: `Variable snapshot preparation failed: ${safeMessage}`.slice(0, 4000), durationMs: 0, finishedAt: new Date() }
      });
      await prisma.testRunBatch.update({
        where: { id: batch.id },
        data: { status: 'FAILED', completedCases: runs.length, failedCases: runs.length, finishedAt: new Date() }
      });
      return reply.status(503).send({ error: safeMessage });
    }

    const firstRun = runs[0];
    const firstJob = firstRun ? await enqueueTestRun(firstRun) : null;
    const queuedRuns = runs.map((run) => ({
      id: run.id,
      testRunId: run.id,
      jobId: run.batchOrder === 0 ? firstJob?.id : undefined,
      dataCaseName: run.dataCaseName,
      dataCaseIndex: run.dataCaseIndex,
      batchOrder: run.batchOrder
    }));

    return reply.status(202).send({
      batchId: batch.id,
      testId: test.id,
      totalCases: queuedRuns.length,
      queued: queuedRuns.length,
      runs: queuedRuns
    });
  });

  fastify.get<{ Params: { id: string } }>('/runs/:id', async (req, reply) => {
    const run = await prisma.testRun.findUnique({
      where: { id: req.params.id },
      include: {
        test: {
          include: {
            project: true
          }
        },
        environment: true,
        schedule: true
      }
    });

    if (!run) return reply.status(404).send({ error: 'Run not found' });
    const { userId } = getAuthUser(req);
    let viewerOnly: boolean;
    try {
      const access = await requireProjectRole(run.test.project.id, userId, ['OWNER', 'EDITOR', 'VIEWER']);
      viewerOnly = access.member.role === 'VIEWER';
    } catch (error) {
      return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Forbidden' });
    }
    reply.header('Cache-Control', 'private, no-store');
    const metadataOnly = viewerOnly || isApiTokenRequest(req);
    const quarantined = wrongEnvironment(run);
    const snapshot = quarantined ? undefined : parseVariableSnapshot(run.variablesSnapshot);
    const snapshotUnreadable = Boolean(run.variablesSnapshot && !snapshot);
    const secrets = collectRunSecrets(snapshot ?? {}, metadataOnly);
    if (run.environment && !quarantined) {
      secrets.push(...collectRunSecrets({ environmentVariables: run.environment.variables as Record<string, unknown> }, metadataOnly));
      secrets.sort((a, b) => b.length - a.length);
    }
    const {
      variablesSnapshot: _variablesSnapshot, runInputsSnapshot: _runInputsSnapshot,
      tracePath: _tracePath, environment: _environment, stepsSnapshot: _stepsSnapshot,
      test: _test, screenshots: _screenshots, stepResults: _stepResults,
      dataCaseVariables: _dataCaseVariables, traceUnavailableReason: _traceUnavailableReason,
      schedule: _schedule,fileUploadApproval:_fileUploadApproval,definitionBinding:_definitionBinding,dataCaseName:_dataCaseName, ...publicRun
    } = run;
    const screenshotNames = quarantined || !Array.isArray(run.screenshots) ? [] : run.screenshots;
    const blockedArtifacts = run.tracePath || screenshotNames.length
      ? await artifactUnavailableReason(run, viewerOnly, snapshot) : undefined;
    const screenshotUrls: Array<string | undefined> = [];
    let screenshotCount = 0;
    let quarantinedScreenshotCount = 0;
    const projectId = run.test.project.id;
    if (!blockedArtifacts && !quarantined) {
      // Limit simultaneous file opens for long Checks, retaining original slots
      // when a legacy/invalid entry is interleaved with verified screenshots.
      for (let offset = 0; offset < screenshotNames.length; offset += 8) {
        await Promise.all(screenshotNames.slice(offset, offset + 8).map(async (filename, position) => {
          const index = offset + position;
          if (typeof filename !== 'string') {
            quarantinedScreenshotCount++;
            return;
          }
          const proof = await inspectArtifact(SCREENSHOTS_DIR, { projectId, kind: 'screenshot', runId: run.id, index, filename });
          if (proof.status === 'quarantined') quarantinedScreenshotCount++;
          if (proof.status !== 'verified') return;
          screenshotCount++;
          screenshotUrls[index] = issueArtifactUrl(fastify, req, {
            userId, projectId, kind: 'screenshot', runId: run.id, index, artifactId: proof.artifactId
          });
        }));
      }
    }
    const stepResults = quarantined || snapshotUnreadable ? [] : Array.isArray(run.stepResults) ? run.stepResults.map((stepResult) => {
      if (!stepResult || typeof stepResult !== 'object' || Array.isArray(stepResult)) return stepResult;
      const result = {...stepResult as Record<string, unknown>};
      // V2 live healing evidence is internal, served only via human-scoped
      // diagnostics with candidate/owner checks; never ordinary Run/API/MCP.
      delete result.smartHealingBaseline;
      if(result.locatorRepairObservation&&typeof result.locatorRepairObservation==='object'&&(result.locatorRepairObservation as {version?:number}).version===2)delete result.locatorRepairObservation;
      const screenshotIndex = screenshotNames.findIndex((name) => name === result.screenshot);
      return {
        ...sanitizeRunDiagnostic(result, secrets) as Record<string, unknown>,
        screenshot: screenshotIndex >= 0 ? screenshotUrls[screenshotIndex] ?? null : null
      };
    }) : [];
    const storedStepSnapshot = run.stepsSnapshot as { steps?: unknown[]; groups?: unknown[] } | null;
    const stepsSnapshot = Array.isArray(storedStepSnapshot?.steps) ? {
      steps: storedStepSnapshot.steps.map((item) => sanitizeRunStepDefinition(item, secrets)),
      groups: sanitizeRunDiagnostic(storedStepSnapshot.groups ?? [], secrets)
    } : undefined;
    const trace = blockedArtifacts || quarantined
      ? { available: false, reason: blockedArtifacts ?? 'The run environment is unavailable in this project.' }
      : await buildTraceMetadata(req, {
          ...run,
          traceUnavailableReason: sanitizeRunDiagnostic(run.traceUnavailableReason, secrets) as string | null,
          projectId, userId
        });
    const { unavailableReason: traceUnavailableReason, ...traceMetadata } = trace;
    const quarantinedArtifactCount = quarantinedScreenshotCount + (traceUnavailableReason === ARTIFACT_QUARANTINED ? 1 : 0);
    const artifactStatus = quarantinedArtifactCount > 0 ? 'quarantined'
      : blockedArtifacts || quarantined ? 'restricted' : screenshotCount || trace.available ? 'available' : 'none';
    const protectedNames = [...(snapshot?.secretNames ?? [])];
    if (metadataOnly) {
      for (const [name, source] of Object.entries(snapshot?.sources ?? {})) {
        if (source === 'project' || source === 'environment') protectedNames.push(name);
      }
    }
    return {
      ...publicRun,
      dataCaseName:quarantined||snapshotUnreadable?null:sanitizeRunDiagnostic(run.dataCaseName,secrets),
      error: quarantined || snapshotUnreadable
        ? 'Execution details are unavailable.'
        : sanitizeRunDiagnostic(run.error, secrets),
      test: {
        id: run.test.id,
        name: sanitizeRunDiagnostic(run.test.name, secrets),
        device: run.test.device,
        projectId: run.test.projectId,
        project: { id: run.test.project.id, name: run.test.project.name },
        steps: Array.isArray(run.test.steps) ? run.test.steps.map((item) => sanitizeRunStepDefinition(item, secrets)) : []
      },
      stepsSnapshot,
      schedule: run.schedule?.projectId === run.test.projectId ? { id: run.schedule.id, name: run.schedule.name } : null,
      screenshots: screenshotUrls.filter(Boolean),
      screenshotCount,
      artifactStatus,
      quarantinedArtifactCount,
      traceUnavailableReason,
      screenshotUnavailableReason: quarantinedScreenshotCount > 0 ? ARTIFACT_QUARANTINED : undefined,
      stepResults,
      dataCaseVariables: quarantined || snapshotUnreadable ? null : maskRunVariables(run.dataCaseVariables, protectedNames, secrets),
      variableSnapshot: safeVariableSnapshot(snapshot, metadataOnly, secrets),
      environmentId: quarantined ? null : run.environmentId,
      environment: run.environment && !quarantined ? {
        id: run.environment.id,
        name: run.environment.name,
        projectId: run.environment.projectId,
        variables: metadataOnly
          ? Object.fromEntries(Object.keys(run.environment.variables as object ?? {}).map((name) => [name, '••••••']))
          : maskRunVariables(run.environment.variables, [], secrets)
      } : null,
      trace: traceMetadata
    };
  });

  fastify.get<{ Params: { id: string } }>('/run-batches/:id', async (req, reply) => {
    const batch = await prisma.testRunBatch.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        status: true,
        totalCases: true,
        completedCases: true,
        passedCases: true,
        failedCases: true,
        startedAt: true,
        finishedAt: true,
        environmentId: true,
        test: {
          select: {
            id: true,
            name: true,
            projectId: true
          }
        },
        runs: {
          select: {
            id: true,
            testId:true,
            environmentId:true,
            environment:{select:{projectId:true}},
            status: true,
            dataCaseName: true,
            dataCaseIndex: true,
            batchOrder: true,
            durationMs: true,
            error: true,
            startedAt: true,
            finishedAt: true,
            currentStep: true,
            totalSteps: true
          },
          orderBy: { batchOrder: 'asc' }
        }
      }
    });

    if (!batch) {
      return reply.status(404).send({ error: 'Run batch not found' });
    }

    const { userId } = getAuthUser(req);
    let metadataOnly:boolean;
    try {
      const access=await requireProjectRole(batch.test.projectId, userId, ['OWNER', 'EDITOR', 'VIEWER']);
      metadataOnly=access.member.role==='VIEWER'||isApiTokenRequest(req);
    } catch (error) {
      return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Forbidden' });
    }

    const environment = batch.environmentId
      ? await prisma.environment.findFirst({
          where: { id: batch.environmentId,projectId:batch.test.projectId },
          select: { id: true, name: true }
        })
      : null;

    const invalidBatch=Boolean(batch.environmentId&&!environment);
    reply.header('Cache-Control','private, no-store');
    return {
      id: batch.id,
      status: batch.status,
      totalCases: batch.totalCases,
      completedCases: batch.completedCases,
      passedCases: batch.passedCases,
      failedCases: batch.failedCases,
      startedAt: batch.startedAt,
      finishedAt: batch.finishedAt,
      test: {...batch.test,name:sanitizeRunDiagnostic(batch.test.name)},
      environment:environment?{...environment,name:sanitizeRunDiagnostic(environment.name)}:null,
      runs: batch.runs.filter(run=>run.testId===batch.test.id).map(({testId:_testId,environment:runEnvironment,...run})=>{
        const quarantined=invalidBatch||Boolean(run.environmentId&&runEnvironment?.projectId!==batch.test.projectId)||run.environmentId!==batch.environmentId;
        return {...run,environmentId:quarantined?null:run.environmentId,dataCaseName:quarantined?null:sanitizeRunDiagnostic(run.dataCaseName),error:quarantined||metadataOnly?null:sanitizeRunDiagnostic(run.error)};
      })
    };
  });

  fastify.get<{ Params: { id: string } }>('/tests/:id/runs', async (req, reply) => {
    const test = await prisma.test.findUnique({
      where: { id: req.params.id }
    });

    if (!test) return reply.status(404).send({ error: 'Test not found' });

    const { userId } = getAuthUser(req);
    let metadataOnly:boolean;
    try {
      const access=await requireProjectRole(test.projectId, userId, ['OWNER', 'EDITOR', 'VIEWER']);
      metadataOnly=access.member.role==='VIEWER'||isApiTokenRequest(req);
    } catch (error) {
      return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Forbidden' });
    }

    const rows=await prisma.testRun.findMany({
      where: { testId: req.params.id },
      select: {
        id: true, testId: true, status: true, startedAt: true, finishedAt: true,
        durationMs: true, error: true, currentStep: true, totalSteps: true,
        environmentId: true, environment:{select:{projectId:true}}, dataCaseName: true, dataCaseIndex: true
      },
      orderBy: { startedAt: 'desc' },
      take: 20
    });
    reply.header('Cache-Control','private, no-store');
    return rows.map(({environment,...run})=>{const quarantined=Boolean(run.environmentId&&environment?.projectId!==test.projectId);return {...run,environmentId:quarantined?null:run.environmentId,dataCaseName:quarantined?null:sanitizeRunDiagnostic(run.dataCaseName),error:quarantined||metadataOnly?null:sanitizeRunDiagnostic(run.error)};});
  });
}
