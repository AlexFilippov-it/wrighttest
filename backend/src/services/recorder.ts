import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import { chromium, devices, firefox, webkit } from 'playwright';
import { resolveBrowserUrl } from '../utils/runtime-url';
import { resolveDeviceConfig } from '../utils/devices';
import { deriveSelectorCandidates } from '../utils/selector-variants';
import type { Step } from '../types/step';
import type { AuthStorageState } from './auth-state-storage';

interface RecordingSession {
  id: string;
  process: ChildProcess;
  outputFile: string;
  storageFile?: string;
  projectId: string;
  userId: string;
  status: 'active' | 'stopped';
  startedAt: number;
  collecting?: boolean;
}

const sessions = new Map<string, RecordingSession>();
const RECORDING_LEASE_MS = 30 * 60 * 1000;
let startingRecording = false;

export class RecorderBusyError extends Error {}
const TMP_DIR = '/tmp/wrighttest-codegen';
const BACKEND_DIR = fs.existsSync(path.resolve(process.cwd(), 'src', 'index.ts'))
  ? process.cwd()
  : path.resolve(process.cwd(), 'backend');
const DESKTOP_DEVICE_PRESETS = new Set(['Desktop Chrome', 'Desktop Chrome HiDPI']);

function getBrowserExecutablePath(browserType: 'chromium' | 'firefox' | 'webkit') {
  switch (browserType) {
    case 'chromium':
      return chromium.executablePath();
    case 'firefox':
      return firefox.executablePath();
    case 'webkit':
      return webkit.executablePath();
    default:
      return chromium.executablePath();
  }
}

function extractStringLiteral(value: string): string | null {
  const trimmed = value.trim();
  const match = trimmed.match(/^(['"`])([\s\S]*)\1$/);
  if (!match) return null;
  return match[2]
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\\\/g, '\\');
}

function extractFirstStringArgument(argumentsText: string): string | null {
  const match = argumentsText.match(/(['"`])([\s\S]*?)\1/);
  if (!match) return null;
  return extractStringLiteral(match[0]);
}

function parseCodegenLine(trimmed: string): Step | null {
  const gotoMatch = trimmed.match(/^await\s+page\.goto\(([\s\S]+?)\);?$/);
  if (gotoMatch) {
    const url = extractFirstStringArgument(gotoMatch[1]);
    if (!url) return null;
    return { action: 'goto', value: url };
  }

  const keyboardPressMatch = trimmed.match(/^await\s+page\.keyboard\.press\((.+)\);?$/);
  if (keyboardPressMatch) {
    const key = extractFirstStringArgument(keyboardPressMatch[1]);
    if (!key) return null;
    return { action: 'keyboardPress', value: key };
  }

  const actionMatch = trimmed.match(
    /^await\s+(.+?)\.(click|fill|press|selectOption|check|uncheck)\(([\s\S]*?)\);?$/
  );
  if (!actionMatch) return null;

  const selector = actionMatch[1].replace(/\.$/, '');
  const method = actionMatch[2];
  const args = actionMatch[3].trim();

  if (method === 'click' || method === 'check' || method === 'uncheck') {
    return {
      action: 'click',
      selector,
      selectorCandidates: deriveSelectorCandidates(selector)
    };
  }

  if (method === 'fill') {
    const value = extractFirstStringArgument(args);
    if (!value) return null;
    return { action: 'fill', selector, value };
  }

  if (method === 'press') {
    const key = extractFirstStringArgument(args);
    if (!key) return null;
    return { action: 'press', selector, value: key };
  }

  if (method === 'selectOption') {
    const value = extractFirstStringArgument(args);
    if (!value) return null;
    return { action: 'selectOption', selector, value };
  }

  const expectURLMatch = trimmed.match(/^await\s+expect\(page\)\.toHaveURL\(([\s\S]+?)\);?$/);
  if (expectURLMatch) {
    const expected = extractFirstStringArgument(expectURLMatch[1]);
    if (!expected) return null;
    return { action: 'assertURL', expected };
  }

  const expectTitleMatch = trimmed.match(/^await\s+expect\(page\)\.toHaveTitle\(([\s\S]+?)\);?$/);
  if (expectTitleMatch) {
    const expected = extractFirstStringArgument(expectTitleMatch[1]);
    if (!expected) return null;
    return { action: 'assertTitle', expected };
  }

  const expectVisibleMatch = trimmed.match(/^await\s+expect\((page\..+?)\)\.toBeVisible\(([\s\S]*?)\);?$/);
  if (expectVisibleMatch) {
    return { action: 'assertVisible', selector: expectVisibleMatch[1] };
  }

  const expectHiddenMatch = trimmed.match(/^await\s+expect\((page\..+?)\)\.toBeHidden\(([\s\S]*?)\);?$/);
  if (expectHiddenMatch) {
    return { action: 'assertHidden', selector: expectHiddenMatch[1] };
  }

  const expectTextMatch = trimmed.match(/^await\s+expect\((page\..+?)\)\.toHaveText\(([\s\S]+?)\);?$/);
  if (expectTextMatch) {
    const expected = extractFirstStringArgument(expectTextMatch[2]);
    if (!expected) return null;
    return {
      action: 'assertText',
      selector: expectTextMatch[1],
      expected,
      options: { exact: true }
    };
  }

  const containTextMatch = trimmed.match(/^await\s+expect\((page\..+?)\)\.toContainText\(([\s\S]+?)\);?$/);
  if (containTextMatch) {
    const expected = extractFirstStringArgument(containTextMatch[2]);
    if (!expected) return null;
    return {
      action: 'assertText',
      selector: containTextMatch[1],
      expected,
      options: { exact: false }
    };
  }

  const valueMatch = trimmed.match(/^await\s+expect\((page\..+?)\)\.toHaveValue\(([\s\S]+?)\);?$/);
  if (valueMatch) {
    const expected = extractFirstStringArgument(valueMatch[2]);
    if (!expected) return null;
    return { action: 'assertValue', selector: valueMatch[1], expected };
  }

  const checkedMatch = trimmed.match(/^await\s+expect\((page\..+?)\)\.toBeChecked\(([\s\S]*?)\);?$/);
  if (checkedMatch) {
    return { action: 'assertChecked', selector: checkedMatch[1] };
  }

  const countMatch = trimmed.match(/^await\s+expect\((page\..+?)\)\.toHaveCount\(([\s\S]+?)\);?$/);
  if (countMatch) {
    const expected = extractFirstStringArgument(countMatch[2]) ?? countMatch[2].trim();
    if (!expected) return null;
    return { action: 'assertCount', selector: countMatch[1], expected };
  }

  return null;
}

export function parseCodegenOutput(code: string): Step[] {
  const steps: Step[] = [];

  for (const line of code.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('await ')) continue;

    const step = parseCodegenLine(trimmed);
    if (step) {
      steps.push(step);
    }
  }

  return steps;
}

async function waitForProcessExit(process: ChildProcess, timeoutMs = 5000): Promise<boolean> {
  if (process.exitCode !== null || process.signalCode !== null) return true;

  return await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      process.kill('SIGKILL');
      resolve(true);
    }, timeoutMs);

    process.once('exit', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

async function terminateProcessGroup(proc: ChildProcess): Promise<void> {
  if (!proc.pid) return;

  const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGKILL'];

  for (const signal of signals) {
    try {
      process.kill(-proc.pid, signal);
    } catch {
      try {
        proc.kill(signal);
      } catch {
        // Ignore and move on to the next signal.
      }
    }

    if (await waitForProcessExit(proc, 1500)) return;
  }
}

async function stopPriorSessions(activeSessions: RecordingSession[]) {
  await Promise.all(activeSessions.map(async (session) => {
    await terminateProcessGroup(session.process);
    await Promise.allSettled([
      fsPromises.rm(session.outputFile, { force: true }),
      session.storageFile ? fsPromises.rm(session.storageFile, { force: true }) : Promise.resolve()
    ]);
    sessions.delete(session.id);
  }));
}

async function assertRecordingBrowserAvailable(device?: string) {
  if (!device || !(device in devices)) return;

  const browserType = devices[device as keyof typeof devices].defaultBrowserType;
  if (!browserType || browserType === 'chromium') return;

  const browserPath = getBrowserExecutablePath(browserType as 'chromium' | 'firefox' | 'webkit');
  try {
    await fsPromises.access(browserPath);
  } catch {
    throw new Error(
      `Recording with "${device}" requires Playwright ${browserType}, but it is not installed on this machine. ` +
        `Run "PLAYWRIGHT_BROWSERS_PATH=0 npx playwright install ${browserType}" or choose a Chromium-based desktop preset.`
    );
  }
}

async function launchRecording(
  startUrl: string,
  device?: string,
  projectId?: string,
  userId?: string,
  storageState?: AuthStorageState
): Promise<string> {
  await fsPromises.mkdir(TMP_DIR, { recursive: true, mode: 0o700 });
  await fsPromises.chmod(TMP_DIR, 0o700);

  const id = uuidv4();
  const outputFile = path.join(TMP_DIR, `${id}.ts`);
  const storageFile = storageState ? path.join(TMP_DIR, `${id}.storage.json`) : undefined;
  const resolvedUrl = resolveBrowserUrl(startUrl);
  const env = { ...process.env };
  await assertRecordingBrowserAvailable(device);

  const isDesktopPreset = device ? DESKTOP_DEVICE_PRESETS.has(device) : false;
  const deviceArgs = device && !isDesktopPreset ? ['--device', device] : [];
  const deviceOptions = resolveDeviceConfig(device);
  const viewport = deviceOptions.viewport;
  const viewportArgs = viewport ? ['--viewport-size', `${viewport.width},${viewport.height}`] : [];
  const storageArgs = storageFile ? ['--load-storage', storageFile] : [];

  if (storageFile) {
    await fsPromises.writeFile(storageFile, JSON.stringify(storageState), {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx'
    });
  }

  const codegenArgs = [
    'playwright',
    'codegen',
    '--browser',
    'chromium',
    ...deviceArgs,
    ...viewportArgs,
    ...storageArgs,
    '--output',
    outputFile,
    resolvedUrl
  ];

  let proc: ChildProcess;
  try {
    proc = spawn('npx', codegenArgs, {
      cwd: BACKEND_DIR,
      env,
      stdio: 'pipe',
      detached: true
    });
  } catch (error) {
    if (storageFile) await fsPromises.rm(storageFile, { force: true });
    throw error;
  }

  // The recorder's CLI output can contain browser URL, login input and local paths.
  // Drain both streams without retaining or logging sensitive child output.
  proc.stdout?.resume();
  proc.stderr?.resume();

  const markStopped = () => {
    const session = sessions.get(id);
    if (session) session.status = 'stopped';
    if (storageFile) void fsPromises.rm(storageFile, { force: true }).catch(() => undefined);
  };
  proc.once('error', () => {
    console.error('[Codegen] Recorder process failed to start.');
    markStopped();
  });
  proc.once('exit', markStopped);

  sessions.set(id, {
    id,
    process: proc,
    outputFile,
    storageFile,
    projectId: projectId ?? '',
    userId: userId ?? '',
    status: 'active',
    startedAt: Date.now()
  });

  return id;
}

export async function startRecording(
  startUrl: string,
  device?: string,
  projectId?: string,
  userId?: string,
  storageState?: AuthStorageState
): Promise<string> {
  if (startingRecording) throw new RecorderBusyError('A recording is starting. Please try again.');
  startingRecording = true;
  try {
    const prior = [...sessions.values()];
    const isOwn = (session: RecordingSession) => session.userId === userId && session.projectId === projectId;
    const isExpired = (session: RecordingSession) => Date.now() - session.startedAt >= RECORDING_LEASE_MS;
    if (prior.some((session) => session.collecting ||
      (session.status === 'active' && !isOwn(session) && !isExpired(session)))) {
      throw new RecorderBusyError('Another recording is in progress.');
    }
    await stopPriorSessions(prior.filter((session) => isOwn(session) || isExpired(session)));
    return await launchRecording(startUrl, device, projectId, userId, storageState);
  } finally {
    startingRecording = false;
  }
}

export async function stopRecording(id: string): Promise<Step[]> {
  const session = sessions.get(id);
  if (!session || session.collecting) {
    throw new Error(`Session ${id} not found`);
  }

  session.collecting = true;
  session.status = 'stopped';
  await terminateProcessGroup(session.process);

  let steps: Step[] = [];
  try {
    const code = await fsPromises.readFile(session.outputFile, 'utf-8');
    steps = parseCodegenOutput(code);
  } catch {
    console.warn('[Codegen] Recorder output was unavailable.');
  } finally {
    sessions.delete(id);
    await Promise.allSettled([
      fsPromises.rm(session.outputFile, { force: true }),
      session.storageFile ? fsPromises.rm(session.storageFile, { force: true }) : Promise.resolve()
    ]);
  }

  return steps;
}

export function getRecordingStatus(id: string) {
  const session = sessions.get(id);
  if (!session) return null;

  return {
    id: session.id,
    status: session.status,
    projectId: session.projectId,
    userId: session.userId
  };
}
