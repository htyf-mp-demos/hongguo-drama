require('../node');
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');const {createRequire}=require('node:module');
const vid='7704577082471014042', identity={device_id:'123',iid:'456',cdid:'fixture'};
const model={video_id:'same-video',video_duration:60,video_list:{hd:{codec_type:'h264',vwidth:1080,vheight:1920,main_url:'https://qznovelvod.com/fixture.mp4',encrypt_info:{encrypt:false}}}};
const success={code:0,data:{'1004':{[vid]:{video_model:model}}}};
function fixture(handler){const filename=path.resolve(__dirname,'../src/app-source.js'),real=createRequire(filename),calls=[],module={exports:{}};let resets=0, registrations=0;
 vm.runInNewContext(fs.readFileSync(filename,'utf8')+'\nrequestJson = globalThis.__request;', {module,Buffer,URL,AbortSignal,AbortController,setTimeout,clearTimeout,
  __request:async(url,options,deadline,signal)=>{calls.push({path:new URL(url).pathname,host:new URL(url).hostname,signal,headers:options.headers,data:options.data});return handler(calls.length,calls.at(-1));},
  require(name){if(name==='./playback-device')return {getPlaybackDevice:async()=>{registrations++;return identity},resetPlaybackDevice:()=>{resets++}};
   if(name==='./request-delay')return {delay:async()=>{}};return real(name)},
 },{filename});return {fetch:opts=>module.exports.fetchAppPlayUrl(vid,opts),calls,resets:()=>resets,registrations:()=>registrations};}
const empty=()=>Object.assign(new Error('empty'),{code:'EMPTY_RESPONSE'});
test('official routes are ordered, signed and successful route is reused',async()=>{
 const f=fixture((_n,call)=>call.path==='/novel/player/video_model/v1/'&&call.host.includes('sinfonlinea')?success:Promise.reject(empty()));
 assert.equal((await f.fetch()).vid,vid);const paths=f.calls.map(x=>x.path);assert.deepEqual(paths.slice(0,4),['/novel/player/multi_video_model/preload/v1','/novel/player/multi_video_model/preload/v1','/reading/bookapi/video_tab/multi_video_model/v1/','/reading/bookapi/video_tab/multi_video_model/v1/']);
 const previous=f.calls.length;await f.fetch();assert.equal(f.calls[previous].path,'/novel/player/video_model/v1/');assert.equal(f.calls[previous].host,'api5-normal-sinfonlinea.fqnovel.com');assert.ok(f.calls[previous].headers['x-medusa']);
});
test('all empty routes are bounded to two rounds and one identity reset',async()=>{const f=fixture(()=>Promise.reject(empty()));await assert.rejects(f.fetch(),{code:'EMPTY_RESPONSE'});assert.equal(f.calls.length,28);assert.equal(f.resets(),1);assert.equal(f.registrations(),2)});
test('429 and cancellation stop route scanning',async()=>{const f=fixture(()=>Promise.reject(Object.assign(new Error('denied'),{status:429})));await assert.rejects(f.fetch(),{status:429});assert.equal(f.calls.length,1);const c=new AbortController(),g=fixture(()=>{c.abort();return Promise.reject(empty())});await assert.rejects(g.fetch({signal:c.signal}),{code:'ERR_CANCELED'});assert.equal(g.calls.length,1)});

test('creator video sends and reads the 1001 content type', async () => {
 const reply = { code: 0, data: { '1001': { [vid]: { video_model: model } } } };
 const f = fixture(() => reply);
 assert.equal((await f.fetch({ contentType: '1001' })).vid, vid);
 const body = JSON.parse(require('node:zlib').gunzipSync(f.calls[0].data));
 assert.deepEqual(body.mixed_video_id_map, { '1001': [vid] });
 await assert.rejects(f.fetch({ contentType: '1003' }), /内容类型无效/);
 assert.equal(f.calls.length, 1);
});
