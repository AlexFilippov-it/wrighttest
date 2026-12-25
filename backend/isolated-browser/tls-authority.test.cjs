'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {tlsAuthority}=require('./tls-authority.cjs');
const u16=n=>{const b=Buffer.alloc(2);b.writeUInt16BE(n);return b;};
function hello(name,ech=false){
 const nameBuf=Buffer.from(name||'');
 const e=name?Buffer.concat([u16(nameBuf.length+3),Buffer.from([0]),u16(nameBuf.length),nameBuf]):null;
 const extensions=Buffer.concat([...(e?[u16(0),u16(e.length),e]:[]),...(ech?[u16(0xfe0d),u16(0)]:[])]);
 const body=Buffer.concat([Buffer.from([3,3]),Buffer.alloc(32),Buffer.from([0]),u16(2),Buffer.from([0x13,1]),Buffer.from([1,0]),u16(extensions.length),extensions]);
 const head=Buffer.alloc(4);head[0]=1;head.writeUIntBE(body.length,1,3);
 return Buffer.concat([head,body]);
}
function record(bytes){return Buffer.concat([Buffer.from([22,3,1]),u16(bytes.length),bytes]);}
test('exact fragmented ClientHello SNI passes; mismatched, absent, encrypted or malformed fails closed',()=>{
 const raw=hello('site.example.invalid');const first=record(raw.subarray(0,39)),second=record(raw.subarray(39));
 assert.equal(tlsAuthority(first,'site.example.invalid'),null);
 assert.equal(tlsAuthority(Buffer.concat([first,second]),'site.example.invalid'),true);
 assert.equal(tlsAuthority(record(raw),'other.example.invalid'),false);
 assert.equal(tlsAuthority(record(hello(undefined)),'site.example.invalid'),false);
 assert.equal(tlsAuthority(record(hello(undefined)),'172.20.1.2',true),true);
 assert.equal(tlsAuthority(record(hello('other.example.invalid')),'172.20.1.2',true),false);
 assert.equal(tlsAuthority(record(hello('site.example.invalid',true)),'site.example.invalid'),false);
 assert.equal(tlsAuthority(Buffer.from('not tls'),'site.example.invalid'),false);
 assert.equal(tlsAuthority(Buffer.alloc(65537),'site.example.invalid'),false);
});
