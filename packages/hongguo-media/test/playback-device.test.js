require('../node');
const { test } = require('node:test');
const assert = require('node:assert/strict');
let createPlaybackDeviceRegistrar, registerPlaybackDevice;
test.beforeEach(() => {
  delete require.cache[require.resolve('../src/playback-device')];
  ({ createPlaybackDeviceRegistrar, registerPlaybackDevice } = require('../src/playback-device'));
});

const registered = (device_id, install_id) => ({ code: 0, device_id_str: device_id, install_id_str: install_id });

test('concurrent registration shares one request and caches the identity', async () => {
  const getDevice = createPlaybackDeviceRegistrar();
  let calls = 0;
  const request = async () => { calls++; return registered('123', '456'); };
  const first = getDevice(request);
  assert.equal(first, getDevice(request));
  const identity = await first;
  assert.equal(identity.device_id, '123');
  assert.equal(await getDevice(request), identity);
  assert.equal(calls, 1);
});

test('registration failure is shared briefly instead of issuing three requests', async () => {
  const getDevice = createPlaybackDeviceRegistrar();
  let calls = 0;
  const request = async () => { calls++; throw Object.assign(new Error('unavailable'), { status: 503 }); };
  await assert.rejects(getDevice(request), error => error.code === 'DEVICE_REGISTRATION_FAILED' && error.registrationFailure === 'HTTP_503');
  await assert.rejects(getDevice(request), error => error.code === 'DEVICE_REGISTRATION_FAILED');
  assert.equal(calls, 1);
});

test('registration refusal does not claim the upstream will recover after a fixed time', async () => {
  const request = async () => ({ code: 403 });
  await assert.rejects(registerPlaybackDevice(request), error =>
    error.code === 'DEVICE_REGISTRATION_FAILED' && error.registrationFailure === 'BUSINESS_REJECTED'
      && /上游何时恢复暂无法确认/.test(error.message) && !/10 秒后/.test(error.message));
});

test('shared metadata identity is not renewed for a rejected-device argument', async () => {
  const getDevice = createPlaybackDeviceRegistrar();
  let calls = 0;
  const request = async () => registered(String(++calls), String(calls + 100));
  const first = await getDevice(request);
  assert.equal(await getDevice(request, first), first);
  assert.equal(calls, 1);
});

test('cancelled episode aborts anonymous registration before model request', async () => {
  const controller = new AbortController();
  const reason = new Error('swiped away');
  let registrationSignal;
  const request = async (_url, _options, _deadline, signal) => {
    registrationSignal = signal;
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(reason), { once: true }));
  };
  const pending = registerPlaybackDevice(request, controller.signal);
  assert.equal(registrationSignal.aborted, false);
  controller.abort(reason);
  await assert.rejects(pending, error => error.code === 'ERR_CANCELED');
  assert.equal(registrationSignal.aborted, true);
});

test('registration cooldown is shared across callers, retains refusal and permits retry after ten seconds', async () => {
  let now = 1800000000000;
  const originalNow = Date.now;
  Date.now = () => now;
  try {
    let calls = 0;
    const request = async () => {
      calls++;
      if (calls === 1) throw Object.assign(new Error('refused'), { status: 429 });
      return registered('123', '456');
    };
    await assert.rejects(registerPlaybackDevice(request), { code: 'DEVICE_REGISTRATION_FAILED', registrationFailure: 'HTTP_429' });
    now += 9999;
    await assert.rejects(registerPlaybackDevice(request), { code: 'DEVICE_REGISTRATION_FAILED', registrationFailure: 'HTTP_429' });
    assert.equal(calls, 1);
    now++;
    assert.equal((await registerPlaybackDevice(request)).device_id, '123');
    assert.equal(calls, 2);
  } finally { Date.now = originalNow; }
});

test('cancelled registration does not start the shared failure cooldown', async () => {
  const controller = new AbortController();
  const cancelled = registerPlaybackDevice((_url, _options, _deadline, signal) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(Object.assign(new Error('cancelled'), { code: 'ERR_CANCELED' })), { once: true });
  }), controller.signal);
  controller.abort();
  await assert.rejects(cancelled, { code: 'ERR_CANCELED' });
  assert.equal((await registerPlaybackDevice(async () => registered('123', '456'))).device_id, '123');
});

test('one cancelled subscriber does not abort another subscriber sharing registration', async () => {
  const getDevice = createPlaybackDeviceRegistrar();
  const first = new AbortController(), second = new AbortController();
  let complete, registrationSignal, calls = 0;
  const request = (_url, _options, _deadline, signal) => {
    calls++; registrationSignal = signal;
    return new Promise(resolve => { complete = resolve; });
  };
  const abandoned = getDevice(request, { signal: first.signal });
  const active = getDevice(request, { signal: second.signal });
  await new Promise(resolve => setImmediate(resolve));
  first.abort();
  await assert.rejects(abandoned, { code: 'ERR_CANCELED' });
  assert.equal(registrationSignal.aborted, false);
  complete(registered('123', '456'));
  assert.equal((await active).device_id, '123');
  assert.equal(calls, 1);
});

test('all cancelled subscribers abort registration and the next caller starts afresh', async () => {
  const getDevice = createPlaybackDeviceRegistrar();
  const first = new AbortController(), second = new AbortController();
  let registrationSignal, calls = 0;
  const request = (_url, _options, _deadline, signal) => {
    calls++; registrationSignal = signal;
    if (calls > 1) return Promise.resolve(registered('789', '456'));
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('cancelled'), { code: 'ERR_CANCELED' })), { once: true }));
  };
  const one = getDevice(request, { signal: first.signal });
  const two = getDevice(request, { signal: second.signal });
  await new Promise(resolve => setImmediate(resolve));
  first.abort(); second.abort();
  await assert.rejects(one, { code: 'ERR_CANCELED' });
  await assert.rejects(two, { code: 'ERR_CANCELED' });
  assert.equal(registrationSignal.aborted, true);
  assert.equal((await getDevice(request)).device_id, '789');
  assert.equal(calls, 2);
});
