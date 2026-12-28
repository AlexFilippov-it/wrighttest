
import test from 'node:test';
import assert from 'node:assert/strict';
import {operatorPrivateTargets,pinPrivateTarget} from '../src/services/private-execution';
import {resolveExecutionHttpAddress} from '../src/services/http-request';
test('operator private targets are exact and reject control endpoints, ranges and loopback',()=>{
  const config={web:[{origin:'http://10.77.0.2:8080',addresses:['10.77.0.2']}],sql:[{host:'db.customer.test',port:5432,addresses:['10.77.0.3']}]};
  const parsed=operatorPrivateTargets({WRIGHTTEST_PRIVATE_TARGETS:JSON.stringify(config)});
  assert.equal(parsed.web[0].origin,config.web[0].origin);
  for(const [origin,address]of [['http://127.0.0.1','127.0.0.1'],['http://169.254.169.254','169.254.169.254'],['http://10.77.0.2:2375','10.77.0.2'],['http://10.77.0.2','10.77.0.0/24'],['http://backend','10.77.0.2'],['http://10.77.0.2','::ffff:127.0.0.1']]){
    assert.throws(()=>operatorPrivateTargets({WRIGHTTEST_PRIVATE_TARGETS:JSON.stringify({web:[{origin,addresses:[address]}]})}));
  }
});
test('all DNS answers must be explicitly pinned (mixed answer, rebind, IPv4 mapped bypass denied)',async()=>{
 const lookup=(addresses:string[])=>async()=>addresses.map(address=>({address,family:address.includes(':')?6:4}));
 const pin=await pinPrivateTarget('fixture.customer.test',['10.77.0.2'],lookup(['10.77.0.2']) as never);
 assert.deepEqual(pin,{address:'10.77.0.2',family:4});
 for(const actual of [['10.77.0.3'],['10.77.0.2','1.1.1.1'],['::ffff:127.0.0.1'],['fe80::1'],['169.254.169.254']])await assert.rejects(pinPrivateTarget('fixture.customer.test',['10.77.0.2'],lookup(actual) as never));
});
test('scoped HTTP refuses legacy global private host exemptions',async()=>{
 const old=process.env.WRIGHTTEST_HTTP_ALLOWED_HOSTS;process.env.WRIGHTTEST_HTTP_ALLOWED_HOSTS='10.77.0.2';
 try{await assert.rejects(resolveExecutionHttpAddress(new URL('http://10.77.0.2:8080')));}
 finally{if(old===undefined)delete process.env.WRIGHTTEST_HTTP_ALLOWED_HOSTS;else process.env.WRIGHTTEST_HTTP_ALLOWED_HOSTS=old;}
});


import {assertPrivateWorkspaceReadOnly} from '../src/services/smart-discovery-policy';
import type {Step} from '../src/types/step';
test('approved authenticated Workspace runs only use read-only browser assertions',()=>{
 const approved=[{action:'goto',value:'https://private.example.test/'},{action:'assertVisible',selector:'role=heading'}] as Step[];
 assert.doesNotThrow(()=>assertPrivateWorkspaceReadOnly(approved));
 for(const step of [{action:'goto',value:'https://private.example.test/logout'},{action:'goto',value:'https://private.example.test/?action=delete'},{action:'click',selector:'button'},{action:'httpRequest'},{action:'executeSql'}])assert.throws(()=>assertPrivateWorkspaceReadOnly([step as Step]));
});
