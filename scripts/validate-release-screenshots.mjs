// Offline integrity and WebP export for already-captured real AI evidence.
// This never starts a model, signs in, creates tests, or publishes assets.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const manifest=JSON.parse(await fs.readFile(path.join(root,'scripts/screenshot-manifest.json'),'utf8'));
const release=manifest.releaseScreenshots['v0.5.0'];
const dir=path.join(root,release.directory),proofPath=path.join(dir,'evidence.json');
const proof=JSON.parse(await fs.readFile(proofPath,'utf8').catch(()=>'{"screenshots":{}}'));
const report={release:'v0.5.0',captureMode:release.captureMode,modelCalls:0,viewport:release.viewport,screenshots:[],skipped:[],failed:[]};
for(const item of release.screenshots){
 const entry=proof.screenshots?.[item.id];
 if(!entry||entry.status!=='VERIFIED' || entry.synthetic!==true){report.skipped.push({id:item.id,reason:'No independently verified disposable real-app capture evidence; no simulated replacement created.'});continue;}
 try{
  const png=path.join(dir,item.file+'.png'),webp=path.join(dir,item.file+'.webp');
  const buf=await fs.readFile(png),sha=createHash('sha256').update(buf).digest('hex');
  if(buf.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||buf.readUInt32BE(16)!==release.viewport.width||buf.readUInt32BE(20)!==release.viewport.height||sha!==entry.sha256)throw Error('PNG dimensions or evidence hash mismatch');
  const result=spawnSync('cwebp',['-quiet','-q','88',png,'-o',webp],{encoding:'utf8'});
  if(result.status!==0)throw Error('cwebp encoder unavailable or conversion failed');
  const w=await fs.readFile(webp);if(w.toString('ascii',0,4)!=='RIFF'||w.toString('ascii',8,12)!=='WEBP')throw Error('Invalid WebP container');
  // cwebp outputs VP8 dimensions; use RIFF VP8/VP8X/VP8L header for verification.
  const kind=w.toString('ascii',12,16);let width,height;
  if(kind==='VP8 '){width=w.readUInt16LE(26)&0x3fff;height=w.readUInt16LE(28)&0x3fff;}
  else if(kind==='VP8X'){width=1+w.readUIntLE(24,3);height=1+w.readUIntLE(27,3);}
  else if(kind==='VP8L'){const n=w.readUInt32LE(21);width=1+(n&0x3fff);height=1+((n>>>14)&0x3fff);}
  if(width!==release.viewport.width||height!==release.viewport.height)throw Error('WebP dimensions changed');
  report.screenshots.push({id:item.id,title:item.title,png:item.file+'.png',webp:item.file+'.webp',width,height,pngSha256:sha,webpSha256:createHash('sha256').update(w).digest('hex'),pngBytes:buf.length,webpBytes:w.length});
 }catch(error){report.failed.push({id:item.id,reason:error.message});}
}
await fs.writeFile(path.join(dir,'capture-report.json'),JSON.stringify(report,null,2)+'\n');
console.log(`Release screenshot integrity: ${report.screenshots.length}/${release.screenshots.length} verified; ${report.skipped.length} skipped; ${report.failed.length} failed. No model calls or publishing.`);
if(report.screenshots.length!==release.screenshots.length)process.exitCode=1;
