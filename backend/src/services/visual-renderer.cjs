'use strict';
// Only the pinned bundled full Chromium renderer qualifies. No system browser,
// headless shell, other channel or unsupported host may supply this proof.
const fs=require('node:fs');const crypto=require('node:crypto');const {execFileSync}=require('node:child_process');
let cached;
async function fileHash(path){const hash=crypto.createHash('sha256');for await(const chunk of fs.createReadStream(path))hash.update(chunk);return hash.digest('hex');}
async function compute(){
 const {chromium}=require('playwright');if(process.platform!=='linux'||require('playwright/package.json').version!=='1.61.0')throw Error('renderer');
 const path=fs.realpathSync(chromium.executablePath());if(!/^\/ms-playwright\/chromium-\d+\/chrome-linux(?:64)?\/chrome$/.test(path))throw Error('renderer');
 const fonts=[...new Set(execFileSync('fc-list',['--format','%{file}\n'],{encoding:'utf8',timeout:3000,maxBuffer:512*1024}).trim().split('\n'))].sort();
 if(!fonts.length||fonts.length>2000||fonts.some(x=>!x.startsWith('/usr/share/fonts/')&&!x.startsWith('/usr/local/share/fonts/')))throw Error('renderer');
 let bytes=0;const digest=crypto.createHash('sha256');digest.update(JSON.stringify(['wrighttest-visual-renderer-v1','1.61.0',process.platform,process.arch,'chromium','en-US','UTC',await fileHash(path),fs.readFileSync('/etc/os-release','utf8')]));
 for(const font of fonts){const stat=fs.statSync(font);bytes+=stat.size;if(!stat.isFile()||bytes>1024*1024*1024)throw Error('renderer');digest.update(JSON.stringify([font,await fileHash(font)]));}
 return digest.digest('hex');
}
exports.visualRendererFingerprint=()=>cached??=(compute().catch(()=>{throw Error('VISUAL_RENDERER_UNSUPPORTED');}));
