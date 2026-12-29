import {z} from 'zod';
import {CronExpressionParser} from 'cron-parser';
import {genericDigest} from './ai-workspace-generic-policy';

const digest=z.string().regex(/^[a-f0-9]{64}$/);
const identity=z.string().min(1).max(128);
const stamp=z.string().datetime();
const approval=z.object({version:digest,actorId:identity,sourcePlanVersion:digest,binding:digest,scopeRevision:z.number().int().positive(),
  fixtureDigest:digest,cron:z.string(),timezone:z.string(),nextRunAt:stamp,expiresAt:stamp});
export const genericScheduleActivationSchema=z.discriminatedUnion('state',[
  z.strictObject({kind:z.literal('GENERIC_ONESHOT'),state:z.literal('DRAFT')}),
  approval.extend({kind:z.literal('GENERIC_ONESHOT'),state:z.literal('ARMED')}).strict(),
  approval.extend({kind:z.literal('GENERIC_ONESHOT'),state:z.literal('CONSUMED'),childTaskId:identity,consumedAt:stamp}).strict(),
  z.strictObject({kind:z.literal('GENERIC_ONESHOT'),state:z.literal('REVOKED')})
]);
export type GenericScheduleActivation=z.infer<typeof genericScheduleActivationSchema>;
export type ArmedActivation=Extract<GenericScheduleActivation,{state:'ARMED'}>;
export function isControlledGenericSchedule(schedule:{workspaceActivation:unknown}){
  const val=schedule.workspaceActivation;
  return !!val&&typeof val==='object'&&!Array.isArray(val)&&'kind' in val&&val.kind==='GENERIC_ONESHOT';
}
export function isolatedScheduleFixture(env:NodeJS.ProcessEnv=process.env){
  if(env.NODE_ENV!=='test'||env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK!=='1'||env.WRIGHTTEST_DATABASE_TEST_MODE!=='1')return null;
  try{
    const origin=env.WRIGHTTEST_AI_WORKSPACE_SCHEDULE_ORIGIN;
    if(!origin)return null;
    const url=new URL(origin);
    if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!url.port||url.origin!==origin)return null;
    const host=env.WRIGHTTEST_AI_WORKSPACE_SCHEDULE_DB_HOST,port=Number(env.WRIGHTTEST_AI_WORKSPACE_SCHEDULE_DB_PORT),database=env.WRIGHTTEST_AI_WORKSPACE_SCHEDULE_DB_NAME;
    const db=host==='127.0.0.1'&&Number.isInteger(port)&&port>0&&port<=65535&&database&&/^[a-zA-Z0-9_-]{1,63}$/.test(database)?{host,port,database}:null;
    return {origin,db,digest:genericDigest({origin,db})};
  }catch{return null;}
}
export function nextOneShotOccurrence(cron:string,timezone:string,now:Date){
  try{
    if(cron.trim().split(/\s+/).length!==5||!timezone)return null;
    const tick=CronExpressionParser.parse(cron,{currentDate:now,tz:timezone}).next().toDate();
    const delta=tick.getTime()-now.getTime();
    if(delta<=0||delta>10*60_000)return null;
    return {nextRunAt:tick.toISOString(),expiresAt:new Date(tick.getTime()+20_000).toISOString()};
  }catch{return null;}
}
export function matchesOneShotOccurrence(activation:GenericScheduleActivation|null,scheduledAt:Date,now:Date){
  return activation?.state==='ARMED'&&scheduledAt.toISOString()===activation.nextRunAt&&now.getTime()>=scheduledAt.getTime()&&now.getTime()<=Date.parse(activation.expiresAt);
}
export const oneShotRequestKey=(scheduleId:string,occurrence:string)=>'workspace-schedule:'+scheduleId+':'+occurrence;
