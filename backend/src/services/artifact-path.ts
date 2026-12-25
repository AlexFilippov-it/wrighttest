import fs from 'node:fs/promises';
import path from 'node:path';
import { constants } from 'node:fs';

export async function resolveArtifactBasename(root: string, filename: string) {
  if (!filename || filename !== path.basename(filename) || filename.includes('\\') || filename === '.' || filename === '..') {
    throw new Error('Invalid artifact path');
  }
  return path.join(await fs.realpath(root), filename);
}

export async function resolveArtifactPath(root: string, filename: string) {
  const resolved = await resolveArtifactBasename(root, filename);
  const artifact = await openArtifact(root, filename);
  await artifact.handle.close();
  return { path: resolved, size: artifact.size };
}

export async function openArtifact(root: string, filename: string) {
  const resolved = await resolveArtifactBasename(root, filename);
  const handle = await fs.open(resolved, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat({ bigint: true });
    if (!stat.isFile() || stat.size > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Invalid artifact file');
    return { handle, size: Number(stat.size), stat };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

export function parseByteRange(header: string | undefined, size: number) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2]) || size <= 0) return false;

  let start: number;
  let end: number;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return false;
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return false;
  return { start, end: Math.min(end, size - 1) };
}
