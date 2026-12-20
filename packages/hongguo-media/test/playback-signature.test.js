const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
require('../node');

test('current and legacy requests bind signatures to the final query and compressed body', () => {
  const filename = path.resolve(__dirname, '../src/app-source.js');
  const source = fs.readFileSync(filename, 'utf8');
  const module = { exports: {} };
  vm.runInNewContext(`${source}\nmodule.exports.__test = { playbackRequest };`, {
    module, exports: module.exports, require: createRequire(filename), Buffer, URL,
    AbortSignal, AbortController, setTimeout, clearTimeout, console,
  }, { filename });
  const { playbackRequest } = module.exports.__test;
  const body = JSON.stringify({ mixed_video_id_map: { '1004': ['7697696752232582168'] } });
  const identity = { device_id: '123456789123456', iid: '123456789123457', cdid: 'fixture-cdid' };
  const current = playbackRequest(body, identity, '7697696752232582168');
  const legacy = playbackRequest(body, identity);
  assert.equal(current.method, 'POST');
  assert.equal(new URL(current.url).pathname, '/novel/player/multi_video_model/player/v1');
  assert.equal(require('node:zlib').gunzipSync(current.body).toString(), body);
  assert.equal(current.headers['x-ss-stub'], require('node:crypto').createHash('md5').update(current.body).digest('hex').toUpperCase());
  assert.ok(current.headers['x-medusa']); assert.ok(current.headers['x-helios']);
  assert.equal(current.headers['x-argus'], undefined);
  assert.equal(legacy.method, 'POST');
  assert.equal(new URL(legacy.url).searchParams.get('version_code'), '74332');
  assert.equal(require('node:zlib').gunzipSync(legacy.body).toString(), body);
  assert.equal(legacy.headers['x-ss-stub'], require('node:crypto').createHash('md5').update(legacy.body).digest('hex'));
  assert.equal(legacy.headers['x-khronos'], new URL(legacy.url).searchParams.get('ts'));
  assert.ok(legacy.headers['x-argus']); assert.ok(legacy.headers['x-ladon']);
});
