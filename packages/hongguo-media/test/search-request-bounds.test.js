require('../node');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const file = require.resolve('../src/hongguo-search');
const nativeRequire = createRequire(file);
const payload = JSON.stringify({ searchList: [{ video_data: { series_id: '1234567', series_name: '目标剧' } }] });
function fixture(get) {
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { module, Buffer, AbortController, setTimeout,
    require: id => id === 'axios' ? { get } : nativeRequire(id) }, { filename: file });
  return module.exports;
}

test('identical concurrent searches share one request, distinct budgets stay independent', async () => {
  const requests = [], release = [];
  const search = fixture((_url, options) => { requests.push(options); return new Promise(resolve => release.push(resolve)); });
  const a = search.searchHongguo('目标'), b = search.searchHongguo('目标');
  assert.equal(requests.length, 1);
  const c = search.searchHongguo('目标', { timeout: 2000 });
  assert.equal(requests.length, 2);
  assert.equal(requests[0].maxContentLength, 8 * 1024 * 1024);
  release.forEach(resolve => resolve({ data: payload }));
  for (const result of await Promise.all([a, b, c])) assert.equal(result.results[0].series_id, '1234567');
});

test('clearing cache prevents an older pending request from repopulating it', async () => {
  let count = 0, release;
  const search = fixture(() => { count++; return count === 1 ? new Promise(resolve => { release = resolve; }) : Promise.resolve({ data: payload }); });
  const first = search.searchHongguo('目标');
  search.clearSearchCache();
  release({ data: payload }); await first;
  await search.searchHongguo('目标');
  assert.equal(count, 2);
});

test('oversized network response is aborted and rejected before JSON parsing', async () => {
  let aborted = false;
  const search = fixture((_url, options) => {
    options.signal.addEventListener('abort', () => { aborted = true; });
    options.onDownloadProgress({ loaded: 8 * 1024 * 1024 + 1 });
    return Promise.reject(Object.assign(new Error('aborted'), { code: 'ERR_CANCELED' }));
  });
  await assert.rejects(search.searchHongguo('目标', { retries: 0 }), error => error.kind === 'format' && error.fallback);
  assert.equal(aborted, true);
});
