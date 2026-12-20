require('../node');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const filename = require.resolve('../src/episodes');
const nativeRequire = createRequire(filename);
const { parseEpisodeListHtml } = require('../src/episodes');
const sid = '90071992547409931', vid = '90071992547409932';
function html(ids, count) {
  return `window._ROUTER_DATA = ${JSON.stringify({ loaderData: { detail_page: { seriesDetail: {
    series_id: sid, series_name: '测试', episode_cnt: count, vid_list: ids,
  } } } })}`;
}
function fixture(axios, detail) {
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { module, Buffer, URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
    require(name) {
      if (name === 'axios') return axios;
      if (name === './playback-device') return { getPlaybackDevice: async () => ({ device_id: '123', iid: '456', cdid: 'fixture' }) };
      if (name === './app-source') return { ...nativeRequire(name), fetchAppEpisodeList: detail };
      return nativeRequire(name);
    },
  }, { filename });
  return module.exports;
}
test('website marks short directory incomplete and rejects imprecise numeric IDs', () => {
  const partial = parseEpisodeListHtml(html([vid], 3), sid);
  assert.equal(partial.episode_count, 3); assert.equal(partial.complete, false);
  assert.throws(() => parseEpisodeListHtml(html([9007199254740993], 1), sid), /精度/);
  assert.equal(parseEpisodeListHtml(html([vid], 1), sid).complete, true);
});
test('App detail is preferred and carries the selected episode duration', async () => {
  let calls = 0;
  const app = { series_id: sid, episodes: [{ vid, duration: 123 }], source: 'app' };
  const mod = fixture({ get: async () => { throw new Error('website should not be requested'); } }, async (id, opts) => {
    calls++; assert.equal(id, sid); assert.equal(opts.contentType, '1004'); return app;
  });
  const result = await mod.fetchEpisodeList(sid);
  assert.equal(calls, 1); assert.equal(result.episodes[0].duration, 123);
});
test('partial website directories yield to the legacy App detail after App detail fails', async () => {
  const payload = JSON.stringify({ code: 0, data: { [sid]: { video_data: { series_id: sid, episode_cnt: 2,
    video_list: [{ vid, vid_index: 1 }, { vid: '90071992547409933', vid_index: 2 }] } } } });
  const mod = fixture({ get: async () => ({ data: html([vid], 2) }), post: async () => ({ data: payload }) },
    async () => { throw new Error('App unavailable'); });
  const result = await mod.fetchEpisodeList(sid);
  assert.equal(result.source, 'app'); assert.equal(result.episodes.length, 2);
});
test('legacy App detail preserves long numeric IDs and rejects incomplete or imprecise responses', async () => {
  let response = `{"code":0,"data":{"${sid}":{"video_data":{"series_id":${sid},"episode_cnt":1,"video_list":[{"vid":${vid},"vid_index":1}]}}}}`;
  const mod = fixture({ post: async (_url, _body, options) => { assert.equal(options.responseType, 'text'); return { data: response }; } }, async () => {});
  assert.equal((await mod.fromApp(sid)).episodes[0].vid, vid);
  response = `{"code":0,"data":{"${sid}":{"video_data":{"series_id":${sid},"episode_cnt":2,"video_list":[{"vid":${vid},"vid_index":1}]}}}}`;
  await assert.rejects(mod.fromApp(sid), /不完整/);
  response = { code: 0, data: { [sid]: { video_data: { series_id: sid, episode_cnt: 1, video_list: [{ vid: 9007199254740993, vid_index: 1 }] } } } };
  await assert.rejects(mod.fromApp(sid), /分集列表无效/);
});
test('first complete website route cancels its stalled peer and skips the legacy API', async () => {
  let loser, legacy = false;
  const mod = fixture({
    get: async (url, { signal }) => {
      if (url.includes('player/')) { loser = signal; return new Promise(() => {}); }
      return { data: html([vid], 1) };
    },
    post: async () => { legacy = true; throw Error('unexpected'); },
  }, async () => { throw Error('detail unavailable'); });
  const result = await mod.fetchEpisodeList(sid);
  assert.equal(result.source, 'web');
  assert.equal(loser.aborted, true);
  assert.equal(legacy, false);
});
