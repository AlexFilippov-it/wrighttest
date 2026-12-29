import type { FastifyRequest } from 'fastify';

const hideBearer=(value:string)=>value.replace(/wt[msc]_[A-Za-z0-9_-]{20,}/g,'[REDACTED]');

export function serializeRequestForLog(request: FastifyRequest) {
  // Fastify's default serializer logs the raw query string, including the
  // bearer ticket in artifact URLs and the nested URL in Trace Viewer.
  return {
    method: request.method,
    url: hideBearer(request.url.split(/[?#]/, 1)[0]),
    hostname: hideBearer(request.hostname),
    remoteAddress: request.ip,
    remotePort: request.socket?.remotePort
  };
}
