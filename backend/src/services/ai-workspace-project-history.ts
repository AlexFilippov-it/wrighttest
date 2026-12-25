import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { workspaceId, WorkspaceError } from './ai-workspace-policy';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const instant = z.string().datetime({offset:true});
const sort = z.enum(['NEWEST','OLDEST','FASTEST','SLOWEST']);
const status = z.enum(['ALL','PASSED','FAILED','PENDING','RUNNING']);
export const historyModel = z.strictObject({
  intent:z.enum(['HISTORY','CLARIFY','OTHER']),
  from:day.nullable(), through:day.nullable(), sort, status,
  limit:z.number().int().min(1).max(10000).nullable(),
  question:z.string().max(500).nullable()
});
const querySchema=z.strictObject({checkId:workspaceId,from:day.nullable(),through:day.nullable(),timeZone:z.string().min(1).max(64),sort,status,limit:z.number().int().min(1).max(10000).nullable(),asOf:instant});
export type ProjectHistoryQuery=z.infer<typeof querySchema>;
export const historyArtifactSchema=z.strictObject({kind:z.literal('RUN_HISTORY'),query:querySchema});
export const PAGE_SIZE=20;
export function isProjectHistoryRequest(prompt:string, previous=false) {
  const s=prompt.trim();
  if(/^(?:созда|добав|измен|исправ|удал|запусти|выполни|create|add|edit|delete|run |execute)/iu.test(s)&&!/^run history\b/iu.test(s))return false;
  return /(?:истори[яиюе]|предыдущ[\p{L}]* запуск|последн[\p{L}]* запуск|прош[её]л запуск|результат[\p{L}]* (?:всех |прошлых |последнего |предыдущих )?запуск|(?:покаж|вывед|найди|сколько|список|срез)[\s\S]{0,80}(?:запуск|прогон)|run history|history of (?:runs|checks)|(?:last|previous|recent) (?:check |test )?runs?|(?:show|list) (?:the )?runs)/iu.test(s)||
    (previous&&/(?:по (?:возрастанию|убыванию|датам)|сортир|за (?:сегодня|вчера|неделю|месяц)|от .* до |с .* по |только (?:успеш|неуспеш|упавш)|sort|ascending|descending|oldest|newest|yesterday|today|last week)/iu.test(s));
}
export function localHistoryDate(d:Date,timeZone:string) {
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(d);
  return ['year','month','day'].map(k=>parts.find(p=>p.type===k)!.value).join('-');
}
function validDate(value:string) {
  const d=new Date(value+'T00:00:00.000Z');
  if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==value||value.slice(0,4)<'1970')throw new WorkspaceError(400,'INVALID_RESPONSE');
  return d;
}
// First instant belonging to the calendar day in the user's IANA zone; no fixed offset/DST assumptions.
export function historyDayStart(value:string,timeZone:string) {
  const d=validDate(value).getTime();
  let lo=d-36*3600000,hi=d+36*3600000;
  while(lo<hi){const mid=Math.floor((lo+hi)/2);if(localHistoryDate(new Date(mid),timeZone)<value)lo=mid+1;else hi=mid;}
  if(localHistoryDate(new Date(lo),timeZone)!==value)throw new WorkspaceError(400,'INVALID_RESPONSE');
  return new Date(lo);
}
export function nextHistoryDay(value:string){const d=validDate(value);d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10);}
export function normalizeHistoryQuery(model:z.infer<typeof historyModel>,checkId:string,timeZone:string,now:Date):ProjectHistoryQuery {
  if(model.intent!=='HISTORY'||(model.from&&model.through&&model.from>model.through))throw new WorkspaceError(400,'INVALID_RESPONSE');
  if(model.from)historyDayStart(model.from,timeZone);if(model.through){historyDayStart(model.through,timeZone);historyDayStart(nextHistoryDay(model.through),timeZone);}
  return querySchema.parse({checkId,from:model.from,through:model.through,timeZone,sort:model.sort,status:model.status,limit:model.limit,asOf:now.toISOString()});
}
export function historyWhere(query:ProjectHistoryQuery,projectId:string):Prisma.TestRunWhereInput{
  const time:Prisma.DateTimeFilter={lte:new Date(query.asOf)};
  if(query.from)time.gte=historyDayStart(query.from,query.timeZone);
  if(query.through)time.lt=historyDayStart(nextHistoryDay(query.through),query.timeZone);
  return {testId:query.checkId,test:{projectId},startedAt:time,...(query.status==='ALL'?{}:{status:query.status})};
}
export function historyOrder(query:ProjectHistoryQuery):Prisma.TestRunOrderByWithRelationInput[]{
  if(query.sort==='FASTEST'||query.sort==='SLOWEST')return [{durationMs:{sort:query.sort==='FASTEST'?'asc':'desc',nulls:'last'}},{startedAt:'desc'},{id:'desc'}];
  const direction=query.sort==='OLDEST'?'asc':'desc';
  return [{startedAt:direction},{id:direction}];
}
export async function readProjectHistory(tx:Prisma.TransactionClient,projectId:string,query:ProjectHistoryQuery,page:number){
  const check=await tx.test.findFirst({where:{id:query.checkId,projectId},select:{id:true,name:true}});
  if(!check)throw new WorkspaceError(404,'NOT_FOUND');
  const where=historyWhere(query,projectId);
  const matched=await tx.testRun.count({where});
  const total=Math.min(matched,query.limit??matched),pages=Math.max(1,Math.ceil(total/PAGE_SIZE));
  if(!Number.isInteger(page)||page<1||page>pages)throw new WorkspaceError(400,'INVALID_INPUT');
  const skip=(page-1)*PAGE_SIZE,take=Math.min(PAGE_SIZE,total-skip);
  const rows=take?await tx.testRun.findMany({where,orderBy:historyOrder(query),skip,take,select:{id:true,status:true,startedAt:true,durationMs:true}}):[];
  return {checkId:check.id,checkName:check.name,query,page,pageSize:PAGE_SIZE,total,matched,rows:rows.map(r=>({...r,startedAt:r.startedAt.toISOString()}))};
}
export const historyModelInstruction='You interpret explicit user requests to READ run history for the selected Check only. Return intent HISTORY, CLARIFY, or OTHER. Never execute, mutate, invent run data or return IDs. If a different Check is requested or no selected Check is available, clarify. Dates from and through are inclusive local calendar dates YYYY-MM-DD or null; today/yesterday/relative dates use supplied localToday and timezone. Sort NEWEST (default), OLDEST, FASTEST, SLOWEST; status ALL unless requested. limit 10 for ordinary latest history, 1 for the last run, exact number for requested last N; null for an explicit full date/period/all matching history, which is paginated by the app. A follow-up sorting/filtering request can inherit the previous query fields if relevant. If the date is ambiguous, ask a concise question in the user language. No execution or data access occurs in this model; the application queries verified history separately.';
