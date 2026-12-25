'use strict';
// Docker exec stdio relay; no container port published on the host. This
// is an operator-only control channel to the ephemeral loopback PW server.
const net=require('node:net');
const port=Number(process.argv[2]);
if(!Number.isSafeInteger(port)||port<1||port>65535)process.exit(1);
const socket=net.connect(port,'127.0.0.1',()=>{process.stdin.pipe(socket);socket.pipe(process.stdout);});
socket.on('error',()=>process.exit(1));
socket.on('close',()=>process.exit(0));
process.stdin.once('end',()=>socket.end());
