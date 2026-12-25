import test from 'node:test';
import assert from 'node:assert/strict';
import { artifactAvailability } from '../src/utils/artifact-availability';

test('quarantined trace cannot be displayed even if a stale availability flag exists', () => {
  assert.deepEqual(artifactAvailability({ artifactStatus: 'quarantined', traceUnavailableReason: 'ARTIFACT_QUARANTINED', screenshotUnavailableReason: 'ARTIFACT_QUARANTINED', trace: { available: true } }), {
    hasQuarantinedArtifacts: true, screenshotsQuarantined: true, traceQuarantined: true, traceAvailable: false
  });
});

test('mixed results keep individually approved trace available and indicate archived screenshots', () => {
  assert.deepEqual(artifactAvailability({ artifactStatus: 'quarantined', screenshotUnavailableReason: 'ARTIFACT_QUARANTINED', trace: { available: true, viewerUrl: '/api/artifacts?ticket=synthetic' } }), {
    hasQuarantinedArtifacts: true, screenshotsQuarantined: true, traceQuarantined: false, traceAvailable: true
  });
});

test('ordinary available and other unavailable states retain their existing behavior', () => {
  assert.equal(artifactAvailability({ artifactStatus: 'available', trace: { available: true } }).traceAvailable, true);
  assert.equal(artifactAvailability({ artifactStatus: 'none', traceUnavailableReason: 'NOT_RECORDED', trace: { available: false } }).traceAvailable, false);
  assert.equal(artifactAvailability({ artifactStatus: 'none', traceUnavailableReason: 'NOT_RECORDED' }).traceQuarantined, false);
  assert.equal(artifactAvailability(null).hasQuarantinedArtifacts, false);
});
