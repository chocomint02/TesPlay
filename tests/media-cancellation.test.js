import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {requestRemote} from '../server/media.js';

test('playlist probes do not truncate manifests and pooled playback transports do not retain every past resource',async()=>{
  const {default:express}=await import('express');const {createMediaService}=await import('../server/media.js');
  let playlistRange,maxCloseListeners=0;const sockets=new Set();
  const provider=http.createServer((req,res)=>{
    if(req.url==='/playlist.m3u8'){playlistRange=req.headers.range;res.writeHead(200,{'Content-Type':'application/vnd.apple.mpegurl'});res.end('#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\n/frame.ts\n#EXT-X-ENDLIST\n');}
    else {res.writeHead(200,{'Content-Type':'video/mp2t'});res.end('segment');}
  });
  await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));const original=http.request;
  http.request=(_url,options,callback)=>original(new URL(`http://127.0.0.1:${provider.address().port}${_url.pathname}`),{...options,lookup:undefined},response=>{sockets.add(response.socket);maxCloseListeners=Math.max(maxCloseListeners,response.socket.listenerCount('close'));callback(response);});
  const service=createMediaService({getProfileId:()=> 'profile',getConnection:()=>null}),app=express();app.use((req,_res,next)=>{req.user={id:'viewer'};next();});app.get('/api/media/:token',service.handler);app.delete('/api/media/:token',service.releaseHandler);app.use((e,_req,res,_next)=>res.status(e.status||500).end());
  const viewer=app.listen(0,'127.0.0.1');await new Promise(resolve=>viewer.once('listening',resolve));const base=`http://127.0.0.1:${viewer.address().port}`,req={user:{id:'viewer'}};
  try{
    const manifest=service.register(req,null,{url:'http://203.0.113.15/playlist.m3u8',kind:'hls'});
    const probe=await fetch(base+manifest,{headers:{Range:'bytes=0-1'}});assert.equal(probe.status,200);assert.match(await probe.text(),/^#EXTM3U/);assert.equal(playlistRange,undefined);
    let latest;
    for(let i=0;i<40;i++){latest=service.register(req,null,{url:'http://203.0.113.15/frame.ts',kind:'video'});assert.equal(await(await fetch(base+latest)).text(),'segment');}
    assert.ok(sockets.size<=2,'sequential resources must reuse the provider connection');assert.ok(maxCloseListeners<=10,'reusing a socket must not accumulate cleanup listeners');
    assert.equal((await fetch(base+latest,{method:'DELETE'})).status,200);assert.equal((await fetch(base+latest)).status,404);
  }finally{http.request=original;provider.closeAllConnections();viewer.closeAllConnections();await Promise.all([new Promise(resolve=>provider.close(resolve)),new Promise(resolve=>viewer.close(resolve))]);}
});

test('unavailable artwork has a private placeholder while denied viewers and failed video streams still receive errors', async () => {
  const {default:express}=await import('express');const {createMediaService}=await import('../server/media.js');
  const ctx={getProfileId:()=> 'profile',getConnection:()=>null,
    sealMedia:value=>Buffer.from(JSON.stringify(value)).toString('base64url'),openMedia:token=>JSON.parse(Buffer.from(token,'base64url').toString())};
  const service=createMediaService(ctx),app=express();
  app.use((req,_res,next)=>{req.user={id:req.headers['x-viewer']||'viewer'};next();});app.get('/api/media/:token',service.handler);
  app.use((error,_req,res,_next)=>res.status(error.status||500).json({error:error.message}));
  const viewer=app.listen(0,'127.0.0.1');await new Promise(resolve=>viewer.once('listening',resolve));
  const req={user:{id:'viewer'}},base=`http://127.0.0.1:${viewer.address().port}`;
  const image=service.register(req,null,{url:'https://unavailable-artwork.invalid/private-fixture-token',kind:'artwork'});
  const video=service.register(req,null,{url:'https://unavailable-artwork.invalid/private-fixture-token',kind:'direct-file'});
  try {
    const response=await fetch(base+image);assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/image\/svg\+xml/);
    assert.equal(response.headers.get('x-tesplay-artwork'),'unavailable');assert.equal(response.headers.get('cache-control'),'private, max-age=300');
    assert.ok(!(await response.text()).includes('private-fixture-token'));
    assert.equal((await fetch(base+image,{headers:{'x-viewer':'another-viewer'}})).status,404);
    const failed=await fetch(base+video);assert.equal(failed.status,502);const error=await failed.text();assert.match(error,/could not be resolved/);assert.ok(!error.includes('private-fixture-token'));
  } finally {viewer.closeAllConnections();await new Promise(resolve=>viewer.close(resolve));}
});

test('provider requests close when the viewer leaves before headers or during a live response', async () => {
  const server=http.createServer((request,response)=>{
    if(request.url==='/live'){response.writeHead(200,{'Content-Type':'video/mp2t'});response.write('stream');}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const original=http.request;
  // Keep DNS/address validation intact; route the transport to this owned server.
  http.request=(_url,options,callback)=>original(new URL(`http://127.0.0.1:${server.address().port}${_url.pathname}`),{...options,agent:false,lookup:undefined},callback);
  try {
    const beforeHeaders=new AbortController();
    const pending=requestRemote('http://203.0.113.10/wait',{signal:beforeHeaders.signal});
    const rejected=assert.rejects(pending,{status:502});
    await new Promise(resolve=>setTimeout(resolve,30));beforeHeaders.abort();await rejected;
    const duringBody=new AbortController();
    const response=await requestRemote('http://203.0.113.10/live',{signal:duringBody.signal});
    const closed=new Promise(resolve=>response.once('close',resolve));
    duringBody.abort();
    let timer;
    try {await Promise.race([closed,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Live provider connection was not released')),1000);})]);}
    finally {clearTimeout(timer);}
    assert.equal(response.destroyed,true);
    const alreadyGone=new AbortController();alreadyGone.abort();
    await assert.rejects(requestRemote('http://203.0.113.10/live',{signal:alreadyGone.signal}),{name:'AbortError'});
  } finally {http.request=original;server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

test('leaving the player cancels the provider even while its response headers are pending', async () => {
  const {default:express}=await import('express');const {createMediaService}=await import('../server/media.js');
  let arrived,closed;
  const received=new Promise(resolve=>{arrived=resolve;}),released=new Promise(resolve=>{closed=resolve;});
  const provider=http.createServer(request=>{request.socket.once('close',closed);arrived();});
  await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));const original=http.request;
  http.request=(_url,options,callback)=>original(new URL(`http://127.0.0.1:${provider.address().port}/wait`),{...options,agent:false,lookup:undefined},callback);
  const service=createMediaService({getProfileId:()=> 'profile',getConnection:()=>null});const app=express();
  app.use((request,_response,next)=>{request.user={id:'viewer'};next();});app.get('/api/media/:token',service.handler);app.use((_error,_request,response,_next)=>{if(!response.destroyed)response.sendStatus(502);});
  const viewer=app.listen(0,'127.0.0.1');await new Promise(resolve=>viewer.once('listening',resolve));
  const ticket=service.register({user:{id:'viewer'}},null,{url:'http://203.0.113.10/wait'});
  const controller=new AbortController();let timer;
  try {
    const pending=fetch(`http://127.0.0.1:${viewer.address().port}${ticket}`,{signal:controller.signal});const cancelled=assert.rejects(pending,{name:'AbortError'});
    await received;controller.abort();await cancelled;
    await Promise.race([released,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Abandoned viewer kept the IPTV provider request open')),1000);})]);
  } finally {clearTimeout(timer);http.request=original;provider.closeAllConnections();viewer.closeAllConnections();await Promise.all([new Promise(resolve=>provider.close(resolve)),new Promise(resolve=>viewer.close(resolve))]);}
});


test('artwork labelled with a non-image type is served when its bytes are an image, and refused otherwise', async () => {
  const {default:express}=await import('express');const {createMediaService,artworkType}=await import('../server/media.js');
  const jpeg=Buffer.from([0xff,0xd8,0xff,0xe0,0,0x10,0x4a,0x46,0x49,0x46]);
  const provider=http.createServer((req,res)=>{
    if(req.url==='/binary.jpg'){res.writeHead(200,{'Content-Type':'binary/octet-stream'});res.end(jpeg);}
    else if(req.url==='/poster.svg'){res.writeHead(200,{'Content-Type':'image/svg+xml'});res.end('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>');}
    else {res.writeHead(200,{'Content-Type':'text/html'});res.end('<html>blocked</html>');}
  });
  await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));const original=http.request;
  http.request=(_url,options,callback)=>original(new URL(`http://127.0.0.1:${provider.address().port}${_url.pathname}`),{...options,agent:false,lookup:undefined},callback);
  const service=createMediaService({getProfileId:()=> 'profile',getConnection:()=>null}),app=express();app.use((req,_res,next)=>{req.user={id:'viewer'};next();});app.get('/api/media/:token',service.handler);app.use((e,_req,res,_next)=>res.status(e.status||500).end());
  const viewer=app.listen(0,'127.0.0.1');await new Promise(resolve=>viewer.once('listening',resolve));const base=`http://127.0.0.1:${viewer.address().port}`,req={user:{id:'viewer'}};
  try{
    const binary=await fetch(base+service.register(req,null,{url:'http://203.0.113.20/binary.jpg',kind:'artwork'}));
    assert.equal(binary.status,200);assert.equal(binary.headers.get('content-type'),'image/jpeg');assert.deepEqual(Buffer.from(await binary.arrayBuffer()),jpeg);
    const svg=await fetch(base+service.register(req,null,{url:'http://203.0.113.20/poster.svg',kind:'artwork'}));
    assert.match(svg.headers.get('content-type'),/image\/svg\+xml/);assert.match(svg.headers.get('content-security-policy'),/sandbox/);assert.equal(svg.headers.get('x-tesplay-artwork'),null);
    const html=await fetch(base+service.register(req,null,{url:'http://203.0.113.20/page',kind:'artwork'}));
    assert.equal(html.headers.get('x-tesplay-artwork'),'unavailable');
    assert.equal(artworkType(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')),'image/webp');assert.equal(artworkType(Buffer.from('<html><svg>')),null);
  }finally{http.request=original;provider.closeAllConnections();viewer.closeAllConnections();await Promise.all([new Promise(resolve=>provider.close(resolve)),new Promise(resolve=>viewer.close(resolve))]);}
});
