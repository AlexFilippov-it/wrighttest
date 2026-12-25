import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { isApiTokenRequest } from '../utils/project-access';

// v3 ties a session-only ticket to one specific positive artifact proof.
// All pre-quarantine tickets expire at the policy boundary.
const claims = z.object({
  typ: z.literal('wrighttest-artifact'),
  version: z.literal(3),
  artifactId: z.string().uuid(),
  userId: z.string().min(1),
  projectId: z.string().min(1),
  exp: z.number().int().positive()
}).and(z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('trace'), runId: z.string().min(1) }),
  z.object({ kind: z.literal('screenshot'), runId: z.string().min(1), index: z.number().int().nonnegative() }),
  z.object({ kind: z.literal('validationTrace'), validationId: z.string().uuid() })
]));

export type ArtifactClaims = z.infer<typeof claims>;
type ArtifactIssue = { userId: string; projectId: string; artifactId: string } & (
  | { kind: 'trace'; runId: string }
  | { kind: 'screenshot'; runId: string; index: number }
  | { kind: 'validationTrace'; validationId: string }
);

export function issueArtifactUrl(fastify: FastifyInstance, req: FastifyRequest, input: ArtifactIssue) {
  const requestUser = (req.user as { userId?: string } | undefined)?.userId;
  if (!requestUser || requestUser !== input.userId || isApiTokenRequest(req)) return undefined;
  const token = fastify.jwt.sign({ ...input, typ: 'wrighttest-artifact', version: 3 }, { expiresIn: '5m' });
  return `/api/artifacts?ticket=${encodeURIComponent(token)}`;
}

export function verifyArtifactTicket(fastify: FastifyInstance, ticket?: string): ArtifactClaims | undefined {
  if (typeof ticket !== 'string' || ticket.length > 4096) return undefined;
  try {
    const parsed = claims.safeParse(fastify.jwt.verify(ticket));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
