/** Bound only the already-sanitized planner projection, never raw project data.
 * Count bytes of the *escaped* user message as it is embedded in the transport
 * JSON. Leave independent room for the system schema and provider envelope. */
export const WORKSPACE_CONTEXT_WIRE_LIMIT=96*1024;
type Core={request:string;approvedOrigins:string[];dialogue:unknown[]};
type Inventory=Record<string,unknown[]>;
type Bag=Record<string,unknown>;
const obj=(x:unknown):x is Bag=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const bytes=(x:unknown)=>Buffer.byteLength(JSON.stringify(JSON.stringify(x)),'utf8');
function compact(group:string,x:unknown):unknown {
  if(!obj(x))return x;
  const field=group==='checks'||group==='recentRuns'?'steps':group==='suites'?'testIds':null;
  if(!field||!Array.isArray(x[field])||!x[field].length)return x;
  const {[field]:entries,...rest}=x;
  return {...rest,[field+'Count']:(entries as unknown[]).length,[field+'Omitted']:true};
}
const fields=['checks','environmentBaseUrl','suites','schedules','sharedBlocks','databaseConnections','variableNames','recentRuns','endpoints','rules'] as const;
export function boundedWorkspacePlannerContext(core:Core,inventory:Inventory):Record<string,unknown>{
  const omitted:Record<string,number>={},detailReduced:Record<string,number>={};
  const contextWindow={truncated:false,omitted,detailReduced};
  const data:Inventory={};
  const result={request:core.request,approvedOrigins:[...core.approvedOrigins],dialogue:[...core.dialogue],contextWindow} as Bag & Core;
  const groups=fields.filter(k=>Array.isArray(inventory[k]));
  for(const k of groups){data[k]=[];result[k]=data[k];}
  const limit=WORKSPACE_CONTEXT_WIRE_LIMIT;
  // Actual input is validated (2,000-character prompt, finite origins, six
  // dialogue turns). Preserve the current request; drop oldest history
  // first in the exceptional case the core alone exhausts its allowance.
  while(bytes(result)>limit-2048){
    if(result.dialogue.length){result.dialogue.shift();omitted.dialogue=(omitted.dialogue??0)+1;}
    else if(result.approvedOrigins.length){result.approvedOrigins.pop();omitted.approvedOrigins=(omitted.approvedOrigins??0)+1;}
    else throw new RangeError('Planner request exceeds its context byte budget.');
    contextWindow.truncated=true;
  }
  const refs=new Set<string>();
  for(const v of result.dialogue){
    if(!obj(v))continue;
    for(const k of ['checkId','runId','suiteId','suiteRunId','scheduleId'])if(typeof v[k]==='string')refs.add(v[k] as string);
    if(Array.isArray(v.createdCheckIds))for(const id of v.createdCheckIds)if(typeof id==='string')refs.add(id);
  }
  const queues=groups.map(k=>({k,rows:inventory[k].map((value,index)=>({value,index,ref:obj(value)&&typeof value.id==='string'&&refs.has(value.id)}))
    .sort((a,b)=>Number(b.ref)-Number(a.ref)||a.index-b.index)}));
  // Fairly allocate object identity/metadata from *each* catalog before
  // spending remaining bytes on detailed step summaries of large runs.
  let room=limit-bytes(result)-2048;
  const upgrades:{k:string;index:number;value:unknown;diff:number;ref:boolean;order:number}[]=[];
  const maxRows=Math.max(0,...queues.map(q=>q.rows.length));
  for(let i=0;i<maxRows;i++)for(const {k,rows} of queues){
    if(i>=rows.length)continue;
    const {value,ref}=rows[i],brief=compact(k,value),smallBytes=bytes(brief);
    if(smallBytes+1>room){omitted[k]=(omitted[k]??0)+1;continue;}
    const idx=data[k].push(brief)-1;room-=smallBytes+1;
    if(brief!==value){
      detailReduced[k]=(detailReduced[k]??0)+1;
      upgrades.push({k,index:idx,value,diff:Math.max(0,bytes(value)-smallBytes),ref,order:upgrades.length});
    }
  }
  for(const u of upgrades.sort((a,b)=>Number(b.ref)-Number(a.ref)||a.order-b.order)){
    if(u.diff>room)continue;
    data[u.k][u.index]=u.value;room-=u.diff;
    if(--detailReduced[u.k]===0)delete detailReduced[u.k];
  }
  contextWindow.truncated=Object.keys(omitted).length>0||Object.keys(detailReduced).length>0;
  if(bytes(result)>limit)throw new RangeError('Planner context byte budget exceeded.');
  return result;
}
