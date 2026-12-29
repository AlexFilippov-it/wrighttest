import {test} from 'node:test';import assert from 'node:assert/strict';
import {closeIsolationContacts,createIsolationGuardPoll,IsolatedBrowserLaunchError,mayReleaseIsolationLease,verifiedLaunchCleanup} from '../src/services/isolated-browser-lifecycle';

test('launch cleanup cannot release a project fence without both potentially-owned peer ACKs',async()=>{
 const calls:string[]=[];const peer=(name:string,mayOwnJob:boolean,ack=true)=>({mayOwnJob,disconnect:()=>{calls.push(name+' disconnect');},acknowledgedClose:async()=>{calls.push(name+' ack');if(!ack)throw Error('missing ACK');}});
 assert.equal(await closeIsolationContacts([peer('gateway',true),peer('controller',true,false)]),false);assert.deepEqual(calls,['gateway ack','controller ack']);
 assert.equal(await closeIsolationContacts([peer('pre-auth',false,false),peer('gateway',true)]),true);assert.deepEqual(calls.slice(2),['pre-auth disconnect','gateway ack']);
 const base={runtimeCreated:false,runtimeClosed:false,launchAttempted:true,launchCleanupVerified:false};assert.equal(mayReleaseIsolationLease(base),false);assert.equal(mayReleaseIsolationLease({...base,launchCleanupVerified:true}),true);assert.equal(mayReleaseIsolationLease({...base,launchAttempted:false}),true);assert.equal(mayReleaseIsolationLease({...base,runtimeCreated:true,launchCleanupVerified:true}),false);assert.equal(mayReleaseIsolationLease({...base,runtimeCreated:true,runtimeClosed:true}),true);
 assert.equal(verifiedLaunchCleanup(new Error('generic launch error')),false);assert.equal(verifiedLaunchCleanup(new IsolatedBrowserLaunchError('BROWSER_LEASE',false)),false);assert.equal(verifiedLaunchCleanup(new IsolatedBrowserLaunchError('POLICY',true)),true);
});
test('in-flight authorization check settling after cleanup starts cannot abort verified close',async()=>{
 let resolve:(value:boolean)=>void=()=>{};let reject:(error:Error)=>void=()=>{};const stopped:string[]=[];
 const current=new Promise<boolean>((ok,no)=>{resolve=ok;reject=no;});let checks=0;
 const poll=createIsolationGuardPoll(()=>{checks++;return current;},reason=>{stopped.push(reason);},()=>false);
 const running=poll.tick();await poll.tick();assert.equal(checks,1);poll.finish();resolve(false);await running;await poll.tick();assert.deepEqual(stopped,[]);assert.equal(checks,1);
 const other=new Promise<boolean>((_,no)=>{reject=no;});const second=createIsolationGuardPoll(()=>other,reason=>{stopped.push(reason);},()=>false);const pending=second.tick();second.finish();reject(Error('transient guard error'));await pending;assert.deepEqual(stopped,[]);
});
test('active authorization change or unavailable check still aborts fail-closed',async()=>{
 const reasons:string[]=[];const stop=(reason:string)=>{reasons.push(reason);};const revoked=createIsolationGuardPoll(async()=>false,stop,()=>false);await revoked.tick();const unavailable=createIsolationGuardPoll(async()=>{throw Error('DB unavailable');},stop,()=>false);await unavailable.tick();assert.deepEqual(reasons,['AUTHORITY_CHANGED','AUTHORITY_UNAVAILABLE']);
});
