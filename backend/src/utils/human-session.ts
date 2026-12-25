import type { FastifyRequest } from 'fastify';

// Trusted request-local marker, not a header or body claim. Used only after
// the central auth hook has verified a login JWT and current user identity.
const verified = new WeakSet<FastifyRequest>();

export function markHumanSession(request: FastifyRequest) {
  verified.add(request);
}

export function isVerifiedHumanSession(request: FastifyRequest) {
  return verified.has(request);
}
