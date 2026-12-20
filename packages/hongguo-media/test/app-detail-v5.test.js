require('../node');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');const {createRequire}=require('node:module');const {gunzipSync}=require('node:zlib');
const sid='90071992547409931', vid='90071992547409932';
function fixture(payload) {
 const filename=path.resolve(__dirname,'../src/app-source.js'), real=createRequire(filename),calls=[],module={exports:{}};
 vm.runInNewContext(fs.readFileSync(filename,'utf8'),{module,Buffer,URL,AbortSignal,AbortController,setTimeout,clearTimeout,require(name){
  if(name==='./playback-device')return{registerPlaybackDevice:async()=>({device_id:'123',iid:'456',cdid:'fixture'})};
  if(name==='axios')return async config=>{calls.push(config);return {status:200,headers:{},data:payload}};
  return real(name);
 }},{filename});return {calls,fetch:()=>module.exports.fetchAppEpisodeList(sid)};
}
test('signed app detail preserves large episode IDs and validates series identity',async()=>{
 const payload=`{"code":0,"data":{"video_data":{"series_id":${sid},"series_title":"fixture","episode_cnt":1,"video_list":[{"series_id":${sid},"vid":${vid},"vid_index":1}]}}}`;
 const f=fixture(payload),out=await f.fetch();assert.equal(out.series_id,sid);assert.equal(out.episodes[0].vid,vid);
 const req=f.calls[0], url=new URL(req.url);assert.equal(url.pathname,'/novel/player/video_detail/v1/');assert.equal(req.method,'POST');assert.equal(JSON.parse(gunzipSync(req.data)).series_id,sid);assert.ok(req.headers['x-medusa']);
});
test('app detail rejects unrelated series, duplicate videos and incomplete episode list',async()=>{
 for(const vd of [{series_id:'999',video_list:[{vid:'1'}]},{series_id:sid,episode_cnt:3,video_list:[{vid:'1'}]},{series_id:sid,video_list:[{vid:'1'},{vid:'1'}]}]){
  const f=fixture(JSON.stringify({code:0,data:{video_data:vd}}));await assert.rejects(f.fetch(),{code:'INVALID_RESPONSE'});
 }
});

test('invalid episode indices use list order but repeated valid indices cannot be played', async () => {
  const detail = indices => fixture(JSON.stringify({ code: 0, data: { video_data: {
    series_id: sid, episode_cnt: indices.length,
    video_list: indices.map((vid_index, i) => ({ vid: String(i + 1), vid_index })),
  } } })).fetch();
  const data = await detail([1.5, null, 3]);
  assert.equal(data.episodes.map(ep => ep.vid_index).join(','), '1,2,3');
  await assert.rejects(detail([1, 1]), { code: 'INVALID_RESPONSE' });
  await assert.rejects(detail([1, 3]), { code: 'INVALID_RESPONSE' });
});
test('a long detail payload can exceed the smaller playback response limit', async () => {
  const detail = fixture(JSON.stringify({ code: 0, data: { video_data: {
    series_id: sid, episode_cnt: 1, video_list: [{ vid, vid_index: 1 }], intro: 'a'.repeat(2100000),
  } } }));
  assert.equal((await detail.fetch()).episodes[0].vid, vid);
  assert.equal(detail.calls[0].maxContentLength, 8 * 1024 * 1024);
});
