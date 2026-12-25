import { setTimeout, clearTimeout } from 'node:timers';
import { candidateObservation, projectPassiveResponse } from './passive-response-metadata';
import type { SecurityObservationMetadata } from '../services/security-observation-schema';

const MAX_RESPONSES_PER_RUN = 50;
const MAX_PENDING = 4;
const SCOPE_READ_MS = 500;
const FLUSH_MS = 800;
const METADATA_READ_MS = 250;

export type PassiveCollectionContext = { projectId: string; environmentId: string; runId: string; checkId: string };
type Scope = { origins: string[]; revision: number; sessionCookieNames: string[] };
type RecordCandidate = PassiveCollectionContext & {
  origin: string; method: string; path: string; revision: number; observedAt: Date; metadata: SecurityObservationMetadata;
};
type Candidate = {
  url: string;
  method: string;
  // Internal response receipt time, not target-provided dates.
  observedAt: Date;
  // Read only data already available in the ordinary response event.
  metadata: (scope: { retrieveCookieHeaders: boolean }) => Metadata | Promise<Metadata>;
};
type Metadata = Omit<Parameters<typeof projectPassiveResponse>[0], 'scheme' | 'sessionCookieNames'>;
type Gate = (url: string, method: string) => boolean;
function within<T>(promise: Promise<T>, timeout: number): Promise<T | undefined> {
  let timer: number | NodeJS.Timeout;
  const deadline = new Promise<undefined>((resolve) => { timer = setTimeout(resolve, timeout); });
  return Promise.race([promise.catch(() => undefined), deadline]).finally(() => clearTimeout(timer));
}

/** Disabled by default, never opens a connection to a target, never changes
 * ordinary requests or responses. A failed or slow collector drops evidence. */
export async function createBoundedPassiveCollector(context: PassiveCollectionContext, storage: {
  getScope: () => Promise<Scope | null>;
  record: (item: RecordCandidate) => Promise<void>;
}) {
  const readScope = () => within(Promise.resolve().then(() => storage.getScope()), SCOPE_READ_MS);
  const initialScope = await readScope();
  if (!initialScope) return undefined;
  let closed = false, discard = false, accepted = 0;
  const pending = new Set<Promise<void>>();

  const mayObserve: Gate = (url, method) =>
    !closed && !discard && accepted < MAX_RESPONSES_PER_RUN && pending.size < MAX_PENDING &&
    Boolean(candidateObservation(url, method, initialScope.origins));
  const observe = (item: Candidate) => {
    if (closed || discard || accepted >= MAX_RESPONSES_PER_RUN || pending.size >= MAX_PENDING) return;
    const candidate = candidateObservation(item.url, item.method, initialScope.origins);
    if (!candidate || !(item.observedAt instanceof Date) || !Number.isFinite(item.observedAt.getTime())) return;
    const observedAt = new Date(item.observedAt.getTime());
    accepted++;
    const task = (async () => {
      const currentScope = await readScope();
      if (!currentScope || currentScope.revision !== initialScope.revision) { discard = true; return; }
      if (discard || !currentScope.origins.includes(candidate.origin)) return;
      const observed = await within(Promise.resolve().then(() => item.metadata({
        retrieveCookieHeaders: currentScope.sessionCookieNames.length > 0
      })), METADATA_READ_MS);
      if (discard || !observed) return;
      const metadata = projectPassiveResponse({
        ...observed, scheme: candidate.scheme, sessionCookieNames: currentScope.sessionCookieNames
      });
      await storage.record({
        ...context, origin: candidate.origin, method: candidate.method, path: candidate.path,
        revision: currentScope.revision, observedAt, metadata
      });
    })().catch(() => undefined);
    pending.add(task);
    void task.then(() => pending.delete(task));
  };

  return {
    observe, mayObserve,
    async finish() {
      closed = true;
      // Do not wait indefinitely in the ordinary Check for an unavailable
      // inventory service. In-flight persistence also revalidates the scope.
      await within(Promise.all([...pending]), FLUSH_MS);
      discard = true;
    }
  };
}
