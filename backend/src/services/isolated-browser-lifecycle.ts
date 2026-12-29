/** Safe lifecycle metadata only. Never include a target, socket name, token,
 * provider error text, or browser data in this contract. */
export type IsolatedLaunchStage='UNAVAILABLE'|'POLICY'|'CONTROLLER_CONNECT'|'GATEWAY_CONNECT'|'GATEWAY_LEASE'|'BROWSER_LEASE'|'PLAYWRIGHT_CONNECT'|'HOST_RUNTIME';
export class IsolatedBrowserLaunchError extends Error {
 readonly code='ISOLATED_BROWSER_LAUNCH_FAILED';
 constructor(readonly stage:IsolatedLaunchStage,readonly cleanupVerified:boolean){super('Isolated Browser runtime unavailable or denied; no fallback is permitted.');}
}
export function verifiedLaunchCleanup(error:unknown){return error instanceof IsolatedBrowserLaunchError&&error.cleanupVerified;}
/** An ACK is mandatory once the respective peer might have accepted a job.
 * Merely opening/challenging a socket cannot start a job. */
export async function closeIsolationContacts(contacts:Array<{mayOwnJob:boolean;disconnect:()=>void;acknowledgedClose:()=>Promise<void>}>){
 const outcomes=await Promise.allSettled(contacts.map(async c=>{if(c.mayOwnJob)await c.acknowledgedClose();else c.disconnect();}));
 return outcomes.every(o=>o.status==='fulfilled');
}
export function mayReleaseIsolationLease(input:{runtimeCreated:boolean;runtimeClosed:boolean;launchAttempted:boolean;launchCleanupVerified:boolean}){
 return input.runtimeCreated?input.runtimeClosed:!input.launchAttempted||input.launchCleanupVerified;
}
/** One bounded authorization poll in flight. Once cleanup starts, a late
 * resolution/rejection must not abort an already finishing runtime. A poll
 * failure while the run is active remains fail-closed. */
export function createIsolationGuardPoll(check:()=>Promise<boolean>,stop:(reason:'AUTHORITY_CHANGED'|'AUTHORITY_UNAVAILABLE')=>void,aborted:()=>boolean){
 let finishing=false,busy=false;
 return {
  async tick(){if(finishing||busy||aborted())return;busy=true;
   try{const current=await check();if(!current&&!finishing&&!aborted())stop('AUTHORITY_CHANGED');}
   catch{if(!finishing&&!aborted())stop('AUTHORITY_UNAVAILABLE');}
   finally{busy=false;}
  },
  finish(){finishing=true;}
 };
}
