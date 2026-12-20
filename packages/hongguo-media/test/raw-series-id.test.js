require('../node');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { preserveLargeJsonIntegers } = require('../src/app-source');
function load(path, raw) {
  const filename = require.resolve(path), nativeRequire = createRequire(filename), original = nativeRequire('./app-source');
  const module = { exports: {} }, requests = [];
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { module, Buffer, URL, AbortController, setTimeout, clearTimeout, console,
    require(id) {
      if (id !== './app-source') return nativeRequire(id);
      return { ...original, requestJson: async (_url, options) => {
        requests.push(options);
        return JSON.parse(preserveLargeJsonIntegers(raw, options.preserveLargeIntegerFields || []));
      } };
    } }, { filename });
  return { api: module.exports, requests };
}
test('App category keeps full-length numeric IDs from raw JSON', async () => {
  const f = load('../src/hongguo-app-catalog', '{"code":0,"data":{"video_data":[{"series_id":7704703106621115417,"title":"分类样例","content_type":1}],"has_more":false}}');
  const value = await f.api.browseList({ category: 'real-drama' });
  assert.equal(value.success, true); assert.equal(value.results[0].series_id, '7704703106621115417');
  assert.ok(f.requests[0].preserveLargeIntegerFields.includes('series_id'));
});
test('App new-release search keeps full-length numeric IDs from raw JSON', async () => {
  const f = load('../src/hongguo-app-new', '{"code":0,"data":{"video_data":[{"series_id":7704703106621115417,"title":"上新样例"}],"has_more":false}}');
  const value = await f.api.listNewReleases({ pages: 1 });
  assert.equal(value.items[0].series_id, '7704703106621115417');
  assert.ok(f.requests.every(item => item.preserveLargeIntegerFields.includes('series_id')));
});
test('actor works retain exact raw IDs and reject already-rounded numbers', async () => {
  const f = load('../src/hongguo-actor', '{"code":0,"data":{"works":{"12345":{"video_list":[{"series_id":7704703106621115417,"title":"作品样例"}],"total_count":1}}}}');
  const value = await f.api.fetchActorWorks('12345');
  assert.equal(value.works[0].series_id, '7704703106621115417');
  assert.ok(f.requests[0].preserveLargeIntegerFields.includes('series_id'));
  const parsed = f.api.parseWorksPayload({code:0,data:{works:{'12345':{video_list:[{series_id:7704703106621115417,title:'错误作品'}]}}}}, '12345');
  assert.equal(parsed.works.length, 0);
});
