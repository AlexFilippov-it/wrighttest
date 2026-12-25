import { createHash } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import prisma from '../prisma';
import { getProjectAccess } from '../utils/project-access';
export const SECURITY_AI_BASE='/projects/:projectId/security/environments/:environmentId/ai';
const allowedRoutes=new Set([SECURITY_AI_BASE+'/context',SECURITY_AI_BASE+'/details']);
type Scope={projectId:string;environmentId:string;userId:string;tokenId:string};
const verified=new WeakMap<FastifyRequest,Scope>();

export function verifiedSecurityReadScope(request:FastifyRequest):Scope|undefined {
  return verified.get(request);
}

export function securityTokenAllows(request:{method:string;route:string;params:unknown},scope:{projectId:string;environmentId:string}) {
  if(request.method!=='GET'||!allowedRoutes.has(request.route)||!request.params||typeof request.params!=='object')return false;
  const p=request.params as Record<string,unknown>;
  return p.projectId===scope.projectId&&p.environmentId===scope.environmentId;
}

/** Shared central authentication hook logic. Only a token verified against
 * its DB profile can create the request-local Security read marker. */
export async function authenticateApiToken(req:FastifyRequest,bearer:string):Promise<200|401|403> {
  const securityPrefix=bearer.startsWith('wts_');
  if(!securityPrefix&&!bearer.startsWith('wtm_'))return 401;
  const tokenHash=createHash('sha256').update(bearer).digest('hex');
  const now=new Date();
  const apiToken=await prisma.apiToken.findUnique({where:{tokenHash},include:{user:{select:{id:true,email:true}}}});
  if(!apiToken||apiToken.revokedAt||(apiToken.expiresAt&&apiToken.expiresAt<=now))return 401;
  let scope:Scope|undefined;
  if(apiToken.profile==='SECURITY_READ') {
    if(!securityPrefix||!apiToken.expiresAt||!apiToken.securityProjectId||!apiToken.securityEnvironmentId)return 403;
    scope={projectId:apiToken.securityProjectId,environmentId:apiToken.securityEnvironmentId,userId:apiToken.user.id,tokenId:apiToken.id};
    if(!securityTokenAllows({method:req.method,route:req.routeOptions.url??'',params:req.params},scope))return 403;
    if(!await getProjectAccess(scope.projectId,scope.userId)||!await prisma.environment.findUnique({where:{projectId_id:{projectId:scope.projectId,id:scope.environmentId}},select:{id:true}}))return 403;
  } else if(apiToken.profile!=='GENERAL'||securityPrefix||apiToken.securityProjectId||apiToken.securityEnvironmentId) return 403;
  const updated=await prisma.apiToken.updateMany({where:{
    id:apiToken.id,profile:apiToken.profile,revokedAt:null,securityProjectId:apiToken.securityProjectId,securityEnvironmentId:apiToken.securityEnvironmentId,
    OR:[{expiresAt:null},{expiresAt:{gt:now}}],
  },data:{lastUsedAt:now}});
  if(updated.count!==1)return 401;
  req.user={userId:apiToken.user.id,email:apiToken.user.email,authMethod:'apiToken'};
  if(scope)verified.set(req,scope);
  return 200;
}
