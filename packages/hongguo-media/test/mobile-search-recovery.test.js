require('../node');
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const { createSearchDrama } = require('../src/discovery');
const { searchHongguo } = require('../src/hongguo-search');
const { createOfficialSearch, SITE } = require('../src/official-search');

const sid = '90071992547409931';
const row = { series_id: sid, series_title: '南初向晴' };
const payload = { search_tabs: [{ tab_type: 11, data: [{ video_data: [{ series_id: sid, title: row.series_title }] }] }] };
function fixture() {
  const filename = require.resolve('../src/hongguo-app-search');
  const load = createRequire(filename);
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { module, require(name) {
    if (name === './playback-device') return { getPlaybackDevice: async () => ({
      device_id: '123', iid: '456', cdid: '11111111-1111-1111-1111-111111111111',
    }) };
    return load(name);
  } }, { filename });
  return module.exports.searchApp;
}

test('one transient edge failure preserves the same keyword and cursor', async () => {
  const seen = [];
  const result = await fixture()(row.series_title, {
    page: 2, cursor: { search_id: 'previous', next_offset: 28 },
    request: async ({ url }) => {
      const target = new URL(url);
      seen.push(target.hostname);
      assert.equal(target.searchParams.get('query'), row.series_title);
      assert.equal(target.searchParams.get('search_id'), 'previous');
      assert.equal(target.searchParams.get('offset'), '28');
      if (seen.length === 1) throw Object.assign(Error('connection'), { code: 'ECONNRESET' });
      return payload;
    },
  });
  assert.equal(seen.length, 2);
  assert.notEqual(seen[0], seen[1]);
  assert.equal(result.results[0].series_id, sid);
});

test('App refusal, throttling, business errors and cancellation do not switch edges', async () => {
  for (const type of [403, 429, 'business', 'abort']) {
    let calls = 0;
    const controller = new AbortController();
    await assert.rejects(fixture()(row.series_title, { signal: controller.signal, request: async () => {
      calls++;
      if (type === 'business') return { code: 12 };
      if (type === 'abort') { controller.abort(); return payload; }
      throw Object.assign(Error('rejected'), { status: type });
    } }), type === 'abort' ? { code: 'ERR_CANCELED' } : type === 'business' ? { code: 'APP_BUSINESS' } : { status: type });
    assert.equal(calls, 1);
  }
});

test('matching App page skips the website and pagination stays on that channel', async () => {
  let webCalls = 0;
  const cursor = { next_offset: 10 };
  const search = createSearchDrama({ app: async (_, opts) => {
    if (opts.page === 2) assert.equal(opts.cursor, cursor);
    return { channel: 'app', results: [row], cursor, hasMore: true };
  }, web: async () => { webCalls++; throw Error('web unavailable'); } });
  const first = await search(row.series_title, { appFirst: true });
  await search(row.series_title, { page: 2, channel: first.channel, cursor: first.cursor });
  assert.equal(webCalls, 0);
});

test('empty App page with a cursor can still recover an exact recent catalog entry', async () => {
  const search = createSearchDrama({
    app: async () => ({ results: [], channel: 'app', hasMore: true, cursor: { next_offset: 5 } }),
    web: async () => { throw Error('web unavailable'); },
    local: query => query === row.series_title ? [row] : [],
    newReleases: async () => ({ results: [] }),
  });
  const result = await search(row.series_title, { appFirst: true });
  assert.equal(result.results[0].catalog_match, true);
  assert.equal(result.partial, true);
  assert.equal(result.cursor.next_offset, 5);
  const next = await search('另一部');
  assert.equal(next.hasMore, true);
  assert.match(next.notice, /下一页/);
});

test('unavailable sources cannot masquerade as zero results, and failed App calls cool down', async () => {
  let calls = 0;
  const search = createSearchDrama({
    app: async () => { calls++; throw Error('offline'); },
    web: async () => { throw Error('offline'); },
    newReleases: async () => ({ results: [] }),
  });
  for (const keyword of ['第一部', '第二部']) await assert.rejects(search(keyword, { appFirst: true }), /未完成/);
  assert.equal(calls, 1);
});

test('fuzzy and recent results never change the cached page', async () => {
  const cached = Object.freeze({ results: Object.freeze([]), hasMore: false });
  const search = createSearchDrama({ web: async query => query === '南初向晴' ? { results: [row] } : cached,
    newReleases: async () => ({ results: [row] }) });
  const value = await search('南初，向晴');
  assert.equal(value.results.length, 1);
  assert.equal(value.results[0].fuzzy, true);
  assert.equal(cached.results.length, 0);
});

test('cancelled App search never starts a secondary request', async () => {
  const controller = new AbortController();
  let calls = 0;
  const search = createSearchDrama({
    app: async () => { controller.abort(); throw Error('cancelled'); },
    web: async () => { calls++; },
    newReleases: async () => { calls++; },
  });
  await assert.rejects(search('测试', { appFirst: true, signal: controller.signal }), { code: 'ERR_CANCELED' });
  assert.equal(calls, 0);
});

test('site bridge checks origin and request ID, preserves a long numeric ID and encodes text', async () => {
  let job;
  const bridge = createOfficialSearch(next => { job = next; });
  const query = "测试' + &</script>";
  const request = bridge.request(query, 2, { timeout: 1000 });
  job.receive({ url: SITE + 'other', data: JSON.stringify({ id: job.id, failed: true }) });
  job.receive({ url: SITE, data: JSON.stringify({ id: job.id + 1, failed: true }) });
  assert.ok(job && !job.script.includes(query));
  const window = { ReactNativeWebView: { postMessage: data => job.receive({ url: SITE, data }) } };
  window.top = window;
  const bytes = new TextEncoder().encode('{"searchList":[{"series_id":90071992547409931}]}');
  let target;
  vm.runInNewContext(job.script, {
    window, URLSearchParams, atob, TextDecoder, location: new URL(SITE),
    fetch: async url => {
      target = new URL(url, SITE);
      return { ok: true, status: 200, headers: new Map(), arrayBuffer: async () => bytes.buffer };
    },
  });
  const result = await request;
  assert.equal(result.searchList[0].series_id, sid);
  assert.equal(target.searchParams.get('query'), query);
  assert.equal(target.searchParams.get('page'), '2');
  assert.equal(job, null);
});

test('bridge removes stale views on replacement, cancellation and deadline', async () => {
  let job;
  const bridge = createOfficialSearch(next => { job = next; });
  const c = new AbortController();
  const first = bridge.request('上次', 1, { timeout: 500 });
  const stale = job;
  const current = bridge.request('这次', 1, { timeout: 500, signal: c.signal });
  await assert.rejects(first, { code: 'ERR_CANCELED' });
  stale.fail();
  assert.ok(job);
  c.abort();
  await assert.rejects(current, { code: 'ERR_CANCELED' });
  assert.equal(job, null);
  await assert.rejects(bridge.request('超时', 1, { timeout: 5 }), { kind: 'timeout' });
  assert.equal(job, null);
});

test('website pagination never offers a non-existent page 51', async () => {
  const last = await searchHongguo('测试', { page: 50, cache: false,
    request: async () => ({ searchList: [], hasMore: true }) });
  assert.equal(last.hasMore, false);
});
