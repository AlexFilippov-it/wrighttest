import { z } from 'zod';
import { CronExpressionParser } from 'cron-parser';
import { discoveryReadOnlyRequest } from './smart-discovery-policy';
import type { Step } from '../types/step';

const id=z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const intervals=[15,20,30,60,120,180,240,360,480,720,1440];
export const monitorDraftSchema=z.strictObject({name:z.string().trim().min(1).max(100).refine(x=>!/[\x00-\x1f\x7f]/.test(x)),environmentId:id,targetKind:z.enum(['check','suite']),targetId:id,intervalMinutes:z.number().int().refine(n=>intervals.includes(n)),timezone:z.string().min(1).max(100).refine(t=>{try{new Intl.DateTimeFormat('en',{timeZone:t});return true;}catch{return false;}}),failureThreshold:z.number().int().min(1).max(5).default(2),recoveryThreshold:z.number().int().min(1).max(5).default(1),destinationIds:z.array(id).max(10).default([]).refine(a=>new Set(a).size===a.length)});
export type MonitorDraft=z.infer<typeof monitorDraftSchema>;
export const monitorDestinationSchema=z.array(z.strictObject({id,revision:z.number().int().positive()})).max(10);
export type MonitorDestination=z.infer<typeof monitorDestinationSchema>[number];
export function monitorCron(n:number){if(!intervals.includes(n))throw new Error('MONITOR_INTERVAL_INVALID');return n<60?`*/${n} * * * *`:n===1440?'0 0 * * *':n===60?'0 * * * *':`0 */${n/60} * * *`;}
export function nextMonitorOccurrence(cron:string,timezone:string,from:Date){return CronExpressionParser.parse(cron,{currentDate:from,tz:timezone}).next().toDate();}
export function monitorOccurrenceValid(cron:string,timezone:string,at:Date,now:Date){return at<=now&&now.getTime()-at.getTime()<=20000&&nextMonitorOccurrence(cron,timezone,new Date(at.getTime()-1000)).getTime()===at.getTime();}
// Deliberately narrow read-only monitor authoring. An action with ambiguous
// side effects is not eligible. No recurring upload/download or clicks/submit.
const allowed=new Set(['goto','waitForSelector','wait','assertVisible','assertHidden','assertText','assertValue','assertURL','assertTitle','assertChecked','assertCount','captureValue','accessibilityAudit','compareScreenshot','httpRequest','executeSql','assertDatabaseResult']);
export function monitorReadOnlySteps(steps:readonly Step[]){return steps.length>0&&steps.every(s=>allowed.has(s.action)&&(!s.http||discoveryReadOnlyRequest(s.http.url,s.http.method))&&(s.action!=='goto'||discoveryReadOnlyRequest(s.value??'','GET')));}
export type MonitorOutcome='PASS'|'ASSERTION_FAIL'|'UNAVAILABLE'|'SKIPPED';
export type Projection={failureStreak:number;successStreak:number;state:string;incidentOpen:boolean};
// Pure transitions consume functional terminal outcomes only. An unavailable
// sample breaks streaks and does not prove outage or recovery.
export function projectMonitor(p:Projection,outcome:MonitorOutcome,failureThreshold:number,recoveryThreshold:number){
 if(outcome==='UNAVAILABLE'||outcome==='SKIPPED')return {failureStreak:0,successStreak:0,state:'UNAVAILABLE',transition:null};
 if(outcome==='ASSERTION_FAIL'){const failureStreak=Math.min(p.failureStreak+1,failureThreshold);return {failureStreak,successStreak:0,state:p.incidentOpen||failureStreak>=failureThreshold?'INCIDENT_OPEN':'DEGRADED',transition:!p.incidentOpen&&failureStreak>=failureThreshold?'OPEN' as const:null};}
 const successStreak=Math.min(p.successStreak+1,recoveryThreshold);return {failureStreak:0,successStreak,state:p.incidentOpen?(successStreak>=recoveryThreshold?'RECOVERED':'INCIDENT_OPEN'):'HEALTHY',transition:p.incidentOpen&&successStreak>=recoveryThreshold?'RECOVERY' as const:null};
}
export function plannedMonitorTicks(windows:Array<{cron:string;timezone:string;startedAt:Date;endedAt:Date|null}>,from:Date,to:Date){let total=0;for(const w of windows){const start=Math.max(from.getTime(),w.startedAt.getTime()),end=Math.min(to.getTime(),w.endedAt?.getTime()??to.getTime());if(end<=start)continue;const it=CronExpressionParser.parse(w.cron,{currentDate:new Date(start),tz:w.timezone});while(total<1500){const t=it.next().toDate().getTime();if(t>end)break;total++;}}return total;}
