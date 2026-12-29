import {test} from 'node:test';
import assert from 'node:assert/strict';
import {monitorCron,monitorDraftSchema,monitorOccurrenceValid,monitorReadOnlySteps,plannedMonitorTicks,projectMonitor} from '../src/services/monitor-policy';

test('monitor lifecycle thresholds, recovery, errors and skipped never prove outage/recovery',()=>{
 const zero={failureStreak:0,successStreak:0,state:'UNKNOWN',incidentOpen:false};
 const d=projectMonitor(zero,'ASSERTION_FAIL',2,1);assert.equal(d.state,'DEGRADED');assert.equal(d.transition,null);
 const open=projectMonitor({...d,incidentOpen:false},'ASSERTION_FAIL',2,1);assert.equal(open.transition,'OPEN');assert.equal(open.state,'INCIDENT_OPEN');
 const next=projectMonitor({...open,incidentOpen:true},'ASSERTION_FAIL',2,1);assert.equal(next.transition,null);
 const unavailable=projectMonitor({...next,incidentOpen:true},'UNAVAILABLE',2,1);assert.equal(unavailable.transition,null);assert.equal(unavailable.state,'UNAVAILABLE');assert.equal(unavailable.failureStreak,0);
 const recovered=projectMonitor({...unavailable,incidentOpen:true},'PASS',2,1);assert.equal(recovered.transition,'RECOVERY');assert.equal(recovered.state,'RECOVERED');assert.equal(projectMonitor({...recovered,incidentOpen:false},'PASS',2,1).transition,null);
 assert.equal(projectMonitor(zero,'SKIPPED',2,1).state,'UNAVAILABLE');assert.equal(projectMonitor({...d,incidentOpen:false},'UNAVAILABLE',2,1).transition,null);
});
test('monitor cadence is bounded, cron exact occurrence, no stale catchup and mutation GET denied',()=>{
 const basic={name:'Monitor',environmentId:'env',targetId:'check',targetKind:'check',intervalMinutes:15,timezone:'UTC',destinationIds:[]};assert(monitorDraftSchema.safeParse(basic).success);assert(!monitorDraftSchema.safeParse({...basic,intervalMinutes:1}).success);assert(!monitorDraftSchema.safeParse({...basic,timezone:'Invalid/Zone'}).success);assert(!monitorDraftSchema.safeParse({...basic,destinationIds:['a','a']}).success);
 const at=new Date('2026-12-29T08:15:00Z');assert(monitorOccurrenceValid(monitorCron(15),'UTC',at,new Date(at.getTime()+5000)));assert(!monitorOccurrenceValid(monitorCron(15),'UTC',at,new Date(at.getTime()+21000)));
 assert(monitorReadOnlySteps([{action:'goto',value:'https://fixture.test/product'},{action:'assertText',selector:'#name',expected:'lamp'}]));
 assert(!monitorReadOnlySteps([{action:'goto',value:'https://fixture.test/?add-to-cart=1'}]));assert(!monitorReadOnlySteps([{action:'goto',value:'https://fixture.test/logout'}]));assert(!monitorReadOnlySteps([{action:'click',selector:'#submit'}]));assert(!monitorReadOnlySteps([{action:'uploadFile',selector:'#file'}]));assert(!monitorReadOnlySteps([{action:'downloadAssert',selector:'#download'}]));
});
test('coverage counts only planned active windows, excludes pause and is bounded',()=>{
 const from=new Date('2026-12-29T08:00:00Z'),to=new Date('2026-12-29T09:00:00Z');const windows=[{cron:'*/15 * * * *',timezone:'UTC',startedAt:from,endedAt:new Date('2026-12-29T08:30:00Z')},{cron:'*/15 * * * *',timezone:'UTC',startedAt:new Date('2026-12-29T08:45:00Z'),endedAt:null}];assert.equal(plannedMonitorTicks(windows,from,to),3);
});
