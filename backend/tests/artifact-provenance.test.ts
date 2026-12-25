import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { inspectArtifact, openVerifiedArtifact, sealOrdinaryArtifact } from '../src/services/artifact-provenance';

const scope = { projectId: 'fixture-project', runId: 'fixture-run', kind: 'trace' as const, filename: 'fixture.zip' };
const sidecar = '.fixture.zip.provenance.json';

async function fixture(action: (root: string) => Promise<void>) {
  const root = await mkdtemp(path.join(tmpdir(), 'wrighttest-positive-provenance-'));
  try {
    await writeFile(path.join(root, scope.filename), 'synthetic fixture');
    await action(root);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}

test('provenance publishes once, retains ordinary artifacts, and binds filename, project, run, kind and ticket', () => fixture(async (root) => {
  assert.deepEqual(await inspectArtifact(root, scope), { status: 'quarantined' });
  assert.equal(await sealOrdinaryArtifact(root, scope), true);
  assert.equal(await sealOrdinaryArtifact(root, scope), false, 'a proof cannot be overwritten by the producer');
  const proof = await inspectArtifact(root, scope);
  assert.equal(proof.status, 'verified');
  if (proof.status !== 'verified') return;
  const opened = await openVerifiedArtifact(root, scope, proof.artifactId);
  assert.equal(opened.status, 'verified');
  if (opened.status === 'verified') {
    try {
      assert.equal(await opened.artifact.handle.readFile('utf8'), 'synthetic fixture');
    } finally {
      await opened.artifact.handle.close();
    }
  }
  assert.equal((await openVerifiedArtifact(root, scope, randomUUID())).status, 'quarantined');
  assert.equal((await inspectArtifact(root, { ...scope, projectId: 'different-project' })).status, 'quarantined');
  assert.equal((await inspectArtifact(root, { ...scope, runId: 'different-run' })).status, 'quarantined');
  assert.equal((await inspectArtifact(root, { ...scope, kind: 'screenshot', index: 0 })).status, 'quarantined');
  assert.equal((await inspectArtifact(root, { ...scope, filename: '../fixture.zip' })).status, 'quarantined');
  await writeFile(path.join(root, 'other.zip'), 'synthetic fixture');
  await writeFile(path.join(root, '.other.zip.provenance.json'), await readFile(path.join(root, sidecar)));
  assert.equal((await inspectArtifact(root, { ...scope, filename: 'other.zip' })).status, 'quarantined');
}));

test('malformed, incomplete, untrusted or oversized proofs do not expose stored files', () => fixture(async (root) => {
  assert.equal(await sealOrdinaryArtifact(root, scope), true);
  const proof = await readFile(path.join(root, sidecar));
  for (const invalid of ['{"version":', '{ "version": 1 }', proof.toString().replace('"ordinary"', '"sensitive"'), ' '.repeat(2049)]) {
    await writeFile(path.join(root, sidecar), invalid);
    assert.equal((await inspectArtifact(root, scope)).status, 'quarantined');
  }
  assert.equal(await readFile(path.join(root, scope.filename), 'utf8'), 'synthetic fixture');
}));

test('a replaced or modified artifact is quarantined and a missing proven file remains unavailable', () => fixture(async (root) => {
  assert.equal(await sealOrdinaryArtifact(root, scope), true);
  const filename = path.join(root, scope.filename);
  const retained = path.join(root, 'retained.zip');
  await rename(filename, retained);
  assert.equal((await inspectArtifact(root, scope)).status, 'missing');
  await writeFile(filename, 'synthetic fixture');
  assert.equal((await inspectArtifact(root, scope)).status, 'quarantined');
  assert.equal(await readFile(retained, 'utf8'), 'synthetic fixture');
  await unlink(path.join(root, sidecar));
  assert.equal(await sealOrdinaryArtifact(root, scope), true);
  await writeFile(filename, 'changed contents!');
  assert.equal((await inspectArtifact(root, scope)).status, 'quarantined');
}));

test('artifact and marker paths must not be symlinks, including within the storage root', () => fixture(async (root) => {
  await rename(path.join(root, scope.filename), path.join(root, 'actual.zip'));
  await symlink('actual.zip', path.join(root, scope.filename));
  assert.equal(await sealOrdinaryArtifact(root, scope), false);
  assert.equal((await inspectArtifact(root, scope)).status, 'quarantined');

  await unlink(path.join(root, scope.filename));
  await rename(path.join(root, 'actual.zip'), path.join(root, scope.filename));
  assert.equal(await sealOrdinaryArtifact(root, scope), true);
  await rename(path.join(root, sidecar), path.join(root, 'proof.json'));
  await symlink('proof.json', path.join(root, sidecar));
  assert.equal((await inspectArtifact(root, scope)).status, 'quarantined');
}));
