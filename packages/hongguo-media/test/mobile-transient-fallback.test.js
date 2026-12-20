require('../node');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const filename = require.resolve('../src/mobile-playback-source');
const realRequire = createRequire(filename);
function fixture(failure) {
  const module = { exports: {} }, calls = [];
  const source = fs.readFileSync(filename, 'utf8') + `\npublicFallback = globalThis.__publicFallback; verifyPublicEpisode = globalThis.__verify;`;
  vm.runInNewContext(source, { module, Buffer, URL, AbortController, setTimeout, clearTimeout,
    __publicFallback: async (vid, options) => { calls.push({ vid, options }); return { vid, source: 'web' }; },
    __verify: async (value, duration) => ({ ...value, duration }),
    require: id => id === './app-source' ? { fetchAppPlayUrl: async () => { throw failure; } } : realRequire(id),
  }, { filename });
  return { fetch: module.exports.fetchMobilePlaybackSource, calls };
}
for (const failure of [
  { code: 'EMPTY_RESPONSE' }, { code: 'ETIMEDOUT' }, { code: 'ERR_NETWORK' },
  { code: 'ENOTFOUND', networkFailure: 'DNS' }, { status: 503 },
  { code: 'DEVICE_REGISTRATION_FAILED', registrationFailure: 'TIMEOUT' },
]) {
  test(`transient ${JSON.stringify(failure)} may use the verified public source`, async () => {
    const error = Object.assign(new Error('app unavailable'), failure), f = fixture(error);
    const result = await f.fetch('123', { seriesId: '456', episodeIndex: 1, expectedDuration: 90 });
    assert.equal(result.source, 'web'); assert.equal(result.duration, 90); assert.equal(f.calls.length, 1);
  });
}
for (const [failure, options] of [
  [{ status: 403 }, {}], [{ code: 'ERR_NETWORK', status: 429 }, {}],
  [{ code: 'BUSINESS_REJECTED' }, {}], [{ code: 'DEVICE_REGISTRATION_FAILED', registrationFailure: 'HTTP_429' }, {}],
  [{ code: 'SECURITY_BLOCKED' }, {}], [{ code: 'ETIMEDOUT' }, { quality: '1080p' }],
  [{ code: 'ETIMEDOUT' }, { contentType: '1001' }],
]) {
  test(`refusal or fixed source selection stops fallback: ${JSON.stringify(failure)} ${JSON.stringify(options)}`, async () => {
    const error = Object.assign(new Error('stopped'), failure), f = fixture(error);
    await assert.rejects(f.fetch('123', options), value => value === error); assert.equal(f.calls.length, 0);
  });
}
test('cancellation stops fallback even if the App fails transiently', async () => {
  const f = fixture(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
  const controller = new AbortController(); controller.abort();
  await assert.rejects(f.fetch('123', { signal: controller.signal }), { code: 'ERR_CANCELED' });
  assert.equal(f.calls.length, 0);
});
