import type {TestRun} from '@prisma/client';
import {enqueueLegacyRunNotification} from './continuous-delivery';

/** Native completion enqueues only safe deterministic metadata. Monitor child
 * runs are suppressed here because their incident transition owns delivery. */
export async function notifyRunResult(run:TestRun){await enqueueLegacyRunNotification(run.id);}
