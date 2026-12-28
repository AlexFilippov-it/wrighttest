
import {z} from 'zod';
import type {Prisma} from '@prisma/client';
import prisma from '../prisma';
import {requireProjectRole} from '../utils/project-access';
const validName=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/);
const deny=()=>Object.assign(new Error('Database binding not available in selected environment.'),{statusCode:403});
export async function resolveLogicalDatabaseBindings<T>(tx:Prisma.TransactionClient,projectId:string,environmentId:string|null|undefined,steps:T[]){
 const names=[...new Set(steps.flatMap(s=>s&&typeof s==='object'&&'databaseConnectionName' in s&&typeof s.databaseConnectionName==='string'?[s.databaseConnectionName]:[]))];
 if(!names.length)return {steps,bindings:[]};
 if(!environmentId||!await tx.environment.findFirst({where:{id:environmentId,projectId},select:{id:true}}))throw deny();
 const bindings=await tx.environmentDatabaseBinding.findMany({where:{projectId,environmentId,logicalName:{in:names}},include:{connection:{select:{id:true,projectId:true,accessMode:true,updatedAt:true}}},orderBy:{logicalName:'asc'}});
 if(bindings.length!==names.length||bindings.some(b=>b.connection.projectId!==projectId))throw deny();
 const rewritten=steps.map(s=>{
   if(!s||typeof s!=='object'||!('databaseConnectionName'in s))return s;
   const obj=s as Record<string,unknown>,{databaseConnectionName,...rest}=obj;
   if(rest.databaseConnectionId||!validName.safeParse(databaseConnectionName).success)throw deny();
   const binding=bindings.find(b=>b.logicalName===databaseConnectionName);if(!binding)throw deny();
   return {...rest,databaseConnectionId:binding.connectionId} as T;
 });
 return {steps:rewritten,bindings:bindings.map(b=>({logicalName:b.logicalName,connectionId:b.connectionId,updatedAt:b.updatedAt,connectionUpdatedAt:b.connection.updatedAt}))};
}
export async function listDatabaseBindings(projectId:string,environmentId:string,actor:string){
 await requireProjectRole(projectId,actor,['OWNER','EDITOR','VIEWER']);
 if(!await prisma.environment.findFirst({where:{id:environmentId,projectId},select:{id:true}}))throw deny();
 return prisma.environmentDatabaseBinding.findMany({where:{projectId,environmentId},select:{logicalName:true,connectionId:true,updatedAt:true},orderBy:{logicalName:'asc'}});
}
export async function saveDatabaseBinding(projectId:string,environmentId:string,actor:string,input:unknown){
 const data=z.strictObject({logicalName:validName,connectionId:z.string().min(1).max(128)}).parse(input);
 await requireProjectRole(projectId,actor,['OWNER']);
 return prisma.$transaction(async tx=>{
  await requireProjectRole(projectId,actor,['OWNER'],tx);
  if(!await tx.environment.findFirst({where:{id:environmentId,projectId},select:{id:true}})||!await tx.databaseConnection.findFirst({where:{id:data.connectionId,projectId},select:{id:true}}))throw deny();
  const binding=await tx.environmentDatabaseBinding.upsert({where:{projectId_environmentId_logicalName:{projectId,environmentId,logicalName:data.logicalName}},create:{projectId,environmentId,...data},update:{connectionId:data.connectionId}});
  await tx.executionAudit.create({data:{projectId,actorId:actor,action:'DATABASE_BINDING_UPDATED',targetId:environmentId}});
  return binding;
 });
}
