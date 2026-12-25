import {z} from 'zod';
import type {AiProvider, AiWorkspaceSession} from '@prisma/client';
const schema=z.strictObject({providerId:z.string(),providerRevision:z.number().int(),destination:z.string(),scopeRevision:z.number().int(),version:z.literal(1)});
export function workspaceConsent(provider:Pick<AiProvider,'id'|'revision'|'baseUrl'>,scopeRevision:number){return {providerId:provider.id,providerRevision:provider.revision,destination:provider.baseUrl,scopeRevision,version:1 as const};}
export function hasWorkspaceConsent(session:Pick<AiWorkspaceSession,'contextConsent'>,provider:Pick<AiProvider,'id'|'revision'|'baseUrl'>,scopeRevision:number){const parsed=schema.safeParse(session.contextConsent);return parsed.success&&parsed.data.providerId===provider.id&&parsed.data.providerRevision===provider.revision&&parsed.data.destination===provider.baseUrl&&parsed.data.scopeRevision===scopeRevision;}
