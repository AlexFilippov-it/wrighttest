import { randomUUID } from 'node:crypto';
import type { BigIntStats } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { openArtifact, resolveArtifactBasename } from './artifact-path';

export const ARTIFACT_QUARANTINED = 'ARTIFACT_QUARANTINED' as const;
const MAX_PROOF_LENGTH = 2048;

const id = z.string().min(1).max(128);
const basename = z.string().min(1).max(220);
const scopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('trace'), projectId: id, runId: id, filename: basename }).strict(),
  z.object({ kind: z.literal('screenshot'), projectId: id, runId: id, index: z.number().int().nonnegative(), filename: basename }).strict(),
  z.object({ kind: z.literal('validationTrace'), projectId: id, userId: id, validationId: z.string().uuid(), filename: basename }).strict()
]);
const statValue = z.string().regex(/^-?\d{1,32}$/);
const identitySchema = z.object({
  dev: statValue, ino: statValue, size: statValue, mtimeNs: statValue, ctimeNs: statValue
}).strict();
const proofSchema = z.object({
  version: z.literal(1),
  classification: z.literal('ordinary'),
  artifactId: z.string().uuid(),
  scope: scopeSchema,
  file: identitySchema
}).strict();

export type ArtifactScope = z.infer<typeof scopeSchema>;
type OpenArtifact = Awaited<ReturnType<typeof openArtifact>>;
type ArtifactRead =
  | { status: 'verified'; artifact: OpenArtifact; artifactId: string }
  | { status: 'quarantined' | 'missing' };

const proofName = (filename: string) => `.${filename}.provenance.json`;
export const validationArtifactFilename = (validationId: string) => `validation-${validationId}.zip`;

function scopeMatches(proof: ArtifactScope, expected: ArtifactScope) {
  if (proof.kind !== expected.kind || proof.projectId !== expected.projectId || proof.filename !== expected.filename) return false;
  if (proof.kind === 'validationTrace' && expected.kind === 'validationTrace') {
    return proof.userId === expected.userId && proof.validationId === expected.validationId;
  }
  if (proof.kind === 'screenshot' && expected.kind === 'screenshot') {
    return proof.runId === expected.runId && proof.index === expected.index;
  }
  return proof.kind === 'trace' && expected.kind === 'trace' && proof.runId === expected.runId;
}

function allowedFilename(scope: ArtifactScope) {
  if (scope.kind === 'validationTrace') return scope.filename === validationArtifactFilename(scope.validationId);
  return scope.filename.endsWith(scope.kind === 'screenshot' ? '.png' : '.zip');
}

function fileIdentity(stat: BigIntStats) {
  const { dev, ino, size, mtimeNs, ctimeNs } = stat;
  return { dev: String(dev), ino: String(ino), size: String(size), mtimeNs: String(mtimeNs), ctimeNs: String(ctimeNs) };
}

/** Internal producer only: call with a new file from this execution after
 * applying the sensitive-output policy. Publication is atomic and never
 * updates an existing proof. There is deliberately no restore operation. */
export async function sealOrdinaryArtifact(root: string, scope: ArtifactScope): Promise<boolean> {
  const validated = scopeSchema.safeParse(scope);
  if (!validated.success || !allowedFilename(scope)) return false;
  let artifact: OpenArtifact | undefined;
  let temporary: string | undefined;
  let createdTemporary = false;
  try {
    artifact = await openArtifact(root, scope.filename);
    if (artifact.size <= 0) return false;
    const target = await resolveArtifactBasename(root, proofName(scope.filename));
    temporary = path.join(path.dirname(target), `.${randomUUID()}.provenance.tmp`);
    const proof = {
      version: 1, classification: 'ordinary', artifactId: randomUUID(), scope: validated.data,
      file: fileIdentity(artifact.stat)
    };
    const pending = await fs.open(temporary, 'wx', 0o600);
    createdTemporary = true;
    try {
      await pending.writeFile(JSON.stringify(proof));
      await pending.sync();
    } finally {
      await pending.close();
    }
    await fs.link(temporary, target);
    return true;
  } catch {
    return false;
  } finally {
    if (artifact) await artifact.handle.close().catch(() => undefined);
    if (temporary && createdTemporary) await fs.unlink(temporary).catch(() => undefined);
  }
}

/** Check the descriptor that will actually be streamed, not just its path.
 * Never open a historical file when no matching positive proof exists. */
export async function openVerifiedArtifact(root: string, scope: ArtifactScope, artifactId?: string): Promise<ArtifactRead> {
  if (!scopeSchema.safeParse(scope).success || !allowedFilename(scope)) return { status: 'quarantined' };
  let marker: OpenArtifact | undefined;
  let proof: z.infer<typeof proofSchema>;
  try {
    marker = await openArtifact(root, proofName(scope.filename));
    if (marker.size < 1 || marker.size > MAX_PROOF_LENGTH) return { status: 'quarantined' };
    const data = Buffer.alloc(marker.size + 1);
    const { bytesRead } = await marker.handle.read(data, 0, data.length, 0);
    if (bytesRead !== marker.size) return { status: 'quarantined' };
    proof = proofSchema.parse(JSON.parse(data.subarray(0, bytesRead).toString('utf8')));
    if (!scopeMatches(proof.scope, scope) || (artifactId && proof.artifactId !== artifactId)) return { status: 'quarantined' };
  } catch {
    return { status: 'quarantined' };
  } finally {
    if (marker) await marker.handle.close().catch(() => undefined);
  }

  let artifact: OpenArtifact;
  try {
    artifact = await openArtifact(root, scope.filename);
  } catch (error) {
    return { status: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'quarantined' };
  }
  const actual = fileIdentity(artifact.stat);
  if (artifact.size <= 0 || !Object.keys(actual).every((key) => actual[key as keyof typeof actual] === proof.file[key as keyof typeof actual])) {
    await artifact.handle.close().catch(() => undefined);
    return { status: 'quarantined' };
  }
  return { status: 'verified', artifact, artifactId: proof.artifactId };
}

export async function inspectArtifact(root: string, scope: ArtifactScope) {
  const verified = await openVerifiedArtifact(root, scope);
  if (verified.status !== 'verified') return { status: verified.status } as const;
  await verified.artifact.handle.close().catch(() => undefined);
  return { status: 'verified', artifactId: verified.artifactId } as const;
}
