require('../node');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { gunzipSync } = require('node:zlib');
const crypto = require('node:crypto');
const identity = {device_id:'9007199254740993',iid:'9007199254741993',cdid:'synthetic-device'};
const vid = '7704577082471014042';
const model = {video_id:'fixture', video_duration:90,video_list:{hd:{codec_type:'h264',vwidth:1080,vheight:1920,main_url:'https://qznovelvod.com/test.mp4',encrypt_info:{encrypt:false}}}};
const ok = {code:0,data:{'1004':{[vid]:{video_model:model}}}};
function fixture(answers) {
  const filename=path.resolve(__dirname,'../src/app-source.js'), nativeRequire=createRequire(filename), calls=[], signatures=[];
  const module={exports:{}};
  vm.runInNewContext(fs.readFileSync(filename,'utf8'), {module,Buffer,URL,AbortSignal,AbortController,setTimeout,clearTimeout,require(name) {
    if(name==='./playback-device') return {registerPlaybackDevice:async()=>identity};
    if(name==='./playback-v5') return {signPlaybackV5(input) { const result=nativeRequire(name).signPlaybackV5(input);signatures.push({input,result});return result; }};
    if(name==='axios') return async config=>{calls.push(config);const item=answers(calls.length,config);return {status:item.status??200,headers:{},data:typeof item.data==='string'?item.data:JSON.stringify(item.data)}};
    return nativeRequire(name);
  }},{filename});
  return {calls,signatures,fetch:options=>module.exports.fetchAppPlayUrl(vid,options)};
}
test('current preload signs exact gzip payload, profile and episode before legacy routes', async()=>{
 const f=fixture(()=>({data:ok})); const result=await f.fetch();assert.equal(result.vid,vid);assert.equal(f.calls.length,1);
 const call=f.calls[0],url=new URL(call.url),body=JSON.parse(gunzipSync(call.data));
 assert.equal(url.hostname,'reading.snssdk.com');assert.equal(url.pathname,'/novel/player/multi_video_model/preload/v1');assert.equal(call.method,'POST');
 assert.equal(body.dr_scene,'preload');assert.equal(body.biz_param.device_level,2);assert.deepEqual(body.mixed_video_id_map['1004'],[vid]);
 assert.equal(url.searchParams.get('version_code'),'74532');assert.equal(url.searchParams.get('device_id'),identity.device_id);
 assert.equal(f.signatures[0].input.field21,312);assert.equal(f.signatures[0].input.body,call.data);
 assert.equal(call.headers['x-ss-stub'],crypto.createHash('md5').update(call.data).digest('hex').toUpperCase());
});
test('empty preload retries before the tab route; explicit HTTP refusal stops',async()=>{
 const f=fixture(n=>n<=2?{data:''}:{data:ok});await f.fetch();assert.equal(f.calls.length,3);assert.match(f.calls[2].url,/video_tab\/multi_video_model\/v1/);
 for(const status of [403,429]){const g=fixture(()=>({status,data:''}));await assert.rejects(g.fetch(),{status});assert.equal(g.calls.length,1)}
});
test('cancellation after preload response stops all further requests',async()=>{
 const controller=new AbortController();const f=fixture(()=>{controller.abort();return {data:''}});await assert.rejects(f.fetch({signal:controller.signal}),{code:'ERR_CANCELED'});assert.equal(f.calls.length,1);
});
test('verified policy applies route overrides before signing the exact final request', async () => {
 const policy = require('../src/source-policy');
 policy.setPolicy({ revision: 23, routes: [{ id: 'preload_current', auth: 'v5', order: 10,
   url: 'https://reading.snssdk.com/novel/player/alternate', values: { version_code: '74533' },
   body: { 'biz_param.device_level': 4 }, headers: { accept: 'application/json' } }] });
 try {
  const f = fixture(() => ({ data: ok })); await f.fetch();
  const call = f.calls[0], url = new URL(call.url), body = JSON.parse(gunzipSync(call.data));
  assert.equal(url.pathname, '/novel/player/alternate'); assert.equal(url.searchParams.get('version_code'), '74533');
  assert.equal(url.searchParams.get('device_id'), identity.device_id); assert.equal(body.biz_param.device_level, 4);
  assert.deepEqual(body.mixed_video_id_map['1004'], [vid]);
  assert.equal(f.signatures[0].input.base, 'https://reading.snssdk.com/novel/player/alternate');
  assert.equal(f.signatures[0].input.body, call.data);
  assert.equal(call.headers['x-ss-stub'], crypto.createHash('md5').update(call.data).digest('hex').toUpperCase());
 } finally { policy.setPolicy(null); }
});
test('disabled policy routes are skipped in favour of the next enabled route', async () => {
 const policy = require('../src/source-policy');
 policy.setPolicy({ revision: 24, routes: [{ id: 'preload_current', auth: 'v5', enabled: false }] });
 try { const f = fixture(() => ({ data: ok })); await f.fetch(); assert.match(f.calls[0].url, /video_tab\/multi_video_model/); }
 finally { policy.setPolicy(null); }
});
