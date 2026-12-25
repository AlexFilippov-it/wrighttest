import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WrightTestApi } from './api.js';
import { registerWrightTestTools } from './tools.js';
import { registerBrowserTools } from './browser-tools.js';
import { registerSecurityReadTools } from './security-tools.js';

export type McpProfile = 'ordinary' | 'security-read';

export function resolveMcpProfile(configured: string | undefined, token: string): McpProfile {
  const securityToken = token.startsWith('wts_');
  if (configured === undefined) return securityToken ? 'security-read' : 'ordinary';
  if (configured !== 'ordinary' && configured !== 'security-read') throw new Error('Unknown MCP profile');
  if ((configured === 'security-read') !== securityToken) throw new Error('MCP token profile does not match');
  return configured;
}

export function registerProfileTools(server: McpServer, api: WrightTestApi, profile: McpProfile) {
  switch (profile) {
    case 'security-read': registerSecurityReadTools(server, api); return;
    case 'ordinary': registerWrightTestTools(server, api); registerBrowserTools(server, api); return;
    default: throw new Error('Unknown MCP profile');
  }
}
