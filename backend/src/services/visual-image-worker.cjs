const {parentPort,workerData}=require('node:worker_threads');
const {PNG}=require('pngjs');
(async()=>{
 const {default:pixelmatch}=await import('pixelmatch');
 const a=PNG.sync.read(Buffer.from(workerData.actual),{checkCRC:true});
 if(!workerData.baseline){parentPort.postMessage({width:a.width,height:a.height});return;}
 const b=PNG.sync.read(Buffer.from(workerData.baseline),{checkCRC:true});
 if(a.width!==b.width||a.height!==b.height){parentPort.postMessage({mismatch:true});return;}
 const diff=workerData.metricsOnly?null:new PNG({width:a.width,height:a.height});
 const count=pixelmatch(b.data,a.data,diff?.data??null,a.width,a.height,{threshold:workerData.pixelThreshold,includeAA:true,alpha:.15,diffColor:[255,0,50]});
 parentPort.postMessage({width:a.width,height:a.height,diffPixels:count,...(diff?{diff:PNG.sync.write(diff)}:{})});
})().catch(()=>parentPort.postMessage({error:true}));
