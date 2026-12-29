import '../setup-playwright-env';
import { Worker, Job } from 'bullmq';
import type { Prisma } from '@prisma/client';
import { devices, type Page } from 'playwright';
import { expect } from '@playwright/test';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { assertWorkspaceRunGuard } from '../services/ai-workspace';
import {nativeDefinitionBinding} from '../services/native-execution';
import { assertExecutionGuard } from '../services/execution';
import {createIsolationGuardPoll,IsolatedBrowserLaunchError,mayReleaseIsolationLease,verifiedLaunchCleanup} from '../services/isolated-browser-lifecycle';
import {pinPrivateTarget} from '../services/private-execution';
import {shopOrderId,approvedShopDb} from '../services/ai-workspace-shop';
import {assertGenericResolvedStep,genericRequestBudget,type GenericRunGuard} from '../services/ai-workspace-generic';
import fs from 'node:fs/promises';
import prisma from '../prisma';
import redis from '../redis';
import { testQueuePrefix, type TestJobData } from './queue';
import { getTestWorkerConcurrency, markBatchRunning, updateBatchAfterRun } from './batch-sequencer';
import type { Step } from '../types/step';
import { collectLocatorRepairObservation, type LocatorRepairObservation } from '../services/ai-workspace-locator-observation';
import {collectSmartHealingBaseline,collectSmartHealingObservation,healingAnchors,healingPrefixSafe,healingClickSafe,type SmartHealingBaseline,type SmartHealingObservation} from '../services/smart-healing';
import {discoveryReadOnlyRequest} from '../services/smart-discovery-policy';
import { getSecurityCollectionScope, isCurrentScope } from '../services/security-observations';
import { exactOrigin } from '../services/security-scope';
import { browserObservationOrigins, createBrowserObservationCollector, persistBrowserObservations, expireBrowserObservations } from '../services/browser-api-observations';
import { resolveBrowserUrl } from '../utils/runtime-url';
import { resolveLocator } from '../utils/locator';
import {parseSmartLocator, isSmartLocator, smartLocatorTargetSafe } from '../utils/smart-locator';
import { isSecretVariableName, VariableContext, VariableEngineError } from '../utils/variable-context';
import { completeSuiteChild, expireSuiteHandoffs, recoverSuiteRuns } from '../services/suite-runner';
import {captureFailureIntelligence,recordFailureIntelligence} from '../services/failure-intelligence';
import { notifyRunResult } from '../services/notifier';
import {
  hasArtifactSensitiveStep, hasCredentialBrowserStep, sanitizeRunDiagnostic, type RunVariableSnapshot
} from '../utils/run-output-privacy';
import { sealOrdinaryArtifact } from '../services/artifact-provenance';
import { RunResultSecretRedactor } from '../utils/run-result-secret-redaction';
import { getBrowserName, launchChromium,chromium } from '../utils/browser';
import {launchIsolatedBrowser} from '../services/isolated-browser-runtime';
import {scopeBrowserAuthentication,blockedOptionalBrowserAsset,skipSemanticHeavyAsset,blockedKnownOptionalTelemetry} from '../services/isolated-browser-guard-policy';
import { hasAssertionSteps, validateStepRequirements } from '../utils/step-validation';
import {
  completeAuthRefresh,
  failAuthRefresh,
  resolveAuthStateForExecution
} from '../services/auth-state';
import { executeDatabaseStep, openDatabaseConnection, type SqlExecutionSummary, type SqlSession } from '../services/database-connections';
import { executeHttpRequest, resolveExecutionHttpAddress, type HttpExecutionSummary } from '../services/http-request';
import { createPassiveSecurityCollector } from '../services/passive-security-collector';
import { readPassiveBrowserDetails } from '../utils/passive-browser-details';
import { captureBrowserValue } from '../services/value-capture';
import { generateTestDataValue, isSecretGeneratorStep } from '../services/test-data-generators';
import {auditAccessibility,type AccessibilityAuditReport} from '../services/accessibility-audit';
import {executeVisualStep,finalizeVisualEvidence} from '../services/visual-runner';
import {cleanupExpiredVisualCaptures} from '../services/visual-store';
import {VisualStepError,type VisualRunSummary,type VisualPendingEvidence} from '../services/visual-types';
import {browserFileNetworkLaunchArgs,assertBrowserFileRunPolicy,createBrowserFileDirectory,attachBrowserFileRequestGuard,runBrowserUpload,runBrowserDownload,removeBrowserFileDirectory,expireBrowserFileFixtures,type FileStepResult} from '../services/browser-files';
import { decryptRunVariablesSnapshot } from '../services/project-variable-crypto';
import {
  buildActionCandidates,
  dedupe,
  formatSelectorAttempts,
  scopedVariants,
  summarizePlaywrightError,
  type SelectorAttempt,
  type TargetAction,
  waitForUniqueSelector
} from '../utils/selector-helpers';

const SCREENSHOTS_DIR = path.resolve(process.env.SCREENSHOTS_DIR || './screenshots');
const TRACES_DIR = path.resolve(process.env.TRACES_DIR || './traces');

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getStepTarget(step: Step) {
  if (step.action === 'generateData') return step.saveAs ? `{{${step.saveAs}}}` : '';
  if (step.action === 'goto') return step.value ?? '';
  if (step.action === 'press' || step.action === 'keyboardPress' || step.action === 'selectOption') return step.value ?? '';
  if ('selector' in step && step.selector) return step.selector;
  if ('expected' in step && step.expected) return step.expected;
  return '';
}

async function runKeyboardPress(page: Page, index: number, step: Step) {
  if (!step.value?.trim()) {
    throw new Error(`keyboardPress failed: key is required for step ${index + 1}.`);
  }

  await page.keyboard.press(step.value);
}

async function runSingleTargetAction(
  page: Page,
  index: number,
  action: TargetAction,
  step: Step, actionTimeout?:number
) {
  if (!step.selector) {
    throw new Error(`${action} failed: selector is required for step ${index + 1}.`);
  }

  const preferred = await waitForUniqueSelector(page, step.selector);
  if (preferred.count === 1) {
    try {
      const locator = resolveLocator(page, step.selector);
      switch (action) {
        case 'click':
          await locator.click({ timeout: actionTimeout??10000 });
          break;
        case 'fill':
          await locator.fill(step.value!,...(actionTimeout?[{timeout:actionTimeout}]:[]));
          break;
        case 'press':
          await locator.press(step.value!,...(actionTimeout?[{timeout:actionTimeout}]:[]));
          break;
        case 'selectOption':
          await locator.selectOption(step.value!);
          break;
        case 'waitForSelector':
          await locator.waitFor({ timeout: 10000 });
          break;
      }
      return;
    } catch (error) {
      throw new Error(
        `${action} failed for step ${index + 1}. Unique selector found: ${step.selector}. ${summarizePlaywrightError(error)}`
      );
    }
  }

  const allCandidates = buildActionCandidates(step, action);
  const attempts: SelectorAttempt[] = [];
  let lastUniqueActionError: { candidate: string; error: unknown } | null = null;

  for (const candidate of allCandidates) {
    if (candidate === step.selector) {
      attempts.push({
        candidate,
        count: preferred.count,
        error: preferred.error
      });
      continue;
    }

    let count = 0;
    try {
      count = await resolveLocator(page, candidate).count();
    } catch (error) {
      attempts.push({
        candidate,
        count: 0,
        error: summarizePlaywrightError(error)
      });
      continue;
    }

    attempts.push({ candidate, count });

    if (count !== 1) {
      continue;
    }

    try {
      const locator = resolveLocator(page, candidate);
      switch (action) {
        case 'click':
          await locator.click({ timeout: actionTimeout??10000 });
          break;
        case 'fill':
          await locator.fill(step.value!,...(actionTimeout?[{timeout:actionTimeout}]:[]));
          break;
        case 'press':
          await locator.press(step.value!,...(actionTimeout?[{timeout:actionTimeout}]:[]));
          break;
        case 'selectOption':
          await locator.selectOption(step.value!);
          break;
        case 'waitForSelector':
          await locator.waitFor({ timeout: 10000 });
          break;
      }
      return;
    } catch (error) {
      lastUniqueActionError = { candidate, error };
    }
  }

  const tried = formatSelectorAttempts(attempts);
  const ambiguousAttempt = attempts.find((attempt) => attempt.count > 1);

  if (lastUniqueActionError) {
    throw new Error(
      `${action} failed for step ${index + 1}. Unique selector found: ${lastUniqueActionError.candidate}. ${summarizePlaywrightError(lastUniqueActionError.error)}`
    );
  }

  if (ambiguousAttempt) {
    throw new Error(
      `${action} failed: selector ambiguous for step ${index + 1}. "${ambiguousAttempt.candidate}" matched ${ambiguousAttempt.count} elements. Tried: ${tried}`
    );
  }

  throw new Error(
    `${action} failed: selector not found for step ${index + 1}. Tried: ${tried}`
  );
}

type RunStepResult = {
  index: number;
  action: Step['action'];
  target: string;
  status: 'passed' | 'failed';
  durationMs: number;
  startedAt?:number;
  finishedAt?:number;
  screenshot?: string | null;
  error?: string | null;
  locatorRepairObservation?: LocatorRepairObservation|SmartHealingObservation;
  smartHealingBaseline?: SmartHealingBaseline;
  optionalTelemetryBlocked?:number;
  database?: SqlExecutionSummary;
  visual?: VisualRunSummary;
  accessibility?: AccessibilityAuditReport;
  file?: FileStepResult;
  http?: HttpExecutionSummary;
  generated?: { variableName: string; generator: string; secret: boolean; value?: string | number | boolean };
  captured?: { variableName: string; source: NonNullable<Step['captureSource']> | 'sql'; type: string; secret: boolean; createdByStep: number; value?: string | number | boolean | null | Record<string, unknown> | unknown[] };
  variableError?: {
    code: string;
    variableName?: string;
    stepIndex?: number;
    expectedType?: string;
  };
};

let started = false;
let testWorker: Worker<TestJobData> | null = null;
let suiteRunCleanupTimer: NodeJS.Timeout | null = null;

async function ensureDirectories() {
  await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  await fs.mkdir(TRACES_DIR, { recursive: true });
}

async function runTest(job: Job<TestJobData>) {
  const { testRunId, testId } = job.data;
  const runSnapshot = await prisma.testRun.findUnique({ where: { id: testRunId }, include: { suiteRun: { select: { status: true, executionInvocationId:true } } } });
  if (!runSnapshot) throw new Error(`TestRun ${testRunId} not found`);
  if (runSnapshot.status === 'PASSED' || runSnapshot.status === 'FAILED') return;
  const workspaceOwnedRun=Boolean(runSnapshot.workspaceTaskRef);
  const executionOwnedRun=Boolean(runSnapshot.executionInvocationId||runSnapshot.suiteRun?.executionInvocationId);
  if(executionOwnedRun&&runSnapshot.status!=='PENDING'){
    if(runSnapshot.status==='RUNNING')await completeSuiteChild(testRunId,'FAILED',[],{status:'FAILED',failureKind:'UNCERTAIN',error:'Worker lost the execution result; no automatic replay.',finishedAt:new Date()});
    return;
  }
  // Ordinary worker retry semantics are unchanged. A Workspace job may have
  // already contacted its approved target: never replay an uncertain run.
  if(workspaceOwnedRun&&runSnapshot.status!=='PENDING')return;
  if(runSnapshot.fileUploadApproval&&runSnapshot.status!=='PENDING'){
    if(runSnapshot.status==='RUNNING')await completeSuiteChild(testRunId,'FAILED',[],{status:'FAILED',failureKind:'UNCERTAIN',error:'Worker lost the upload result; it was not replayed.',finishedAt:new Date()});
    return;
  }
  if (runSnapshot.suiteRun?.status === 'CANCELLED') {
    await prisma.testRun.updateMany({
      where: { id: testRunId, status: 'PENDING' },
      data: { status: 'FAILED', error: 'Not started because the Suite Run was cancelled.', finishedAt: new Date(), durationMs: 0 }
    });
    return;
  }

  const claimed = await prisma.testRun.updateMany({ where: { id: testRunId, status: 'PENDING' }, data: { status: 'RUNNING' } });
  if (claimed.count === 0) {
    if(workspaceOwnedRun||executionOwnedRun||runSnapshot.fileUploadApproval)return;
    const latest = await prisma.testRun.findUnique({ where: { id: testRunId }, select: { status: true } });
    if (latest?.status !== 'RUNNING') return;
  }
  await markBatchRunning(testRunId);

  const test = await prisma.test.findUnique({ where: { id: runSnapshot.testId } });
  if (!test) throw new Error('The saved run has no Check.');

  let variableContext = new VariableContext();
  let resultSecrets = new RunResultSecretRedactor();
  const isAuthRefresh = runSnapshot.runMode === 'AUTH_REFRESH';

  const snapshot = runSnapshot.stepsSnapshot as { steps?: Step[] } | null;
  const steps = snapshot?.steps ?? test.steps as unknown as Step[];
  const deviceConfig = test.device && test.device in devices ? devices[test.device as keyof typeof devices] : {};

  if (test.device && !(test.device in devices)) {
    console.warn(`[Worker] Unknown device "${test.device}", using desktop`);
  }

  const hasQualitySteps=steps.some(s=>['compareScreenshot','accessibilityAudit','uploadFile','downloadAssert'].includes(s.action));
  const hasFileSteps=steps.some(s=>['uploadFile','downloadAssert'].includes(s.action));
  const visualPending:VisualPendingEvidence[]=[];
  const hasVisualSteps=steps.some(s=>s.action==='compareScreenshot');
  let visualRendererFingerprint:string|undefined;
  let downloadsPath:string|undefined;
  let qualityScopeRevision:number|undefined;
  let qualityRequestBudget=0,qualityRequests=0,qualityTimeout=0,qualityBlocked=false;
  let fileAbort:AbortController|undefined,fileCancelPoll:ReturnType<typeof setInterval>|undefined;
  let filePolicy:Awaited<ReturnType<typeof assertBrowserFileRunPolicy>>=null;
  let fileGuard:Awaited<ReturnType<typeof attachBrowserFileRequestGuard>>|undefined;
  const screenshots: string[] = [];
  const stepResults: RunStepResult[] = [];
  const startedAt = Date.now();
  let currentStep = 0;
  let browser: Awaited<ReturnType<typeof launchChromium>> | null = null;
  let genericDeadline:ReturnType<typeof setTimeout>|null=null;
  let isolatedRuntime:Awaited<ReturnType<typeof launchIsolatedBrowser>>|null=null;
  let isolationLease:{key:string,token:string}|null=null;
  let isolationAbort:AbortController|null=null;
  let isolationPoll:ReturnType<typeof setInterval>|null=null;
  let isolationGuardPoll:ReturnType<typeof createIsolationGuardPoll>|undefined;
  let isolationLaunchAttempted=false,isolationLaunchCleanupVerified=false;
  let blockedGenericTraffic=false,optionalTelemetryBlocked=0;
  let healingTrafficSafe=true; // audit actual prefix traffic, without changing ordinary Run permissions
  let healingPrefixClicksSafe=true;
  const stopIsolated=()=>{
    blockedGenericTraffic=true;
    isolationAbort?.abort();
    void context?.close().catch(()=>{});
  };
  let context: Awaited<ReturnType<Awaited<ReturnType<typeof launchChromium>>['newContext']>> | null = null;
  let traceStarted = false;
  const artifactAttempt = randomUUID();
  let traceFilename: string | null = null;
  let traceUnavailableReason: string | null = null;
  let runError: Error | null = null;
  let failureKind:'ASSERTION'|'INFRASTRUCTURE'|'UNCERTAIN' = 'INFRASTRUCTURE';
  // An initiated write is never blindly replayed, even if a later read fails.
  let writeMayHaveOccurred=false;
  let omitArtifactsForSecrets = executionOwnedRun || isAuthRefresh || hasFileSteps || steps.some((step) =>
    hasArtifactSensitiveStep(step) ||
    (step.action === 'generateData' && (isSecretGeneratorStep(step) || isSecretVariableName(step.saveAs ?? ''))) ||
    (Boolean(step.saveResultAs) && isSecretVariableName(step.saveResultAs ?? ''))
  );
  if (omitArtifactsForSecrets) traceUnavailableReason = 'Trace and screenshots are omitted for runs that may contain secret values.';
  let usesSavedAuthentication = false;
  let passiveCollector: Awaited<ReturnType<typeof createPassiveSecurityCollector>> = undefined;
  let passiveResponseListener: ((response: import('playwright').Response) => void) | undefined;
  let browserObservations: ReturnType<typeof createBrowserObservationCollector> | undefined;
  const databaseSessions = new Map<string, { session: SqlSession; name: string; accessMode: 'READ_ONLY' | 'READ_WRITE' }>();

  console.log('[Worker] Starting test run '+testRunId);

  await prisma.testRun.update({
    where: { id: testRunId },
    data: {
      status: 'RUNNING',
      totalSteps: steps.length,
      currentStep: 0
    }
  });

  try {
    if(runSnapshot.definitionBinding&&await nativeDefinitionBinding(prisma,test.id,test.projectId,runSnapshot.environmentId)!==runSnapshot.definitionBinding)throw new Error('Approved execution definition changed.');
    const workspaceGuard=executionOwnedRun?await assertExecutionGuard(runSnapshot,steps):workspaceOwnedRun?await assertWorkspaceRunGuard(runSnapshot,steps):false;
    const generic=typeof workspaceGuard==='object'&&'kind'in workspaceGuard&&workspaceGuard.kind==='GENERIC'?workspaceGuard:null;
    const shop=typeof workspaceGuard==='object'&&!('kind'in workspaceGuard)?workspaceGuard:null;
    const freshGeneric=async():Promise<GenericRunGuard>=>{
      const latest=executionOwnedRun?await assertExecutionGuard(runSnapshot,steps):await assertWorkspaceRunGuard(runSnapshot,steps);
      if(!latest||typeof latest!=='object'||!('kind'in latest)||latest.kind!=='GENERIC')throw new Error('Workspace authorization changed.');
      return latest;
    };
    if (testId !== runSnapshot.testId) throw new Error('The queued Check does not match the saved run.');
    if (isAuthRefresh && !runSnapshot.authStateId) throw new Error('Authentication refresh is missing its authentication profile.');
    const environment = runSnapshot.environmentId
      ? await prisma.environment.findFirst({
        where: { id: runSnapshot.environmentId, projectId: test.projectId },
        select: { variables: true }
      }) : undefined;
    if (runSnapshot.environmentId && !environment) throw new Error('Environment not found in this project.');
    const variableSnapshot = runSnapshot.variablesSnapshot
      ? decryptRunVariablesSnapshot(runSnapshot.variablesSnapshot) as RunVariableSnapshot
      : {
        testDataVariables: (runSnapshot.dataCaseVariables ?? {}) as Record<string, unknown>,
        environmentVariables: (environment?.variables ?? {}) as Record<string, unknown>
      };
    resultSecrets = new RunResultSecretRedactor(variableSnapshot);
    variableContext = new VariableContext({
      projectVariables: variableSnapshot.projectVariables,
      environmentVariables: variableSnapshot.environmentVariables,
      testDataVariables: variableSnapshot.testDataVariables,
      runInputs: variableSnapshot.runInputs,
      secretNames: variableSnapshot.secretNames
    });
    if (resultSecrets.hasSensitiveValues || variableContext.getMetadata().some((entry) => entry.secret) || variableSnapshot.secretNames?.length) {
      omitArtifactsForSecrets = true;
      traceUnavailableReason = 'Trace and screenshots are omitted for runs containing secret variables.';
    }
    if (isAuthRefresh && !hasAssertionSteps(steps)) {
      throw new Error(
        'Authentication check must contain at least one assertion that confirms login succeeded, such as Assert URL or Assert visible.'
      );
    }

    let storageState = await resolveAuthStateForExecution({
      projectId: test.projectId,
      environmentId: runSnapshot.environmentId,
      useProjectAuthentication: test.useProjectAuthentication,
      isAuthRefresh
    });
    if(generic&&storageState){
      if(!generic.browserIsolation)throw new Error('Saved authentication requires explicitly approved isolated execution.');
      storageState=scopeBrowserAuthentication(storageState,generic.browserIsolation);
    }
    usesSavedAuthentication = Boolean(storageState);
    resultSecrets.observeStorageState(storageState);
    if (usesSavedAuthentication) {
      omitArtifactsForSecrets = true;
      traceUnavailableReason = 'Trace and screenshots are omitted for runs using saved authentication.';
    }
    if(hasQualitySteps){
      if(isAuthRefresh||!runSnapshot.environmentId)throw new Error('QUALITY_SCOPE_REQUIRED');
      const qualityScope=await prisma.securityConfiguration.findUnique({where:{projectId_environmentId:{projectId:test.projectId,environmentId:runSnapshot.environmentId}}});
      if(!isCurrentScope(qualityScope)||!qualityScope)throw new Error('QUALITY_SCOPE_REQUIRED');
      qualityScopeRevision=qualityScope.revision;qualityRequestBudget=Math.min(qualityScope.requestBudget,100);qualityTimeout=qualityScope.requestTimeoutMs;
      if(!generic){
        if(usesSavedAuthentication)throw new Error('QUALITY_PROTECTED_RUNTIME_REQUIRED');
        for(const target of [test.url,...steps.filter(s=>s.action==='goto').map(s=>s.value??'')]){
          if(target==='about:blank')continue;
          if(target.includes('{{')||!qualityScope.origins.includes(exactOrigin(target)))throw new Error('QUALITY_SCOPE_DENIED');
        }
        if(steps.some(s=>s.action==='executeSql'||s.action==='assertDatabaseResult'||s.action==='httpRequest'))throw new Error('QUALITY_MIXED_CHECK_UNSUPPORTED');
      }

      if(!generic){const ns={projectId:test.projectId,environmentId:runSnapshot.environmentId};const [privateSettings,isolationSettings]=await Promise.all([prisma.privateExecutionConfiguration.findUnique({where:{projectId_environmentId:ns},select:{origins:true}}),prisma.browserIsolationConfiguration.findUnique({where:{projectId_environmentId:ns},select:{origins:true}})]);
      const origins=new Set([test.url,...steps.filter(s=>s.action==='goto').map(s=>s.value??'')].flatMap(v=>{try{return [exactOrigin(v)];}catch{return [];}}));
      if([...(privateSettings?.origins??[]),...(isolationSettings?.origins??[])].some(x=>origins.has(x)))throw new Error('QUALITY_PROTECTED_RUNTIME_REQUIRED');}

    }
    if(hasFileSteps){
      filePolicy=await assertBrowserFileRunPolicy({projectId:test.projectId,environmentId:runSnapshot.environmentId!,steps,protectedRuntime:!!generic||usesSavedAuthentication||workspaceOwnedRun||executionOwnedRun||isAuthRefresh||resultSecrets.hasSensitiveValues||variableContext.getMetadata().some(v=>v.secret),approval:runSnapshot.fileUploadApproval});
      if(!filePolicy)throw new Error('FILE_SCOPE_REQUIRED');
      downloadsPath=await createBrowserFileDirectory();
    }
    if(generic?.browserIsolation){
      console.log('[Worker] Starting approved isolated Browser runtime.');
      const iso=generic.browserIsolation, key='workspace:isolated-browser:project:'+generic.projectId, token=randomUUID();
      const remaining=generic.deadlineAt.getTime()-Date.now();
      if(remaining<=0)throw new Error('Isolated Browser authorization expired.');
      // Conservative project-level max concurrency = 1. Release only after
      // the isolated environment is closed; crashed workers cannot replay.
      const leased=await redis.set(key,token,'PX',remaining+60000,'NX');
      if(leased!=='OK')throw new Error('Isolated Browser concurrency limit reached.');
      isolationLease={key,token};isolationAbort=new AbortController();
      // Check cancellation/revocation even if no browser network event or
      // step completes. The independent runtime also has its own deadline.
      isolationGuardPoll=createIsolationGuardPoll(async()=>{
        const latest=await freshGeneric();return Boolean(latest.browserIsolation&&latest.browserIsolation.revision===iso.revision);
      },reason=>{console.warn('[Worker] Isolated Browser authorization poll stopped runtime:',reason);stopIsolated();},()=>Boolean(isolationAbort?.signal.aborted));
      isolationPoll=setInterval(()=>{void isolationGuardPoll?.tick();},1000);isolationPoll.unref();
      genericDeadline=setTimeout(stopIsolated,remaining);genericDeadline.unref();
      await freshGeneric();
      const browserTargets=[...generic.browserOrigins,...iso.dependencyOrigins];
      const privatePins=(executionOwnedRun||generic.workspacePrivateReadOnly)&&generic.privateGrant?await Promise.all(browserTargets.flatMap(origin=>{const target=generic.privateGrant!.web.find(t=>t.origin===origin);return target?[pinPrivateTarget(new URL(origin).hostname,target.addresses).then(p=>({origin,address:p.address}))]:[];})):[];
      isolationLaunchAttempted=true;
      try{isolatedRuntime=await launchIsolatedBrowser({origins:browserTargets,privatePins,deadlineAt:generic.deadlineAt,
        requestBudget:generic.requestBudget,signal:isolationAbort.signal});}
      catch(error){isolationLaunchCleanupVerified=verifiedLaunchCleanup(error);console.warn('[Worker] Isolated Browser launch failed:',error instanceof IsolatedBrowserLaunchError?error.stage:'UNKNOWN','cleanupVerified='+isolationLaunchCleanupVerified);throw error;}
      browser=isolatedRuntime.browser;
      if(isolationAbort.signal.aborted)throw new Error('Isolated Browser authorization was withdrawn.');
      // No page artifacts from externally authenticated/untrusted pages in
      // this first isolated pilot. Structured steps and passive facts remain.
      omitArtifactsForSecrets=true;traceUnavailableReason='Artifacts are omitted for isolated Browser runs.';
    }else{
      if(generic&&generic.browserOrigins.length&&
        (process.env.NODE_ENV!=='test'||process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK!=='1'||generic.browserOrigins.some(origin=>new URL(origin).hostname!=='127.0.0.1')))
        throw new Error('Workspace Browser execution requires an approved isolated environment.');
      // Only pre-existing literal-loopback harness and ordinary Checks can
      // launch here; an isolated launch failure never reaches this branch.
      console.log('[Worker] Using '+getBrowserName()+' for test run '+testRunId);
      if(hasVisualSteps&&!generic&&process.platform==='linux'&&process.env.PLAYWRIGHT_BROWSERS_PATH==='/ms-playwright'){
        // Automation-ready ordinary references use the exact bundled full renderer, no fallback.
        visualRendererFingerprint=await (require('../services/visual-renderer.cjs') as {visualRendererFingerprint:()=>Promise<string>}).visualRendererFingerprint();
        browser=await chromium.launch({headless:true,channel:'chromium'});
      }else browser = await launchChromium(generic?{args:['--disable-background-networking','--force-webrtc-ip-handling-policy=disable_non_proxied_udp','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']}:filePolicy&&downloadsPath?{downloadsPath,args:await browserFileNetworkLaunchArgs(filePolicy.origins)}:downloadsPath?{downloadsPath}:{});
    }
    context = await browser.newContext({
      ...deviceConfig,
      ...(hasVisualSteps&&(visualRendererFingerprint||executionOwnedRun&&isolatedRuntime)?{locale:'en-US',timezoneId:'UTC'}:{}),
      ...(shop||generic||hasQualitySteps?{serviceWorkers:'block' as const}:{}),
      ...(hasFileSteps?{acceptDownloads:true}:{}),
      ...(storageState ? { storageState } : {})
    });
    if(hasQualitySteps&&!generic&&!hasFileSteps){
      // Ordinary quality-only Browser Check. The new assertion does not grant
      // arbitrary network access. No cross-origin redirect or write fallback.
      await context.routeWebSocket('**/*',ws=>{qualityBlocked=true;void ws.close();});
      await context.route('**/*',async route=>{
        try{
          const request=route.request(),scope=await prisma.securityConfiguration.findUnique({where:{projectId_environmentId:{projectId:test.projectId,environmentId:runSnapshot.environmentId!}}});
          if(!scope||!isCurrentScope(scope)||scope.revision!==qualityScopeRevision||!scope.origins.includes(exactOrigin(request.url()))||!['GET','HEAD','OPTIONS'].includes(request.method())||request.redirectedFrom()||++qualityRequests>qualityRequestBudget)throw Error();
          const response=await route.fetch({maxRedirects:0,maxRetries:0,timeout:qualityTimeout});
          if(response.status()>=300&&response.status()<400&&response.status()!==304)throw Error();
          const current=await prisma.securityConfiguration.findUnique({where:{projectId_environmentId:{projectId:test.projectId,environmentId:runSnapshot.environmentId!}}});
          if(!isCurrentScope(current)||current?.revision!==qualityScopeRevision)throw Error();
          await route.fulfill({response});
        }catch{qualityBlocked=true;await route.abort().catch(()=>undefined);}
      });
    }
    let allowedOrderPost=false,blockedShopTraffic=false,shopMutationAllowed=false;
    const shopGets=new Set<string>();
    if(shop)await context.routeWebSocket('**/*',ws=>{blockedShopTraffic=true;void ws.close();});
    if(shop)await context.route('**/*',async route=>{
      try{
        const request=route.request(),u=new URL(request.url());
        if(u.origin!==shop.origin||u.search||u.hash||request.redirectedFrom())throw Error();
        await assertWorkspaceRunGuard(runSnapshot,steps);
        const deliver=async()=>{
          const response=await route.fetch({maxRedirects:0,maxRetries:0,timeout:shop.timeoutMs});
          if(response.status()>=300&&response.status()<400&&response.status()!==304)throw Error();
          await route.fulfill({response});
        };
        if(shop.order===0&&request.method()==='GET'&&['/workspace/shop','/workspace/shop.js'].includes(u.pathname)&&!shopGets.has(u.pathname)){shopGets.add(u.pathname);await deliver();return;}
        if(shop.order===0&&shopMutationAllowed&&!allowedOrderPost&&request.method()==='POST'&&u.pathname==='/workspace/api/orders'){
          const body=request.postDataJSON();
          if(!body||Object.keys(body).length!==2||body.product!=='sample-lamp'||body.quantity!==1)throw Error();
          allowedOrderPost=true;await deliver();return;
        }
        throw Error();
      }catch{blockedShopTraffic=true;await route.abort();}
    });
    if(shop){omitArtifactsForSecrets=true;traceUnavailableReason='Workspace synthetic run artifacts omitted; use structured results.';}
    let routeChain=Promise.resolve();
    function genericSerial<T>(fn:()=>Promise<T>):Promise<T>{
      const result=routeChain.then(fn);
      routeChain=result.then(()=>{},()=>{});
      return result;
    }
    if(generic){
      // Serialize all route fetches, including assets, to keep conservative
      // per-project/per-origin concurrency one. Redirects and retries are never
      // followed implicitly; unsupported traffic causes an honest Run failure.
      const completedMutations=new Set<string>();
      await context.routeWebSocket('**/*',ws=>{blockedGenericTraffic=true;void ws.close();});
      await context.route('**/*',route=>{
        const current=genericSerial(async()=>{
          try{
            const request=route.request();
            if(request.redirectedFrom())throw Error();
            const guard=await freshGeneric();
            if(guard.browserIsolation&&blockedKnownOptionalTelemetry(guard.skipHeavyAssets,guard.browserIsolation,request.url(),request.method(),request.resourceType())){optionalTelemetryBlocked++;await route.abort();return;}
            if(guard.browserIsolation&&(blockedOptionalBrowserAsset(guard.browserIsolation,request.url(),request.method(),request.resourceType())||skipSemanticHeavyAsset(guard.skipHeavyAssets,request.method(),request.resourceType()))){await route.abort();return;}
            if(!discoveryReadOnlyRequest(request.url(),request.method(),request.resourceType()))healingTrafficSafe=false;
            const mutation=!['GET','HEAD','OPTIONS'].includes(request.method());
            const requestKey=request.method()+' '+new URL(request.url()).href;
            if(mutation&&completedMutations.has(requestKey))throw Error();
            await genericRequestBudget(guard,request.url(),request.method(),'browser',request.resourceType(),async()=>{await freshGeneric();});
            if(executionOwnedRun&&!['GET','HEAD','OPTIONS'].includes(request.method()))writeMayHaveOccurred=true;
            if(mutation)completedMutations.add(requestKey);
            const response=await route.fetch({maxRedirects:0,maxRetries:0,timeout:Math.max(1,Math.min(guard.timeoutMs,guard.deadlineAt.getTime()-Date.now()))});
            if(response.status()>=300&&response.status()<400&&response.status()!==304)throw Error();
            await route.fulfill({response});
          }catch{blockedGenericTraffic=true;await route.abort().catch(()=>{});}
        });
        return current;
      });
      if(!genericDeadline){genericDeadline=setTimeout(()=>{blockedGenericTraffic=true;void context?.close().catch(()=>{});},Math.max(1,generic.deadlineAt.getTime()-Date.now()));genericDeadline.unref();}
    }
    if (!omitArtifactsForSecrets) {
      await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
      traceStarted = true;
    }

    if (runSnapshot.runMode === 'NORMAL' && runSnapshot.environmentId) {
      passiveCollector = await createPassiveSecurityCollector({
        projectId: test.projectId, environmentId: runSnapshot.environmentId,
        runId: testRunId, checkId: test.id
      }).catch(() => undefined);
    }
    if (passiveCollector) {
      passiveResponseListener = (response) => {
        const observedAt = new Date();
        // Everything collected here comes from the existing browser event.
        // Bounded existing response details only; no response body, cookie storage or extra requests.
        try {
          const request = response.request();
          if (!['document', 'xhr', 'fetch'].includes(request.resourceType())) return;
          passiveCollector?.observe({
            url: response.url(), method: request.method(), observedAt,
            metadata: ({ retrieveCookieHeaders }) => readPassiveBrowserDetails(response, response.url().startsWith('https://'), retrieveCookieHeaders)
          });
        } catch { /* never affect browser actions */ }
      };
      context.on('response', passiveResponseListener);
    }
    if (!isAuthRefresh && runSnapshot.runMode === 'NORMAL') {
      // Only authored Check origins and the already-approved isolation origins are eligible.
      // No new scope, network request, body or credential collection is introduced.
      const authored=[test.url,...steps.flatMap(step=>step.action==='goto'&&typeof step.value==='string'&&!step.secret?[step.value]:[])];
      let origins;
      if(generic)origins=browserObservationOrigins(generic.browserOrigins,generic.browserIsolation?.dependencyOrigins??[]);
      else{
        const known=[...browserObservationOrigins(authored).primary];
        const primary=known.slice(0,1);
        const scope=known.length>1&&runSnapshot.environmentId?await prisma.securityConfiguration.findUnique({where:{projectId_environmentId:{projectId:test.projectId,environmentId:runSnapshot.environmentId}}}).catch(()=>null):null;
        const secondary=scope&&isCurrentScope(scope)?known.slice(1).filter(origin=>scope.origins.includes(origin)):[];
        origins=browserObservationOrigins(primary,[],secondary);
      }
      if(origins.primary.size)browserObservations=createBrowserObservationCollector(context,origins,()=>currentStep,Boolean(isolatedRuntime));
    }
    const page = await context.newPage();
    if(!isAuthRefresh)await captureFailureIntelligence(testRunId,{runtime:isolatedRuntime?'ISOLATED':generic?'LEGACY_LOOPBACK':'ORDINARY',browserVersion:browser.version(),viewport:page.viewportSize(),dpr:'deviceScaleFactor' in deviceConfig&&typeof deviceConfig.deviceScaleFactor==='number'?deviceConfig.deviceScaleFactor:1,savedAuthentication:usesSavedAuthentication}).catch(()=>undefined);
    if(filePolicy&&downloadsPath){
      fileAbort=new AbortController();
      fileCancelPoll=setInterval(()=>{void prisma.testRun.findUnique({where:{id:testRunId},select:{status:true,suiteRun:{select:{status:true}}}}).then(row=>{if(!row||row.status!=='RUNNING'||row.suiteRun?.status==='CANCELLED')fileAbort?.abort();}).catch(()=>fileAbort?.abort());},500);fileCancelPoll.unref();
      fileGuard=await attachBrowserFileRequestGuard({browser,context,page,policy:filePolicy,downloadsPath,signal:fileAbort.signal});
    }

    for (const [index, rawStep] of steps.entries()) {
      let step = rawStep;
      currentStep = index + 1;
      const stepStartedAt = Date.now();
      let stepError: Error | null = null;
      let databaseSummary: SqlExecutionSummary | undefined;
      let httpSummary: HttpExecutionSummary | undefined;
      let visualSummary:VisualRunSummary|undefined;
      let accessibilitySummary:AccessibilityAuditReport|undefined;
      let fileSummary:FileStepResult|undefined;
      let generatedSummary: RunStepResult['generated'];
      let capturedSummary: RunStepResult['captured'];
      let smartHealingBaseline:SmartHealingBaseline|undefined;
      let healingCurrentClickSafe=true;

      await prisma.testRun.update({
        where: { id: testRunId },
        data: {
          currentStep
        }
      });

      try {
        if(shop){
          await assertWorkspaceRunGuard(runSnapshot,steps);
          if(blockedShopTraffic)throw new Error('Unapproved synthetic shop request was blocked.');
          if(shop.order>=2&&!shopOrderId(String(variableContext.resolve('ORDER_ID')?.value)))throw new Error('Missing or invalid synthetic order ID.');
        }
        step = variableContext.resolveStep(rawStep, index);
        if(hasQualitySteps){const scope=await prisma.securityConfiguration.findUnique({where:{projectId_environmentId:{projectId:test.projectId,environmentId:runSnapshot.environmentId!}}});if(qualityBlocked||!isCurrentScope(scope)||scope?.revision!==qualityScopeRevision)throw new Error('QUALITY_SCOPE_DENIED');}
        if(generic){
          if(generic?.paceBrowser)await routeChain;
          if(blockedGenericTraffic)throw new Error('Unapproved Workspace browser traffic was blocked.');
          assertGenericResolvedStep(step,await freshGeneric());
        }
        if (hasCredentialBrowserStep(step) || step.action === 'goto' && hasArtifactSensitiveStep(step)) {
          resultSecrets.observe(step.value);
        }
        if (!omitArtifactsForSecrets && hasArtifactSensitiveStep(step)) {
          omitArtifactsForSecrets = true;
          traceUnavailableReason = 'Trace and screenshots are omitted for runs that may contain secret values.';
          // A dynamically resolved selector can become credential-bearing even
          // when earlier steps were ordinary. Discard rather than saving.
          if (traceStarted) {
            traceStarted = false;
            await context.tracing.stop().catch(() => undefined);
          }
          await Promise.all(screenshots.splice(0).map((name) =>
            fs.unlink(path.join(SCREENSHOTS_DIR, name)).catch(() => undefined)
          ));
          for (const previous of stepResults) previous.screenshot = null;
        }
        const requirementIssue = validateStepRequirements(step);
        if (requirementIssue) {
          throw new Error(requirementIssue.message);
        }

        // Capture only exact prior semantic identity before the action on the
        // authorized isolated page. Missing/unsafe evidence is never fabricated.
        if(generic?.browserIsolation&&isolatedRuntime&&runSnapshot.environmentId&&!usesSavedAuthentication&&!resultSecrets.hasSensitiveValues&&healingTrafficSafe&&healingPrefixClicksSafe&&!blockedGenericTraffic&&healingPrefixSafe(steps,index,test.url)&&rawStep.selector===step.selector&&healingAnchors(rawStep).length){
          try{const scope=await getSecurityCollectionScope(test.projectId,runSnapshot.environmentId);if(scope?.origins.includes(exactOrigin(page.url()))){
            const fresh=await freshGeneric();if(fresh.browserIsolation?.revision===generic.browserIsolation.revision)smartHealingBaseline=await collectSmartHealingBaseline(page,rawStep,{projectId:test.projectId,environmentId:runSnapshot.environmentId,checkId:test.id,runId:testRunId,stepIndex:index,scopeRevision:scope.revision,isolationRevision:generic.browserIsolation.revision});
          }}catch{/* optional evidence never changes run */}
        }
        if(generic?.browserIsolation&&step.action==='click')healingCurrentClickSafe=healingPrefixClicksSafe&&await healingClickSafe(page,step,resolveLocator);
        // Discovered selectors are always exact and must still identify one
        // unique target and one unique frame/container at each execution step.
        if (isSmartLocator(step.selector)) {
          if (step.options?.nth !== undefined || step.selectorCandidates?.length) throw new Error('Smart locator cannot use a positional match or fallbacks.');
          const unique = await waitForUniqueSelector(page, step.selector, Math.min(step.options?.timeout ?? (generic?.paceBrowser?generic.timeoutMs:2000), generic ? Math.max(1, generic.deadlineAt.getTime()-Date.now()) : 10000),['click','fill','press','assertText','assertVisible'].includes(step.action));
          if (unique.count !== 1) throw new Error('Smart locator is missing or ambiguous. Rediscover before editing the Check.');
          if (!await smartLocatorTargetSafe(page,step.selector)) throw new Error('Smart locator target is not eligible. Rediscover before editing the Check.');
          const descriptor=parseSmartLocator(step.selector);
          if(descriptor?.target.kind==='classToken'&&!['assertText','assertVisible','assertHidden','waitForSelector'].includes(step.action))throw new Error('Semantic class marker is eligible only for a display assertion.');
          if(generic?.paceBrowser&&descriptor?.target.kind==='text'&&step.action==='click'&&!await resolveLocator(page,step.selector).evaluate(node=>!!(node as Element).closest('a[href],button,[role=link],[role=button]')))throw new Error('Observed interactive target changed; rediscover before clicking.');
        }
        switch (step.action) {
          case 'generateData': {
            const variableName = step.saveAs!;
            const secret = isSecretGeneratorStep(step) || isSecretVariableName(variableName);
            variableContext.assertRuntimeWritable(variableName, step.replace, index);
            const generatedValue = generateTestDataValue(step.generator, step.generatorOptions);
            variableContext.setRuntime(variableName, generatedValue, {
              source: 'generated',
              secret,
              createdByStep: index + 1,
              replace: step.replace
            });
            if (secret) resultSecrets.observe(generatedValue);
            generatedSummary = {
              variableName,
              generator: step.generator!,
              secret,
              ...(!secret ? { value: generatedValue } : {})
            };
            break;
          }
          case 'captureValue': {
            const variableName = step.saveAs!;
            variableContext.assertRuntimeWritable(variableName, step.replace, index);
            const { value: rawCapturedValue, secret: sourceSecret } = await captureBrowserValue(page, step);
            if(shop&&variableName==='ORDER_ID'&&(!allowedOrderPost||!shopOrderId(rawCapturedValue)))throw new Error('Synthetic order number unavailable.');
            const capturedValue=rawCapturedValue;
            variableContext.setRuntime(variableName, capturedValue, {
              source: 'captured',
              secret: Boolean(step.secret || sourceSecret || isSecretVariableName(variableName)),
              createdByStep: index + 1, replace: step.replace
            });
            const entry = variableContext.resolve(variableName)!;
            if (entry.secret) resultSecrets.observe(entry.value);
            capturedSummary = {
              variableName,
              source: step.captureSource!,
              type: entry.type,
              secret: entry.secret,
              createdByStep: index + 1,
              ...(!entry.secret ? { value: capturedValue } : {})
            };
            break;
          }
          case 'executeSql':
          case 'assertDatabaseResult': {
            if (step.saveResultAs) variableContext.assertRuntimeWritable(step.saveResultAs, step.replace, index);
            const connectionId = step.databaseConnectionId!;
            if(generic){
              const guard=await freshGeneric();
              const expected=guard.connections.find(c=>c.id===connectionId);
              const row=await prisma.databaseConnection.findFirst({where:{id:connectionId,projectId:test.projectId}});
              if(!expected||!row||row.accessMode!=='READ_ONLY'||row.host!==expected.host||row.port!==expected.port||row.database!==expected.database||row.updatedAt.getTime()!==expected.updatedAt.getTime())throw new Error('Workspace database connection changed.');
            }
            let databaseSession = databaseSessions.get(connectionId);
            if (!databaseSession) {
              const connection = await prisma.databaseConnection.findFirst({ where: { id: connectionId, projectId: test.projectId } });
              if (!connection) throw new Error('The database connection was not found in this project.');
              if(generic){
                const expected=(await freshGeneric()).connections.find(c=>c.id===connectionId);
                if(!expected||connection.accessMode!=='READ_ONLY'||connection.host!==expected.host||connection.port!==expected.port||connection.database!==expected.database||connection.updatedAt.getTime()!==expected.updatedAt.getTime())throw new Error('Workspace database connection changed.');
              }
              if(shop&&(!approvedShopDb(connection)||connection.id!==shop.connectionId||connection.updatedAt.toISOString()!==shop.connectionRevision))throw new Error('Synthetic database connection changed.');
              databaseSession = {
                session: await openDatabaseConnection(connection,executionOwnedRun?(await freshGeneric()).privateGrant:undefined),
                name: connection.name,
                accessMode: connection.accessMode
              };
              databaseSessions.set(connectionId, databaseSession);
            }
            const execution = await executeDatabaseStep(
              databaseSession.session,
              databaseSession.name,
              databaseSession.accessMode,
              step,
              variableContext
            );
            databaseSummary = execution.summary;
            if (step.saveResultAs && Object.prototype.hasOwnProperty.call(execution, 'savedValue')) {
              variableContext.setRuntime(step.saveResultAs, execution.savedValue, {
                source: 'captured', secret: Boolean(step.secret || execution.savedValueSecret || isSecretVariableName(step.saveResultAs)),
                createdByStep: index + 1, replace: step.replace
              });
              const entry = variableContext.resolve(step.saveResultAs)!;
              if (entry.secret) resultSecrets.observe(entry.value);
              capturedSummary = {
                variableName: step.saveResultAs,
                source: 'sql',
                type: entry.type,
                secret: entry.secret,
                createdByStep: index + 1,
                ...(!entry.secret ? { value: execution.savedValue } : {})
              };
            }
            break;
          }
          case 'httpRequest': {
            if(workspaceOwnedRun)await assertWorkspaceRunGuard(runSnapshot,steps);
            if(executionOwnedRun)await assertExecutionGuard(runSnapshot,steps);
            const requestStep=generic&&rawStep.http?{...rawStep,http:{...rawStep.http,timeoutMs:Math.max(1,Math.min(rawStep.http.timeoutMs??generic.timeoutMs,generic.timeoutMs,generic.deadlineAt.getTime()-Date.now()))}}:rawStep;
            const execute=()=>executeHttpRequest(requestStep, variableContext, index, (secret) => resultSecrets.observe(secret), passiveCollector?.observe, passiveCollector?.mayObserve,generic?async(url,method)=>genericRequestBudget(await freshGeneric(),url,method,'http'):undefined,executionOwnedRun?async url=>resolveExecutionHttpAddress(url,(await freshGeneric()).privateGrant):undefined);
            if(executionOwnedRun&&requestStep.http&&!['GET','HEAD','OPTIONS'].includes(requestStep.http.method))writeMayHaveOccurred=true;
            const execution=generic?await genericSerial(execute):await execute();
            httpSummary = execution.summary;
            if (execution.failed) throw Object.assign(new Error(execution.error ?? 'HTTP assertion failed.'),{wrighttestAssertion:true});
            break;
          }
          case 'goto':
            await page.goto(generic?step.value!:resolveBrowserUrl(step.value!), { waitUntil: 'domcontentloaded',...(generic?{timeout:Math.max(1,generic.paceBrowser?generic.deadlineAt.getTime()-Date.now():Math.min(generic.timeoutMs,generic.deadlineAt.getTime()-Date.now()))}:{}) });
            break;
          case 'click':
            if(shop&&step.selector==='#place-order')shopMutationAllowed=true;
            await runSingleTargetAction(page, index, 'click', step,generic?.paceBrowser?Math.max(1,Math.min(step.options?.timeout??Infinity,generic.deadlineAt.getTime()-Date.now())):undefined);
            break;
          case 'fill':
            await runSingleTargetAction(page, index, 'fill', step);
            break;
          case 'press':
            await runSingleTargetAction(page, index, 'press', step,generic?.paceBrowser?Math.max(1,Math.min(step.options?.timeout??Infinity,generic.deadlineAt.getTime()-Date.now())):undefined);
            break;
          case 'keyboardPress':
            await runKeyboardPress(page, index, step);
            break;
          case 'selectOption':
            await runSingleTargetAction(page, index, 'selectOption', step);
            break;
          case 'compareScreenshot': {
            if(!runSnapshot.environmentId)throw new Error('QUALITY_SCOPE_REQUIRED');
            const boundVisual=executionOwnedRun&&isolatedRuntime?.compareVisual?(await freshGeneric()).visualReferences?.find(r=>r.stepInstanceId===step.stepInstanceId):undefined;
            const protectedComparison=boundVisual&&isolatedRuntime?.compareVisual?{reference:boundVisual,compare:isolatedRuntime.compareVisual,fresh:freshGeneric}:undefined;
            const receipt=await executeVisualStep({page,step,scope:{projectId:test.projectId,environmentId:runSnapshot.environmentId,checkId:test.id,runId:testRunId,stepIndex:index},steps,eligible:(!omitArtifactsForSecrets||hasFileSteps&&steps.every(s=>s.action!=='uploadFile'&&(s.action==='downloadAssert'||!hasArtifactSensitiveStep(s)))&&!resultSecrets.hasSensitiveValues&&!variableContext.getMetadata().some(v=>v.secret))&&!usesSavedAuthentication&&!generic&&!executionOwnedRun&&!workspaceOwnedRun&&!isAuthRefresh,browserVersion:browser.version(),device:test.device??null,rendererFingerprint:visualRendererFingerprint,protectedComparison});
            visualSummary=receipt.result;if(receipt.pending)visualPending.push(receipt.pending);
            if(receipt.result.status!=='PASS')throw new VisualStepError(receipt.result);
            break;
          }
          case 'accessibilityAudit': {
            const scope=await prisma.securityConfiguration.findUnique({where:{projectId_environmentId:{projectId:test.projectId,environmentId:runSnapshot.environmentId!}}});
            if(!isCurrentScope(scope)||!scope?.origins.includes(exactOrigin(page.url())))throw new Error('A11Y_SCOPE_DENIED');
            const timeout=Math.max(1,Math.min(step.options?.timeout??scope.requestTimeoutMs,scope.requestTimeoutMs,15000,generic?generic.deadlineAt.getTime()-Date.now():15000));
            accessibilitySummary=await auditAccessibility(page,step.accessibility!,step.selector?resolveLocator(page,step.selector):undefined,timeout);
            const latest=await prisma.securityConfiguration.findUnique({where:{projectId_environmentId:{projectId:test.projectId,environmentId:runSnapshot.environmentId!}}});
            if(!isCurrentScope(latest)||latest?.revision!==scope.revision){accessibilitySummary=undefined;throw new Error('A11Y_SCOPE_DENIED');}
            if(accessibilitySummary.verdict!=='PASS')throw Object.assign(new Error(accessibilitySummary.code??'A11Y_SCAN_ERROR'),{wrighttestAssertion:accessibilitySummary.verdict==='FAIL'});
            break;
          }
          case 'uploadFile': {
            if(!filePolicy||!fileGuard)throw new Error('FILE_SCOPE_REQUIRED');
            writeMayHaveOccurred=true;
            fileSummary=await runBrowserUpload(page,step,filePolicy,fileGuard);
            break;
          }
          case 'downloadAssert': {
            if(!filePolicy||!fileGuard)throw new Error('FILE_SCOPE_REQUIRED');
            fileSummary=await runBrowserDownload(page,step,filePolicy,fileGuard);
            break;
          }
          case 'assertVisible': {
            const locator = resolveLocator(page, step.selector!);
            const target = step.options?.nth !== undefined ? locator.nth(step.options.nth) : locator;
            await expect(target).toBeVisible({
              timeout: step.options?.timeout ?? 10000
            });
            break;
          }
          case 'assertHidden': {
            const locator = resolveLocator(page, step.selector!);
            const target = step.options?.nth !== undefined ? locator.nth(step.options.nth) : locator;
            await expect(target).toBeHidden({
              timeout: step.options?.timeout ?? 10000
            });
            break;
          }
          case 'assertText': {
            const locator = resolveLocator(page, step.selector!);
            const target = step.options?.nth !== undefined ? locator.nth(step.options.nth) : locator;
            if (step.options?.exact) {
              if(step.selector?.startsWith('wt1:'))await expect(target).toHaveText(step.expected!,{useInnerText:true,timeout:step.options?.timeout??10000});
              else await expect(target).toHaveText(new RegExp(`^${escapeRegExp(step.expected!)}$`), {timeout: step.options?.timeout ?? 10000});
            } else {
              await expect(target).toContainText(step.expected!, {timeout: step.options?.timeout ?? 10000,...(step.selector?.startsWith('wt1:')?{useInnerText:true}:{})});
            }
            break;
          }
          case 'assertValue': {
            const locator = resolveLocator(page, step.selector!);
            const target = step.options?.nth !== undefined ? locator.nth(step.options.nth) : locator;
            await expect(target).toHaveValue(step.expected!, {
              timeout: step.options?.timeout ?? 10000
            });
            break;
          }
          case 'assertURL': {
            if (step.options?.exact) {
              await expect(page).toHaveURL(step.expected!, {
                timeout: step.options?.timeout ?? 10000
              });
            } else {
              await expect(page).toHaveURL(new RegExp(step.expected!), {
                timeout: step.options?.timeout ?? 10000
              });
            }
            break;
          }
          case 'assertTitle': {
            if (step.options?.exact) {
              await expect(page).toHaveTitle(step.expected!, {
                timeout: step.options?.timeout ?? 10000
              });
            } else {
              await expect(page).toHaveTitle(new RegExp(step.expected!), {
                timeout: step.options?.timeout ?? 10000
              });
            }
            break;
          }
          case 'assertChecked': {
            const locator = resolveLocator(page, step.selector!);
            const target = step.options?.nth !== undefined ? locator.nth(step.options.nth) : locator;
            await expect(target).toBeChecked({
              timeout: step.options?.timeout ?? 10000
            });
            break;
          }
          case 'assertCount': {
            const locator = resolveLocator(page, step.selector!);
            await expect(locator).toHaveCount(Number(step.expected!), {
              timeout: step.options?.timeout ?? 10000
            });
            break;
          }
          case 'waitForSelector':
            await runSingleTargetAction(page, index, 'waitForSelector', step);
            break;
          default:
            throw new Error(`Unsupported action: ${step.action}`);
        }
        if(qualityBlocked)throw new Error('QUALITY_SCOPE_DENIED');
        fileGuard?.assertHealthy();
      } catch (error) {
        const typed=error as {matcherResult?:unknown;wrighttestAssertion?:boolean;databaseSummary?:SqlExecutionSummary;file?:FileStepResult}|null;
        if(typed?.file)fileSummary=typed.file;
        if(typed&&(typed.matcherResult||typed.wrighttestAssertion||typed.databaseSummary?.assertion?.passed===false))failureKind='ASSERTION';
        const message = error instanceof Error ? error.message : String(error);
        stepError = error instanceof VariableEngineError
          ? error
          : new Error(isAuthRefresh || usesSavedAuthentication || hasCredentialBrowserStep(step)
            ? 'An authenticated or credential-bearing step failed. Sensitive diagnostics are omitted.'
            : sanitizeRunDiagnostic(variableContext.redact(message)) as string);
      } finally {
        let screenshot: string | null = null;
        if(shop&&blockedShopTraffic&&!stepError)stepError=new Error('Unapproved synthetic shop request was blocked.');
        if(generic&&blockedGenericTraffic){failureKind='INFRASTRUCTURE';if(!stepError)stepError=new Error('Unapproved Workspace browser traffic was blocked.');}
        if (!omitArtifactsForSecrets && !['executeSql', 'assertDatabaseResult', 'httpRequest','compareScreenshot'].includes(step.action)) {
          const screenshotName = `${testRunId}_${artifactAttempt}_step${index + 1}${stepError ? '_failed' : ''}.png`;
          const screenshotPath = path.join(SCREENSHOTS_DIR, screenshotName);
          try {
            await page.screenshot({ path: screenshotPath });
            screenshots.push(screenshotName);
            screenshot = screenshotName;
          } catch {
            console.error(`[Worker] Failed to capture screenshot for ${testRunId} step ${index + 1}`);
          }
        }

        // A failed ordinary action may yield bounded, scope-approved diagnostics
        // from the already loaded page. No artifact or secret-bearing run is read.
        let locatorRepairObservation: LocatorRepairObservation|SmartHealingObservation|undefined;
        if(stepError && !hasFileSteps && !['compareScreenshot','accessibilityAudit'].includes(step.action) && runSnapshot.environmentId && !isAuthRefresh && !usesSavedAuthentication &&
          !resultSecrets.hasSensitiveValues && !steps.some(hasArtifactSensitiveStep) && !variableContext.getMetadata().some(entry=>entry.secret) &&
          rawStep.selector===step.selector && rawStep.elementText===step.elementText){
          try{
            const scope=await getSecurityCollectionScope(test.projectId,runSnapshot.environmentId);
            if(scope?.origins.includes(exactOrigin(page.url()))){
              if(isSmartLocator(rawStep.selector)){
                if(generic?.browserIsolation&&isolatedRuntime&&healingTrafficSafe&&healingPrefixClicksSafe&&!blockedGenericTraffic&&healingPrefixSafe(steps,index,test.url)){
                  const fresh=await freshGeneric();if(fresh.browserIsolation?.revision===generic.browserIsolation.revision){
                    await routeChain;
                    if(healingTrafficSafe&&!blockedGenericTraffic)locatorRepairObservation=await collectSmartHealingObservation(page,rawStep,{projectId:test.projectId,environmentId:runSnapshot.environmentId,checkId:test.id,runId:testRunId,stepIndex:index,scopeRevision:scope.revision,isolationRevision:generic.browserIsolation.revision},exactOrigin(page.url()));
                    await routeChain; if(!healingTrafficSafe||blockedGenericTraffic)locatorRepairObservation=undefined;else {const current=await freshGeneric();if(current.browserIsolation?.revision!==generic.browserIsolation.revision)locatorRepairObservation=undefined;}
                  }
                }
              }else locatorRepairObservation=await collectLocatorRepairObservation(page,rawStep,scope.revision);
            }
          }catch{locatorRepairObservation=undefined;/* never change result or error of ordinary run */}
        }
        if(!stepError&&step.action==='click'&&!healingCurrentClickSafe)healingPrefixClicksSafe=false;
        stepResults.push({
          index,
          action: step.action,
          target: sanitizeRunDiagnostic(getStepTarget(rawStep)) as string,
          status: stepError ? 'failed' : 'passed',
          durationMs: Date.now() - stepStartedAt,
          startedAt:stepStartedAt, finishedAt:Date.now(),
          screenshot,
          error: stepError?.message ?? null,
          ...(locatorRepairObservation ? { locatorRepairObservation } : {}),
          ...(!stepError&&smartHealingBaseline&&healingTrafficSafe&&!blockedGenericTraffic ? {smartHealingBaseline} : {}),
          ...(stepError instanceof VariableEngineError ? {
            variableError: {
              code: stepError.code,
              ...(stepError.variableName ? { variableName: stepError.variableName } : {}),
              ...(stepError.stepIndex === undefined ? {} : { stepIndex: stepError.stepIndex }),
              ...(stepError.expectedType ? { expectedType: stepError.expectedType } : {})
            }
          } : {}),
          ...(databaseSummary ? { database: databaseSummary } : {}),
          ...(httpSummary ? { http: httpSummary } : {}),
          ...(visualSummary?{visual:visualSummary}:{}),
          ...(accessibilitySummary?{accessibility:accessibilitySummary}:{}),
          ...(fileSummary?{file:fileSummary}:{}),
          ...(generatedSummary ? { generated: generatedSummary } : {}),
          ...(capturedSummary ? { captured: capturedSummary } : {}),
          ...(stepError && 'databaseSummary' in stepError && typeof stepError.databaseSummary === 'object'
            ? { database: stepError.databaseSummary as SqlExecutionSummary }
            : {})
        });
      }

      if (stepError) {
        throw stepError;
      }
    }

    if(generic){
      await routeChain;
      if(blockedGenericTraffic||generic.deadlineAt<=new Date())throw new Error('Workspace run ended with blocked traffic or expired authorization.');
    }
    if(qualityBlocked)throw new Error('QUALITY_SCOPE_DENIED');
    fileGuard?.assertHealthy(true);
    if (isAuthRefresh) {
      // SPA login handlers can finish after the click action itself resolves.
      await page.waitForTimeout(500);
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => undefined);
      const capturedState = await context.storageState({ indexedDB: true });
      resultSecrets.observeStorageState(capturedState);
      await completeAuthRefresh({
        profileId: runSnapshot.authStateId!,
        authCheckId: test.id,
        runId: testRunId,
        state: capturedState
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Browser errors and storage/driver diagnostics can contain URLs, cookies,
    // paths or data from the authenticated page. Do not retain unsafe details.
    runError = new Error(
      (!stepResults.length && (isAuthRefresh || usesSavedAuthentication))
        ? 'Authentication execution failed. Sensitive diagnostics are omitted.'
        : sanitizeRunDiagnostic(variableContext.redact(message)) as string
    );
  } finally {
    isolationGuardPoll?.finish();if(isolationPoll)clearInterval(isolationPoll);if(fileCancelPoll)clearInterval(fileCancelPoll);
    if(genericDeadline)clearTimeout(genericDeadline);
    try { if (context && passiveResponseListener) context.off('response', passiveResponseListener); } catch { /* passive listener cleanup */ }
    await passiveCollector?.finish().catch(() => undefined);
    if(browserObservations){
      const observed=await browserObservations.finish(Boolean(runError)).catch(()=>undefined);
      if(observed)await persistBrowserObservations(testRunId,observed).catch(()=>undefined);
    }

    await Promise.all([...databaseSessions.values()].map(({ session }) => session.close().catch(() => {
      console.warn('[Worker] Failed to close a database session after the run.');
    })));
    if (context && traceStarted) {
      traceFilename = `${testRunId}_${artifactAttempt}.zip`;
      try {
        await context.tracing.stop({ path: path.join(TRACES_DIR, traceFilename) });
      } catch {
        traceUnavailableReason = 'Trace generation failed';
        traceFilename = null;
        console.error(`[Worker] Failed to save trace for ${testRunId}`);
      }
    } else if (context && !traceStarted) {
      traceUnavailableReason ??= 'Trace was not created because browser context failed before tracing started.';
    } else if (!context) {
      traceUnavailableReason = 'Trace was not created because browser context could not be initialized.';
    }

    if (context) {
      // Authenticate/refresh can rotate cookies or browser storage; observe
      // the final state in memory so matching diagnostics stay private.
      if (usesSavedAuthentication || (isAuthRefresh && runError)) {
        const finalState = await context.storageState({ indexedDB: true }).catch(() => undefined);
        resultSecrets.observeStorageState(finalState);
      }
      await context.close().catch(() => {
        console.error(`[Worker] Failed to close context for ${testRunId}`);
      });
    }

    if(fileGuard)await fileGuard.dispose().catch(()=>{runError??=new Error('File guard cleanup failed.');});
    let isolatedClosed=false;
    if(isolatedRuntime){
      try{await isolatedRuntime.close();isolatedClosed=true;}
      catch{runError??=new Error('Isolated Browser cleanup could not be verified.');}
    }else if(browser){
      await browser.close().catch(()=>{console.error('[Worker] Failed to close browser.');});
    }
    if(downloadsPath)await removeBrowserFileDirectory(downloadsPath).catch(()=>{runError??=new Error('File cleanup failed.');});
    // A thrown launch is not proof of cleanup. Only an untouched or
    // explicitly acknowledged runtime may release the exact project fence.
    // All uncertain exits retain the original bounded lease; never delete it
    // by guessing from absent job sockets or retrying under a new token.
    if(isolationLease&&mayReleaseIsolationLease({runtimeCreated:Boolean(isolatedRuntime),runtimeClosed:isolatedClosed,launchAttempted:isolationLaunchAttempted,launchCleanupVerified:isolationLaunchCleanupVerified})){
      const {key,token}=isolationLease;
      await redis.eval("if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) else return 0 end",1,key,token).catch(()=>{console.warn('[Worker] Isolated Browser lease release unavailable; bounded expiry retained.');});
    }else if(isolationLease)console.warn('[Worker] Isolated Browser cleanup not verified; bounded project lease retained.');

  }

  const runtimeEntries = variableContext.getRuntimeEntries();
  resultSecrets.observeRuntime(runtimeEntries);
  resultSecrets.observeTokenLiterals(stepResults);
  if (runError) runError = new Error(resultSecrets.text(runError.message) || 'Sensitive diagnostics are omitted.');
  if (isAuthRefresh && runError && runSnapshot.authStateId) {
    await failAuthRefresh(runSnapshot.authStateId, runError).catch(() => {
      console.error('[Worker] Failed to update authentication profile state');
    });
  }

  // Classify only files generated by this exact attempt, after execution has
  // resolved all sensitive inputs and no more artifact bytes will be written.
  // An unavailable proof leaves the file quarantined; it cannot fail a Check.
  if (!omitArtifactsForSecrets && !resultSecrets.hasSensitiveValues && !runtimeEntries.some((entry) => entry.secret)) {
    const scope = { projectId: test.projectId, runId: testRunId };
    let proofWriteFailed = false;
    if (traceFilename && !(await sealOrdinaryArtifact(TRACES_DIR, { ...scope, kind: 'trace', filename: traceFilename }))) {
      proofWriteFailed = true;
    }
    for (let offset = 0; offset < screenshots.length; offset += 8) {
      const sealed = await Promise.all(screenshots.slice(offset, offset + 8).map((filename, position) =>
        sealOrdinaryArtifact(SCREENSHOTS_DIR, { ...scope, kind: 'screenshot', filename, index: offset + position })
      ));
      if (sealed.includes(false)) proofWriteFailed = true;
    }
    if (proofWriteFailed) console.warn('[Worker] An artifact was archived because its provenance could not be recorded.');
  }

  if(visualPending.length){try{await finalizeVisualEvidence(visualPending,!omitArtifactsForSecrets&&!resultSecrets.hasSensitiveValues&&!runtimeEntries.some(e=>e.secret)&&!usesSavedAuthentication&&!executionOwnedRun&&!workspaceOwnedRun&&!isAuthRefresh);}catch{runError??=new Error('Visual evidence finalization failed.');}}
  if(optionalTelemetryBlocked&&stepResults.length)stepResults[stepResults.length-1].optionalTelemetryBlocked=optionalTelemetryBlocked;
  const completionData = {
      status: runError ? 'FAILED' : 'PASSED',
      failureKind: runError ? ((executionOwnedRun||!!runSnapshot.fileUploadApproval)&&writeMayHaveOccurred&&failureKind!=='ASSERTION'?'UNCERTAIN':failureKind) : null,
      finishedAt: new Date(),
      durationMs: Date.now() - startedAt,
      currentStep: runError ? currentStep : steps.length,
      totalSteps: steps.length,
      screenshots,
      stepResults: JSON.parse(JSON.stringify(resultSecrets.stepResults(stepResults))) as Prisma.InputJsonValue,
      error: runError ? (executionOwnedRun?(failureKind==='ASSERTION'?'Recorded assertion failed.':'Execution failed; consult authorized structured results.'):runError.message) : null,
      tracePath: traceFilename,
      traceUnavailableReason
    } as const;
  await completeSuiteChild(testRunId, completionData.status, resultSecrets.handoffEntries(runtimeEntries), completionData);
  if(!isAuthRefresh)await recordFailureIntelligence(testRunId).catch(()=>undefined);

  const finalRun = await prisma.testRun.findUnique({ where: { id: testRunId } });
  const monitorRun=finalRun?.scheduleId?await prisma.qualityMonitor.findUnique({where:{scheduleId:finalRun.scheduleId},select:{id:true}}):null;
  if (finalRun && !isAuthRefresh && !monitorRun) {
    await notifyRunResult(finalRun).catch(() => {
      console.error('[Worker] Notification failed.');
    });
  }

  await updateBatchAfterRun(testRunId).catch((batchError) => {
    console.error(`[Worker] Failed to update batch for test run ${testRunId}:`, batchError);
  });

  if (runError) {
    throw executionOwnedRun?new Error('Scoped execution failed.'):runError;
  }
}

export async function startTestWorker() {
  if (started) return;
  started = true;

  await ensureDirectories();
  await recoverSuiteRuns();
  await cleanupExpiredVisualCaptures().catch(()=>undefined);await expireBrowserFileFixtures().catch(()=>undefined);await expireBrowserObservations().catch(()=>undefined);
  suiteRunCleanupTimer = setInterval(() => {
    void expireSuiteHandoffs().catch((error) => console.error('[Worker] Could not expire suite handoff values:', error));
    void cleanupExpiredVisualCaptures().catch(()=>undefined);void expireBrowserFileFixtures().catch(()=>undefined);void expireBrowserObservations().catch(()=>undefined);
  }, 10 * 60 * 1000);
  suiteRunCleanupTimer.unref();

  testWorker = new Worker<TestJobData>('test-runs', runTest, {
    connection: redis,
    prefix: testQueuePrefix,
    concurrency: getTestWorkerConcurrency()
  });

  testWorker.on('completed', (job) => {
    console.log(`[Worker] Job ${job.id} completed`);
  });

  testWorker.on('failed', (job, err) => {
    console.error(`[Worker] Job ${job?.id} failed:`, err.message);
  });
}

export async function stopTestWorker() {
  if (!testWorker) return;
  if (suiteRunCleanupTimer) clearInterval(suiteRunCleanupTimer);
  suiteRunCleanupTimer = null;
  await testWorker.close();
  testWorker = null;
  started = false;
}
