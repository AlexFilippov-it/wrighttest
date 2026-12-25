import type { FastifyRequest } from 'fastify';

export function serializeRequestForLog(request: FastifyRequest) {
  // Fastify's default serializer logs the raw query string, including the
  // bearer ticket in artifact URLs and the nested URL in Trace Viewer.
  return {
    method: request.method,
    url: request.url.split(/[?#]/, 1)[0],
    hostname: request.hostname,
    remoteAddress: request.ip,
    remotePort: request.socket?.remotePort
  };
}
