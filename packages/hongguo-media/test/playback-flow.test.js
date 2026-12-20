const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
require('../node');

function playbackWith(respond) {
  const filename = path.resolve(__dirname, '../src/app-source.js');
  const source = fs.readFileSync(filename, 'utf8');
  const nativeRequire = createRequire(filename);
  const requests = [];
  const devices = [];
  const registerPlaybackDevice = async (_request, signal) => {
    const ordinal = devices.length + 1;
    devices.push({ signal });
    return { device_id: String(123456789123455 + ordinal), iid: String(123456789123457 + ordinal), cdid: `fixture-${ordinal}` };
  };
  const module = { exports: {} };
  vm.runInNewContext(`${source}\nrequestJson = globalThis.__fakeRequestJson; module.exports.__fetch = fetchAppPlayUrl;`, {
    module, exports: module.exports,
    require: id => id === './playback-device' ? { registerPlaybackDevice }
      : id === './abort' ? { makeTimeoutSignal: () => new AbortController().signal,
        combineSignals: signals => signals.at(-1) } : nativeRequire(id),
    __fakeRequestJson: async (url, options) => {
      if (new URL(url).pathname === '/novel/player/multi_video_model/preload/v1') throw empty();
      requests.push({ host: new URL(url).hostname, deviceId: new URL(url).searchParams.get('device_id'), options });
      return respond(requests.length);
    },
    Buffer, URL, AbortSignal, AbortController,
    setTimeout: resolve => { resolve(); return 0; }, console,
  }, { filename });
  return { fetch: module.exports.__fetch, requests, devices };
}

const empty = () => Object.assign(new Error('HTTP 200 empty body'), { code: 'EMPTY_RESPONSE', status: 200 });

test('empty route retries the same official host using the same identity', async () => {
  const probe = playbackWith(attempt => {
    if (attempt === 1) throw empty();
    return { Code: 104 };
  });
  const recovery = [];
  await assert.rejects(probe.fetch('7697696752232582168', { onRecovery: value => recovery.push(value) }),
    error => error.code === 'BUSINESS_REJECTED');
  assert.deepEqual(probe.requests.map(request => request.host), [
    'api5-normal-sinfonlineb.fqnovel.com', 'api5-normal-sinfonlineb.fqnovel.com',
  ]);
  assert.equal(probe.devices.length, 1);
  assert.equal(probe.requests[0].deviceId, probe.requests[1].deviceId);
  assert.deepEqual(recovery, []);
});

test('empty responses stop after two bounded anonymous rounds', async () => {
  const probe = playbackWith(() => { throw empty(); });
  await assert.rejects(probe.fetch('7697696752232582168'),
    error => error.code === 'EMPTY_RESPONSE');
  assert.equal(probe.requests.length, 24);
});

test('business rejection does not switch hosts', async () => {
  const probe = playbackWith(() => ({ Code: 104 }));
  await assert.rejects(probe.fetch('7697696752232582168'),
    error => error.code === 'BUSINESS_REJECTED');
  assert.equal(probe.requests.length, 1);
  assert.equal(probe.devices.length, 1);
});

test('separate episode requests use separate anonymous playback identities', async () => {
  const probe = playbackWith(() => ({ Code: 104 }));
  await assert.rejects(probe.fetch('7697696752232582168'), error => error.code === 'BUSINESS_REJECTED');
  await assert.rejects(probe.fetch('7697696752232582168'), error => error.code === 'BUSINESS_REJECTED');
  assert.equal(probe.devices.length, 2);
  assert.notEqual(probe.requests[0].deviceId, probe.requests[1].deviceId);
});
