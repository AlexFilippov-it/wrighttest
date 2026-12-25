'use strict';
// Inspect only the bounded initial TLS ClientHello, not encrypted HTTP
// contents. Return null while incomplete, false on malformed or mismatched
// authority, true for the exact approved SNI. Only the private fixture mode
// may accept an absent SNI for its literal IPv4 authority.
const net=require('node:net');
const MAX_HELLO=65536;
function tlsAuthority(bytes,expected,allowLiteralAbsent=false){
  if(!Buffer.isBuffer(bytes)||bytes.length>MAX_HELLO)return false;
  let offset=0;let handshake=Buffer.alloc(0);
  while(offset<bytes.length){
    if(bytes.length-offset<5)return null;
    if(bytes[offset]!==22||bytes[offset+1]!==3)return false;
    const size=bytes.readUInt16BE(offset+3);
    if(!size||size>18432)return false;
    if(bytes.length-offset<5+size)return null;
    handshake=Buffer.concat([handshake,bytes.subarray(offset+5,offset+5+size)]);
    offset+=5+size;
    if(handshake.length<4)continue;
    if(handshake[0]!==1)return false;
    const length=handshake.readUIntBE(1,3);
    if(length<35||length>MAX_HELLO-4)return false;
    if(handshake.length<4+length)continue;
    const hello=handshake.subarray(4,4+length);
    try{
      let i=34; // legacy version + random
      const skip=(n)=>{i+=n;if(i>hello.length)throw Error();};
      const read8=()=>{const n=hello.readUInt8(i);skip(1);return n;};
      const read16=()=>{const n=hello.readUInt16BE(i);skip(2);return n;};
      skip(read8()); // session ID
      skip(read16()); // cipher suites
      skip(read8()); // compression methods
      if(i===hello.length)return allowLiteralAbsent&&net.isIPv4(expected);
      const total=read16();
      if(i+total!==hello.length)throw Error();
      let name;
      while(i<hello.length){
        const type=read16(),count=read16(),end=i+count;
        if(end>hello.length||type===0xfe0d)throw Error(); // ECH could hide a different inner SNI
        if(type===0){
          if(name!==undefined||count<5)throw Error();
          const listLength=read16();
          if(i+listLength!==end||read8()!==0)throw Error();
          const strLength=read16();if(!strLength||i+strLength!==end)throw Error();
          name=hello.subarray(i,end).toString('ascii');
          if(!/^[a-zA-Z0-9.-]+$/.test(name))throw Error();
        }
        i=end;
      }
      return name===undefined?allowLiteralAbsent&&net.isIPv4(expected):name.toLowerCase()===expected.toLowerCase();
    }catch{return false;}
  }
  return null;
}
module.exports={tlsAuthority,MAX_HELLO};
