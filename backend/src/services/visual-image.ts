import {Worker} from 'node:worker_threads';
import path from 'node:path';
import {visualFail} from './visual-types';
export const MAX_IMAGE_BYTES=4*1024*1024;
export const MAX_WIDTH=1920,MAX_HEIGHT=1080;
export function visualPngDimensions(data:Buffer){
 if(data.length<33||data.length>MAX_IMAGE_BYTES||data.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||data.toString('ascii',12,16)!=='IHDR'||data.readUInt32BE(8)!==13)visualFail(422,'VISUAL_IMAGE_INVALID');
 // Playwright and our diff encoder produce non-interlaced 8-bit RGB/RGBA PNG.
 // Reject interlaced PNG before pngjs can take its unbounded inflate path.
 if(data[24]!==8||![2,6].includes(data[25])||data[26]!==0||data[27]!==0||data[28]!==0)visualFail(422,'VISUAL_IMAGE_FORMAT');
 const width=data.readUInt32BE(16),height=data.readUInt32BE(20);if(!width||!height||width>MAX_WIDTH||height>MAX_HEIGHT)visualFail(422,'VISUAL_IMAGE_LIMIT');return {width,height};
}
type Output={width:number;height:number;diffPixels?:number;diff?:Buffer};
export async function compareVisualPng(actual:Buffer,baseline?:Buffer,pixelThreshold=.1):Promise<Output>{
 const dims=visualPngDimensions(actual);if(baseline){const b=visualPngDimensions(baseline);if(dims.width!==b.width||dims.height!==b.height)visualFail(409,'VISUAL_PROFILE_MISMATCH');}
 if(!Number.isFinite(pixelThreshold)||pixelThreshold<0||pixelThreshold>1)visualFail(400,'VISUAL_THRESHOLD_INVALID');
 return new Promise<Output>((resolve,reject)=>{
  const worker=new Worker(path.join(__dirname,'visual-image-worker.cjs'),{workerData:{actual,baseline,pixelThreshold},resourceLimits:{maxOldGenerationSizeMb:64,maxYoungGenerationSizeMb:16,stackSizeMb:4}});let settled=false;
  const finish=(error?:unknown,result?:Output)=>{if(settled)return;settled=true;clearTimeout(timer);void worker.terminate().catch(()=>{});if(error)reject(error);else resolve(result!);};
  const timer=setTimeout(()=>finish(new Error('VISUAL_COMPARE_TIMEOUT')),3000);timer.unref();
  worker.once('error',()=>finish(new Error('VISUAL_COMPARE_ERROR')));worker.once('exit',()=>finish(new Error('VISUAL_COMPARE_ERROR')));
  worker.once('message',message=>{if(!message||message.error||message.mismatch||message.width!==dims.width||message.height!==dims.height)return finish(new Error('VISUAL_COMPARE_ERROR'));
   if(!baseline)return finish(undefined,dims);
   const diff=Buffer.from(message.diff??[]);try{const d=visualPngDimensions(diff);if(d.width!==dims.width||d.height!==dims.height||!Number.isInteger(message.diffPixels)||message.diffPixels<0||message.diffPixels>dims.width*dims.height)throw Error();}catch{return finish(new Error('VISUAL_COMPARE_ERROR'));}
   finish(undefined,{...dims,diffPixels:message.diffPixels,diff});
  });
 });
}
