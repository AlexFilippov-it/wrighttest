'use strict';
// Run only with docker compose exec on the disposable fixture container.
// The web listeners have no control route; no token is printed.
const action=process.argv[2]||'state';
const body=process.argv[3];
if(!['state','set','reset'].includes(action)||action==='set'&&!body)throw Error('usage: control.cjs state | set JSON | reset');
const token=process.env.WT_V080_FIXTURE_CONTROL;
if(!token)throw Error('fixture control unavailable');
const method=action==='state'?'GET':'POST';
const suffix=action==='reset'?'reset':'state';
const options={method,headers:{Authorization:'Bearer '+token}};
if(action==='set'){options.headers['Content-Type']='application/json';options.body=body;}
else if(action==='reset'){options.body='';}
fetch('http://127.0.0.1:8081/fixture-control/'+suffix,options).then(async r=>{
 const value=await r.text();if(!r.ok)throw Error('fixture control rejected: '+r.status);console.log(value);
}).catch(error=>{console.error(error.message);process.exitCode=1;});
