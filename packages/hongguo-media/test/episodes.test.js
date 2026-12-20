const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
require('../node');
const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const filename = require.resolve('../src/episodes');
const actual = createRequire(filename);
const moduleRef = { exports: {} };
vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { module: moduleRef, Buffer, URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
  require(name) { if (name === './app-source') return { ...actual(name), fetchAppEpisodeList: async () => { throw new Error('App unavailable'); } }; return actual(name); }
}, { filename });
const { fetchEpisodeList } = moduleRef.exports;
const turn = () => new Promise(resolve => setImmediate(resolve));

function episodeHtml(seriesId) {
  return `window._ROUTER_DATA = ${JSON.stringify({ loaderData: {
    'player_(series_id)/page': { seriesDetail: {
      series_id: seriesId, series_name: '测试短剧', vid_list: ['456'],
    } },
  } })};`;
}

function interceptWebRequests() {
  const original = axios.get;
  const calls = [];
  axios.get = (url, { signal }) => new Promise((resolve, reject) => {
    const call = { url, signal, resolve: seriesId => resolve({ data: episodeHtml(seriesId) }) };
    calls.push(call);
    if (signal?.aborted) reject(new Error('aborted'));
    else signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  });
  return { calls, restore: () => { axios.get = original; } };
}

test('a visible episode joins its pending preload request and survives preload cancellation', async () => {
  const { calls, restore } = interceptWebRequests();
  try {
    const preloadController = new AbortController();
    const preloading = fetchEpisodeList('901', { signal: preloadController.signal });
    const playing = fetchEpisodeList('901');
    await turn();
    assert.equal(calls.length, 2); // One web lookup has two candidate pages.
    preloadController.abort();
    await assert.rejects(preloading);
    assert.equal(calls[0].signal.aborted, false);
    calls[0].resolve('901');
    const result = await playing;
    assert.equal(result.series_id, '901');
    assert.equal((await fetchEpisodeList('901')).episodes[0].vid, '456');
    assert.equal(calls.length, 2);
  } finally { restore(); }
});

test('the last cancelled subscriber aborts the lookup and the next visit starts fresh', async () => {
  const { calls, restore } = interceptWebRequests();
  try {
    const firstController = new AbortController();
    const secondController = new AbortController();
    const first = fetchEpisodeList('902', { signal: firstController.signal });
    const second = fetchEpisodeList('902', { signal: secondController.signal });
    await turn();
    assert.equal(calls.length, 2);
    firstController.abort();
    await assert.rejects(first);
    assert.equal(calls[0].signal.aborted, false);
    secondController.abort();
    await assert.rejects(second);
    assert.equal(calls[0].signal.aborted, true);
    const retry = fetchEpisodeList('902');
    await turn();
    assert.equal(calls.length, 4);
    calls[2].resolve('902');
    assert.equal((await retry).series_id, '902');
  } finally { restore(); }
});
