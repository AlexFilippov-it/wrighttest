import type { TestRun } from '../types';

// The API issues links only for individually approved artifacts. A run can
// contain approved screenshots as well as other, quarantined files.
export function artifactAvailability(run?: Pick<TestRun, 'artifactStatus' | 'traceUnavailableReason' | 'screenshotUnavailableReason' | 'trace'> | null) {
  const traceQuarantined = run?.traceUnavailableReason === 'ARTIFACT_QUARANTINED';
  return {
    hasQuarantinedArtifacts: run?.artifactStatus === 'quarantined',
    screenshotsQuarantined: run?.screenshotUnavailableReason === 'ARTIFACT_QUARANTINED',
    traceQuarantined,
    traceAvailable: Boolean(run?.trace?.available) && !traceQuarantined
  };
}
