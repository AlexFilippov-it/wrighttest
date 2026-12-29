'use strict';
// Acceptance fixture only: fixed synthetic content, no outbound connection or runtime filesystem writes.
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const SPEC = fs.readFileSync(path.join(__dirname, 'specification.txt'));
const HASH = crypto.createHash('sha256').update(SPEC).digest('hex');
const FILE_NAME = 'specification.txt';
const MAX_UPLOAD_WIRE = 8192; // bounded multipart envelope, exactly one known asset
const MAX_FILE = 4096;
const MAX_COUNTER = Number.MAX_SAFE_INTEGER;
function counts(){return {product:0,uploadPage:0,uploadAttempt:0,uploadAccepted:0,uploadRejected:0,download:0,downloadCompleted:0,downloadAborted:0,slowDownload:0,dangerousDownload:0,apiRead:0,wrongRoute:0,controlRejected:0};}
const defaults={changedCss:false,missingLabel:false,timestamp:1,privateCanary:false};
const validState=(s)=>s&&typeof s==='object'&&!Array.isArray(s)&&Object.keys(s).length===4&&
 typeof s.changedCss==='boolean'&&typeof s.missingLabel==='boolean'&&Number.isSafeInteger(s.timestamp)&&s.timestamp>=1&&s.timestamp<=999999&&typeof s.privateCanary==='boolean';
const esc=(x)=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function readBounded(req,max){
 return new Promise((resolve,reject)=>{
  let size=0,ended=false;const chunks=[];
  const fail=()=>{if(!ended){ended=true;reject(Error('body rejected'));}};
  req.on('data',chunk=>{if(ended)return;size+=chunk.length;if(size>max){fail();return;}chunks.push(chunk);});
  req.on('end',()=>{if(!ended){ended=true;resolve(Buffer.concat(chunks,size));}});
  req.on('aborted',fail);req.on('error',fail);
 });
}
function parseUpload(bytes,type){
 const match=/^multipart\/form-data;\s*boundary=(?:"([A-Za-z0-9'()+_,.\/:=?-]{1,70})"|([A-Za-z0-9'()+_,.\/:=?-]{1,70}))$/i.exec(type);
 if(!match)return false;
 const boundary=Buffer.from('--'+(match[1]||match[2]));
 const prefix=Buffer.concat([boundary,Buffer.from('\r\n')]);
 const suffix=Buffer.concat([Buffer.from('\r\n'),boundary,Buffer.from('--\r\n')]);
 if(!bytes.subarray(0,prefix.length).equals(prefix)||!bytes.subarray(-suffix.length).equals(suffix))return false;
 const split=bytes.indexOf('\r\n\r\n',prefix.length);
 if(split<0||split-prefix.length>512)return false;
 const headers=bytes.subarray(prefix.length,split).toString('ascii').split('\r\n');
 if(headers.length!==2||!headers.includes('Content-Disposition: form-data; name="specification"; filename="specification.txt"')||!headers.includes('Content-Type: text/plain'))return false;
 const payload=bytes.subarray(split+4,-suffix.length);
 return payload.length<=MAX_FILE&&payload.equals(SPEC);
}
const style=(changed)=>`
*{box-sizing:border-box}body{margin:0;background:#f4f6fa;color:#17233a;font:16px/1.5 Arial,sans-serif}
main{width:min(90%,800px);margin:40px auto}h1{font-size:32px;margin:0 0 16px}h2{font-size:25px;margin:0 0 12px}
article,section{background:#fff;border:2px solid #253b5a;border-radius:12px;padding:24px;margin:20px 0}
#product-details{background:${changed?'#dcebd8':'#fff'};border-color:${changed?'#35634a':'#253b5a'}}
.price{font-weight:normal;font-size:18px;margin:12px 0}.timestamp{display:block;width:230px;height:26px;white-space:nowrap;overflow:hidden;font-variant-numeric:tabular-nums}
a,button{display:inline-block;background:#174d8d;color:white;padding:10px 18px;font:inherit;font-weight:bold;border:0;border-radius:6px;cursor:pointer;text-decoration:none}
a:focus,button:focus,input:focus{outline:3px solid #a34a00;outline-offset:3px}input{display:block;padding:8px;margin:6px 0 16px;width:min(100%,400px);font:inherit;color:#17233a;border:2px solid #465d79;border-radius:4px}label{font-weight:bold}
`;
const shell=(title,body,changed=false)=>`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${style(changed)}</style></head><body><main>${body}</main></body></html>`;
function createFixture({controlToken,canary=''}){
 if(typeof controlToken!=='string'||controlToken.length<32||controlToken.length>128||!/[A-Za-z0-9]/.test(controlToken))throw Error('control token required');
 if(canary&&(canary.length<16||canary.length>128||!/^[A-Za-z0-9_-]+$/.test(canary)))throw Error('invalid synthetic canary');
 let state={...defaults},counter=counts(),activeSlow=0;
 function inc(key){counter[key]=Math.min(MAX_COUNTER,counter[key]+1);}
 function headers(res,code,type='text/plain; charset=utf-8',extra={}){res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",...extra});}
 function reply(res,code,body,type='text/plain; charset=utf-8',extra={}){headers(res,code,type,extra);res.end(body);}
 function json(res,code,data){reply(res,code,JSON.stringify(data),'application/json');}
 function html(res,code,body){reply(res,code,body,'text/html; charset=utf-8');}
 function auth(req){const wanted=Buffer.from('Bearer '+controlToken),actual=Buffer.from(req.headers.authorization||'');return wanted.length===actual.length&&crypto.timingSafeEqual(wanted,actual);}
 async function control(req,res){
  if(!['127.0.0.1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||req.headers.host!=='127.0.0.1:8081'||!auth(req)){inc('controlRejected');return reply(res,403,'denied');}
  if(req.method==='GET'&&req.url==='/fixture-control/state')return json(res,200,{state,counters:{...counter},activeSlow,fixture:{name:FILE_NAME,size:SPEC.length,sha256:HASH}});
  if(req.method==='POST'&&req.url==='/fixture-control/state'){
   try{const data=JSON.parse((await readBounded(req,2048)).toString('utf8'));if(!validState(data))return reply(res,400,'invalid state');state={...data};return json(res,200,{state});}catch{return reply(res,400,'invalid state');}
  }
  if(req.method==='POST'&&req.url==='/fixture-control/reset'&&req.headers['content-length']==='0'){
   if(activeSlow)return reply(res,409,'active download');state={...defaults};counter=counts();return json(res,200,{state});
  }
  return reply(res,404,'not found');
 }
 function product(req,res,privateMode){
  inc('product');
  // Deterministic changing timestamp is controlled by the local-only test operator, not wall-clock seconds.
  const digits=String(state.timestamp).padStart(6,'0');
  const label=state.missingLabel?'':'<label for="product-note">Product note</label>';
  const protectedText=privateMode&&state.privateCanary?'<p id="private-fixture-canary">'+esc(canary)+'</p>':'';
  return html(res,200,shell('Sample lamp',`<h1 id="product-heading">Sample lamp</h1><article id="product-details" aria-label="Product details">
   <h2>Product details</h2><p>SKU: lamp-001</p><p class="price">Price: <strong>3200 RUB</strong></p>
   <span id="product-timestamp" class="timestamp">Updated: 2026-12-29 #${digits}</span>
   ${label}<input id="product-note" type="text">
   <a id="download-specification" href="/download/specification" download="specification.txt">Download specification</a>${protectedText}
   </article><p><a id="upload-page" href="/upload">Open upload form</a></p>`,state.changedCss));
 }
 async function upload(req,res){
  inc('uploadAttempt');
  let ok=false;
  try{
   const hint=Number(req.headers['content-length']);if(!Number.isSafeInteger(hint)||hint<=0||hint>MAX_UPLOAD_WIRE){req.resume();throw Error('size');}
   ok=parseUpload(await readBounded(req,MAX_UPLOAD_WIRE),String(req.headers['content-type']||''));
  }catch{}
  inc(ok?'uploadAccepted':'uploadRejected');
  return html(res,ok?200:400,shell(ok?'Upload accepted':'Upload rejected',ok?`<h1 id="upload-result">Specification accepted</h1><p id="upload-file-name">${FILE_NAME}</p><p id="upload-file-size">${SPEC.length} bytes</p><p id="upload-file-hash">${HASH}</p>`:'<h1 id="upload-result">Specification rejected</h1>'));
 }
 function download(req,res,kind){
  inc('download');if(kind==='slow')inc('slowDownload');if(kind==='dangerous')inc('dangerousDownload');
  if(kind==='slow'&&activeSlow>=2)return reply(res,429,'busy');
  const filename=kind==='dangerous'?'../specification.txt':FILE_NAME;
  const fileHeaders={'Content-Disposition':`attachment; filename="${filename}"`,'Content-Length':String(SPEC.length)};
  if(kind==='slow'){
   activeSlow++;
   headers(res,200,'text/plain',fileHeaders);res.flushHeaders();res.write(SPEC.subarray(0,1));
   let ended=false;const finish=()=>{if(ended)return;ended=true;clearTimeout(timer);activeSlow--;inc(res.writableFinished?'downloadCompleted':'downloadAborted');};
   const timer=setTimeout(()=>res.end(SPEC.subarray(1)),12000);
   res.on('finish',finish);res.on('close',finish);return;
  }
  let ended=false;const finish=()=>{if(ended)return;ended=true;inc(res.writableFinished?'downloadCompleted':'downloadAborted');};res.on('finish',finish);res.on('close',finish);
  return reply(res,200,SPEC,'text/plain',fileHeaders);
 }
 async function web(req,res,privateMode=false){
  if(req.method==='GET'&&req.url==='/health')return reply(res,200,'ok');
  if(req.method==='GET'&&(req.url==='/'||req.url==='/product'))return product(req,res,privateMode);
  if(req.method==='GET'&&req.url==='/upload'){inc('uploadPage');return html(res,200,shell('Upload specification','<h1>Upload specification</h1><section><form action="/upload" method="POST" enctype="multipart/form-data"><label for="specification-file">Specification file</label><input id="specification-file" name="specification" type="file" accept="text/plain" required><button id="submit-specification" type="submit">Upload specification</button></form></section>'));}
  if(req.method==='POST'&&req.url==='/upload')return upload(req,res);
  if(req.method==='GET'&&req.url==='/download/specification')return download(req,res,'normal');
  if(req.method==='GET'&&req.url==='/download/slow')return download(req,res,'slow');
  if(req.method==='GET'&&req.url==='/download/dangerous')return download(req,res,'dangerous');
  if(req.method==='GET'&&req.url==='/download-cases')return html(res,200,shell('Download cases','<h1>Download cases</h1><section><a id="slow-download" href="/download/slow">Download slow specification</a> <a id="dangerous-download" href="/download/dangerous">Download unsafe filename</a></section>'));
  if(req.method==='GET'&&req.url==='/api/product'){inc('apiRead');return json(res,200,{id:'lamp-001',name:'Sample lamp',price:3200,currency:'RUB'});}
  inc('wrongRoute');return reply(res,404,'not found');
 }
 return {web,control};
}
function bind(server,host,port){server.requestTimeout=15000;server.headersTimeout=5000;server.keepAliveTimeout=2000;server.maxHeadersCount=32;server.maxConnections=32;server.listen(port,host);return server;}
if(require.main===module){
 const opts={controlToken:process.env.WT_V080_FIXTURE_CONTROL,canary:process.env.WT_V080_FIXTURE_CANARY||''};
 const app=createFixture(opts);
 const httpHost=process.env.FIXTURE_HTTP_HOST||'10.208.80.3',httpsHost=process.env.FIXTURE_HTTPS_HOST||'10.208.81.3';
 if(httpHost!=='10.208.80.3'||httpsHost!=='10.208.81.3')throw Error('exact fixture network required');
 const tls=process.env.FIXTURE_TLS_DIR||'/fixture-tls';
 const servers=[bind(http.createServer({maxHeaderSize:8192},(q,s)=>app.web(q,s)),httpHost,8080),bind(https.createServer({key:fs.readFileSync(path.join(tls,'server.key')),cert:fs.readFileSync(path.join(tls,'server.pem')),maxHeaderSize:8192},(q,s)=>app.web(q,s,true)),httpsHost,8443),bind(http.createServer({maxHeaderSize:4096},app.control),'127.0.0.1',8081)];
 const close=()=>{for(const srv of servers){srv.close();srv.closeAllConnections();}setTimeout(()=>process.exit(0),100).unref();};process.on('SIGTERM',close);process.on('SIGINT',close);
}
module.exports={createFixture,parseUpload,SPEC,HASH};
