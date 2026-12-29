'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {SPEC,HASH,parseUpload}=require('./quality.cjs');
const boundary='wt-fixture-boundary';
const type='multipart/form-data; boundary='+boundary;
function packet(payload=SPEC,filename='specification.txt',field='specification',mime='text/plain'){
 return Buffer.concat([Buffer.from('--'+boundary+'\r\nContent-Disposition: form-data; name="'+field+'"; filename="'+filename+'"\r\nContent-Type: '+mime+'\r\n\r\n'),payload,Buffer.from('\r\n--'+boundary+'--\r\n')]);
}
test('exact static fixture bytes and known hash',()=>{
 assert.equal(SPEC.length,89);assert.equal(HASH,'101368712c577e5f03a8e68940ff76f7542bb06f522a56fd9ed2d63577798b5f');
});
test('single exact synthetic upload is accepted',()=>{
 assert.equal(parseUpload(packet(),type),true);
 assert.equal(parseUpload(packet(),'multipart/form-data; boundary="'+boundary+'"'),true);
});
test('wrong bytes, type, filename, field, size or ambiguous multipart rejected',()=>{
 for(const b of [packet(Buffer.from('not the expected content')),packet(SPEC,'../specification.txt'),packet(SPEC,'specification.txt','other'),packet(SPEC,'specification.txt','specification','application/octet-stream'),packet(Buffer.alloc(4097)),Buffer.concat([packet(),packet()]),packet().subarray(0,-2)])assert.equal(parseUpload(b,type),false);
 assert.equal(parseUpload(packet(),'application/octet-stream'),false);
});
