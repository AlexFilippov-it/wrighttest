
import type {Prisma,Test} from '@prisma/client';
import {genericDigest} from './ai-workspace-generic-policy';
import {buildDataCaseSnapshot,getTestDataCases} from '../utils/test-data';

export async function nativeDefinitionBinding(tx:Prisma.TransactionClient,testId:string,projectId:string,environmentId?:string|null){
 const [test,environment,blocks,variables,connections,auth,bindings]=await Promise.all([
  tx.test.findFirst({where:{id:testId,projectId}}),
  environmentId?tx.environment.findFirst({where:{id:environmentId,projectId},select:{id:true,updatedAt:true}}):null,
  tx.sharedBlock.findMany({where:{projectId},select:{id:true,version:true,updatedAt:true},orderBy:{id:'asc'}}),
  tx.projectVariable.findMany({where:{projectId},select:{id:true,updatedAt:true},orderBy:{id:'asc'}}),
  tx.databaseConnection.findMany({where:{projectId},select:{id:true,updatedAt:true},orderBy:{id:'asc'}}),
  environmentId?tx.projectAuthState.findUnique({where:{projectId_environmentId:{projectId,environmentId}},select:{id:true,updatedAt:true}}):null,
  environmentId?tx.environmentDatabaseBinding.findMany({where:{projectId,environmentId},select:{logicalName:true,connectionId:true,updatedAt:true},orderBy:{logicalName:'asc'}}):[]
 ]);
 if(!test||environmentId&&!environment)throw new Error('Check or Environment no longer available.');
 return genericDigest({test,environment,blocks,variables,connections,auth,bindings});
}
export async function createNativeCheckRunRows(tx:Prisma.TransactionClient,test:Pick<Test,'id'|'projectId'|'testData'>,opts:{environmentId?:string|null;dataCaseIndex?:number;scheduleId?:string;executionInvocationId?:string;source?:string;fileUploadApproval?:Prisma.InputJsonValue}){
 const cases=getTestDataCases(test.testData);
 if((cases.length>0&&opts.dataCaseIndex===undefined)||(!cases.length&&opts.dataCaseIndex!==undefined))throw new Error('Select an enabled Test Data case before executing.');
 const dc=opts.dataCaseIndex===undefined?null:buildDataCaseSnapshot(test.testData,opts.dataCaseIndex);
 const definitionBinding=await nativeDefinitionBinding(tx,test.id,test.projectId,opts.environmentId);
 return tx.testRun.create({data:{testId:test.id,status:'PENDING',environmentId:opts.environmentId,scheduleId:opts.scheduleId,executionInvocationId:opts.executionInvocationId,definitionBinding,executionSource:opts.source??'UI_OR_API',...(opts.fileUploadApproval?{fileUploadApproval:opts.fileUploadApproval}:{}),...(dc?{...dc,dataCaseVariables:dc.dataCaseVariables as Prisma.InputJsonValue}:{})}});
}
