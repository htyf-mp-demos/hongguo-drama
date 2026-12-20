const { nearbyItems, createNearbyPreloader, createPageSettleScheduler,
  createPlaybackPreloadGate } = require('../src/feed-preload');

afterEach(() => jest.useRealTimers());

test('explicit source refusal blocks later neighbors until a manual retry or a new focused episode', async () => {
  jest.useFakeTimers();
  const failure = Object.assign(new Error('refused'), { code: 'BUSINESS_REJECTED' });
  const warm = jest.fn().mockRejectedValue(failure);
  const preloader = createNearbyPreloader({ keyOf: item => String(item), warm, delay: 50 });
  const rows = [0, 1, 2, 3, 4];
  preloader.setFocus(rows, 1, { enabled: true, ready: true, direction: 1 });
  jest.advanceTimersByTime(50);
  await Promise.resolve(); await Promise.resolve();
  expect(warm).toHaveBeenCalledTimes(1);
  preloader.setScrolling(true); preloader.setScrolling(false);
  preloader.refreshKey('2', 60000);
  jest.advanceTimersByTime(60000);
  await Promise.resolve(); await Promise.resolve();
  expect(warm).toHaveBeenCalledTimes(1);
  preloader.resetRejection();
  jest.advanceTimersByTime(50);
  await Promise.resolve(); await Promise.resolve();
  expect(warm).toHaveBeenCalledTimes(2);
  preloader.setFocus(rows, 2, { enabled: true, ready: true, direction: 1 });
  jest.advanceTimersByTime(50);
  await Promise.resolve(); await Promise.resolve();
  expect(warm).toHaveBeenCalledTimes(3);
  preloader.dispose();
});

test('a stale refusal cannot block preloading after focus changes', async () => {
  jest.useFakeTimers();
  let rejectOld;
  const warm = jest.fn(item => item === 2
    ? new Promise((_resolve, reject) => { rejectOld = reject; })
    : Promise.resolve({ vid: String(item) }));
  const preloader = createNearbyPreloader({ keyOf: item => String(item), warm, delay: 50 });
  const rows = [0, 1, 2, 3, 4];
  preloader.setFocus(rows, 1, { enabled: true, ready: true, direction: 1 });
  jest.advanceTimersByTime(50);
  preloader.setFocus(rows, 3, { enabled: true, ready: true, direction: 1 });
  rejectOld(Object.assign(new Error('late refusal'), { code: 'BUSINESS_REJECTED' }));
  await Promise.resolve(); await Promise.resolve();
  jest.advanceTimersByTime(50);
  await Promise.resolve(); await Promise.resolve();
  expect(warm.mock.calls.some(([item]) => item === 4)).toBe(true);
  preloader.dispose();
});

test('nearby preload order favors direction and never reaches beyond two rows', () => {
  const rows = [0, 1, 2, 3, 4, 5, 6];
  expect(nearbyItems(rows, 3, 1).map(row => row.item)).toEqual([4, 2, 5, 1]);
  expect(nearbyItems(rows, 3, -1).map(row => row.item)).toEqual([2, 4, 1, 5]);
  expect(nearbyItems(rows, 0, 1).map(row => row.item)).toEqual([1, 2]);
});

test('a second swipe cancels the first drag-end fallback and commits only the final page', () => {
  jest.useFakeTimers();
  const settle = jest.fn();
  const scheduler = createPageSettleScheduler(250);
  scheduler.schedule(1, settle);
  jest.advanceTimersByTime(100);
  scheduler.cancel(); // the next drag starts before the first one settles
  scheduler.schedule(5, settle);
  jest.advanceTimersByTime(250);
  expect(settle).toHaveBeenCalledTimes(1);
  expect(settle).toHaveBeenCalledWith(5);
  scheduler.dispose();
});

test('a rapid swipe also cancels a prior momentum-end commit', () => {
  jest.useFakeTimers();
  const settle = jest.fn();
  const scheduler = createPageSettleScheduler();
  scheduler.schedule(2, settle);
  jest.advanceTimersByTime(30);
  scheduler.cancel(); // another drag begins while momentum is settling
  scheduler.schedule(6, settle);
  jest.advanceTimersByTime(180);
  expect(settle).toHaveBeenCalledTimes(1);
  expect(settle).toHaveBeenCalledWith(6);
  scheduler.dispose();
});

test('momentum end commits immediately and cancels the drag-end fallback', () => {
  jest.useFakeTimers();
  const settle = jest.fn();
  const scheduler = createPageSettleScheduler(180);
  scheduler.schedule(2, settle);
  jest.advanceTimersByTime(40);
  scheduler.finish(5, settle);
  expect(settle).toHaveBeenCalledTimes(1);
  expect(settle).toHaveBeenCalledWith(5);
  jest.advanceTimersByTime(300);
  expect(settle).toHaveBeenCalledTimes(1);
  scheduler.dispose();
});

test('fast swipes start the final neighbor without waiting for stale work to settle', async () => {
  jest.useFakeTimers();
  const pending = [];
  const warm = jest.fn((item, { signal }) => new Promise(resolve => pending.push({ item, signal, resolve })));
  const release = jest.fn();
  const preloader = createNearbyPreloader({ keyOf: item => String(item), warm, release, delay: 100 });
  const rows = Array.from({ length: 12 }, (_, index) => index);

  preloader.setFocus(rows, 1, { enabled: true, ready: true, direction: 1 });
  jest.advanceTimersByTime(100);
  expect(pending.map(value => value.item)).toEqual([2]);
  preloader.setScrolling(true);
  expect(pending[0].signal.aborted).toBe(true);
  preloader.setFocus(rows, 4, { enabled: true, ready: false, direction: 1 });
  preloader.setFocus(rows, 7, { enabled: true, ready: true, direction: 1 });
  jest.advanceTimersByTime(500);
  expect(pending).toHaveLength(1);
  preloader.setScrolling(false);
  jest.advanceTimersByTime(100);
  expect(pending.map(value => value.item)).toEqual([2, 8]);
  expect(pending[1].signal.aborted).toBe(false);
  pending[0].resolve({ vid: 'stale' });
  await Promise.resolve(); await Promise.resolve();
  expect(release).toHaveBeenCalledWith({ vid: 'stale' });
  preloader.dispose();
});

test('a late warm result is retained when that neighbor became the current item', async () => {
  jest.useFakeTimers();
  let resolveWarm;
  const released = jest.fn();
  const preloader = createNearbyPreloader({
    keyOf: item => String(item),
    warm: item => item === 2 ? new Promise(resolve => { resolveWarm = resolve; })
      : Promise.resolve({ vid: String(item) }),
    release: released,
    delay: 50,
  });
  const rows = [0, 1, 2, 3];
  preloader.setFocus(rows, 1, { enabled: true, ready: true, direction: 1 });
  jest.advanceTimersByTime(50);
  preloader.setScrolling(true);
  preloader.setFocus(rows, 2, { enabled: true, ready: false, direction: 1 });
  resolveWarm({ vid: '2' });
  await Promise.resolve(); await Promise.resolve();
  expect(released).not.toHaveBeenCalledWith({ vid: '2' });
  preloader.dispose();
});

test('repeated swipes bound stale preloads and resume only the latest neighbor', async () => {
  jest.useFakeTimers();
  const pending = [];
  const warm = jest.fn((item, { signal }) => new Promise(resolve => pending.push({ item, signal, resolve })));
  const preloader = createNearbyPreloader({ keyOf: item => String(item), warm, delay: 100 });
  const rows = Array.from({ length: 12 }, (_, index) => index);

  preloader.setFocus(rows, 1, { enabled: true, ready: true, direction: 1 });
  jest.advanceTimersByTime(100);
  preloader.setScrolling(true);
  preloader.setFocus(rows, 4, { enabled: true, ready: true, direction: 1 });
  preloader.setScrolling(false);
  jest.advanceTimersByTime(100);
  expect(pending.map(value => value.item)).toEqual([2, 5]);

  preloader.setScrolling(true);
  preloader.setFocus(rows, 7, { enabled: true, ready: true, direction: 1 });
  preloader.setScrolling(false);
  jest.advanceTimersByTime(100);
  expect(pending.map(value => value.item)).toEqual([2, 5]);
  expect(pending.every(value => value.signal.aborted)).toBe(true);

  pending[0].resolve(null);
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  expect(pending.map(value => value.item)).toEqual([2, 5, 8]);
  expect(pending[2].signal.aborted).toBe(false);
  preloader.dispose();
});

test('appending later feed items keeps an unchanged nearby preload in flight', async () => {
  jest.useFakeTimers();
  const pending = [];
  const warm = jest.fn((item, { signal }) => new Promise(resolve => pending.push({ item, signal, resolve })));
  const preloader = createNearbyPreloader({ keyOf: item => String(item), warm, delay: 50 });
  const rows = [0, 1, 2, 3, 4];
  preloader.setFocus(rows, 1, { enabled: true, ready: true, direction: 1 });
  jest.advanceTimersByTime(50);
  expect(pending.map(value => value.item)).toEqual([2]);

  preloader.setFocus([...rows, 5, 6], 1, { enabled: true, ready: true, direction: 1 });
  expect(pending[0].signal.aborted).toBe(false);
  jest.advanceTimersByTime(200);
  expect(warm).toHaveBeenCalledTimes(1);

  pending[0].resolve({ vid: '2' });
  await Promise.resolve(); await Promise.resolve();
  expect(pending.map(value => value.item)).toEqual([2, 0]);
  preloader.dispose();
});

test('only one neighbor warms at once and leaving the window releases retained bytes', async () => {
  jest.useFakeTimers();
  const pending = [];
  const warm = jest.fn(item => new Promise(resolve => pending.push({ item, resolve })));
  const release = jest.fn();
  const preloader = createNearbyPreloader({ keyOf: item => String(item), warm, release, delay: 50 });
  const rows = Array.from({ length: 8 }, (_, index) => index);
  preloader.setFocus(rows, 3, { enabled: true, ready: true, direction: -1 });
  jest.advanceTimersByTime(50);
  expect(pending.map(value => value.item)).toEqual([2]);
  pending[0].resolve({ vid: '2' });
  await Promise.resolve(); await Promise.resolve();
  expect(pending.map(value => value.item)).toEqual([2, 4]);
  preloader.setFocus(rows, 7, { enabled: true, ready: false, direction: 1 });
  expect(release).toHaveBeenCalledWith({ vid: '2' });
  preloader.dispose();
});

test('the closest neighbor alone receives full-warm priority', async () => {
  jest.useFakeTimers();
  const calls = [];
  const preloader = createNearbyPreloader({
    keyOf: item => String(item),
    warm: async (item, options) => { calls.push({ item, priority: options.priority }); return { vid: String(item) }; },
    delay: 50,
  });
  preloader.setFocus([0, 1, 2, 3, 4], 2, { enabled: true, ready: true, direction: 1 });
  await jest.advanceTimersByTimeAsync(50);
  expect(calls).toEqual([
    { item: 3, priority: 0 }, { item: 1, priority: 1 },
    { item: 4, priority: 2 }, { item: 0, priority: 3 },
  ]);
  preloader.dispose();
});

test('a previously partial neighbor is upgraded when swipe direction makes it closest', async () => {
  jest.useFakeTimers();
  const calls = [];
  const preloader = createNearbyPreloader({
    keyOf: item => String(item),
    warm: async (item, { priority }) => {
      calls.push({ item, priority });
      return { vid: String(item), fullAttempted: priority === 0 };
    },
    delay: 50,
  });
  const rows = [0, 1, 2, 3, 4];
  preloader.setFocus(rows, 2, { enabled: true, ready: true, direction: 1 });
  await jest.advanceTimersByTimeAsync(50);
  preloader.setFocus(rows, 2, { enabled: true, ready: true, direction: -1 });
  await jest.advanceTimersByTimeAsync(50);
  expect(calls.filter(call => call.item === 1)).toEqual([
    { item: 1, priority: 1 }, { item: 1, priority: 0 },
  ]);
  preloader.dispose();
});

test('a formerly full neighbor is rechecked after focus moves because its buffer may have been demoted', async () => {
  jest.useFakeTimers();
  const calls = [];
  const preloader = createNearbyPreloader({
    keyOf: item => String(item),
    warm: async (item, { priority }) => {
      calls.push({ item, priority });
      return { vid: String(item), fullAttempted: priority === 0 };
    },
    delay: 50,
  });
  const rows = [0, 1, 2, 3, 4];
  preloader.setFocus(rows, 2, { enabled: true, ready: true, direction: 1 });
  await jest.advanceTimersByTimeAsync(50);
  preloader.setFocus(rows, 1, { enabled: true, ready: true, direction: -1 });
  await jest.advanceTimersByTimeAsync(50);
  expect(calls.filter(call => call.item === 3)).toEqual([{ item: 3, priority: 0 }]);
  preloader.setFocus(rows, 2, { enabled: true, ready: true, direction: 1 });
  await jest.advanceTimersByTimeAsync(50);
  expect(calls.filter(call => call.item === 3)).toEqual([
    { item: 3, priority: 0 }, { item: 3, priority: 0 },
  ]);
  preloader.dispose();
});

test('autoplay promotes the next episode after a backward jump without warming other rows again', async () => {
  jest.useFakeTimers();
  const calls = [];
  const preloader = createNearbyPreloader({
    keyOf: item => String(item),
    warm: async (item, { priority }) => {
      calls.push({ item, priority });
      return { vid: String(item), fullAttempted: priority === 0 };
    },
    delay: 50,
  });
  const rows = [0, 1, 2, 3, 4];
  preloader.setFocus(rows, 2, { enabled: true, ready: true, direction: -1 });
  await jest.advanceTimersByTimeAsync(50);
  expect(calls).toEqual([
    { item: 1, priority: 0 }, { item: 3, priority: 1 },
    { item: 0, priority: 2 }, { item: 4, priority: 3 },
  ]);

  expect(preloader.prioritizeKey('3')).toBe(true);
  await jest.advanceTimersByTimeAsync(50);
  expect(calls).toEqual([
    { item: 1, priority: 0 }, { item: 3, priority: 1 },
    { item: 0, priority: 2 }, { item: 4, priority: 3 },
    { item: 3, priority: 0 },
  ]);
  preloader.setScrolling(true);
  preloader.setFocus(rows, 3, { enabled: true, ready: true, direction: -1 });
  preloader.setScrolling(false);
  await jest.advanceTimersByTimeAsync(50);
  expect(calls.at(-1)).toEqual({ item: 2, priority: 0 });
  preloader.dispose();
});

test('a warmed neighbor becomes the current video without releasing its source', async () => {
  jest.useFakeTimers();
  const release = jest.fn();
  const preloader = createNearbyPreloader({
    keyOf: item => String(item),
    warm: async item => ({ vid: String(item) }),
    release,
    delay: 50,
  });
  const rows = [0, 1, 2];
  preloader.setFocus(rows, 1, { enabled: true, ready: true, direction: 1 });
  await jest.advanceTimersByTimeAsync(50);

  preloader.setFocus(rows, 2, { enabled: true, ready: false, direction: 1 });
  expect(release).not.toHaveBeenCalledWith({ vid: '2' });
  preloader.dispose();
});

test('near the episode end only the next retained neighbor is checked again', async () => {
  jest.useFakeTimers();
  const warm = jest.fn(async item => ({ vid: String(item) }));
  const release = jest.fn();
  const preloader = createNearbyPreloader({ keyOf: item => String(item), warm, release, delay: 50 });
  preloader.setFocus([0, 1, 2], 1, { enabled: true, ready: true, direction: 1 });
  await jest.advanceTimersByTimeAsync(50);
  expect(warm.mock.calls.map(([item]) => item)).toEqual([2, 0]);

  expect(preloader.refreshKey('2')).toBe(true);
  await jest.advanceTimersByTimeAsync(50);
  expect(warm.mock.calls.map(([item]) => item)).toEqual([2, 0, 2]);
  expect(release).not.toHaveBeenCalled();
  preloader.dispose();
});

test('near-end check rewarms only when a pause outlasts the next source validity', async () => {
  jest.useFakeTimers();
  const warm = jest.fn(async item => ({ vid: String(item), expiresAt: Date.now() + 45000 }));
  const preloader = createNearbyPreloader({ keyOf: item => String(item), warm, delay: 50 });
  preloader.setFocus([0, 1, 2], 1, { enabled: true, ready: true, direction: 1 });
  await jest.advanceTimersByTimeAsync(50);
  expect(warm.mock.calls.map(([item]) => item)).toEqual([2, 0]);

  expect(preloader.refreshKey('2', 35000)).toBe(false);
  await jest.advanceTimersByTimeAsync(10000);
  expect(warm).toHaveBeenCalledTimes(2);

  // Playback remained near the end while paused; the original warm source is
  // now too old to cover the remaining 30 seconds plus a small safety margin.
  expect(preloader.refreshKey('2', 35000)).toBe(true);
  await jest.advanceTimersByTimeAsync(50);
  expect(warm.mock.calls.map(([item]) => item)).toEqual([2, 0, 2]);
  expect(preloader.refreshKey('2', 35000)).toBe(false);
  preloader.dispose();
});

test('brief buffering keeps nearby preload; persistent buffering yields to the current video', () => {
  jest.useFakeTimers();
  const changes = jest.fn();
  const gate = createPlaybackPreloadGate(changes, 600);
  gate.buffer(true); // Buffering before the first frame must not start preloading.
  jest.advanceTimersByTime(1000);
  expect(changes).not.toHaveBeenCalled();

  gate.frameReady();
  gate.buffer(true);
  jest.advanceTimersByTime(300);
  gate.buffer(false);
  jest.advanceTimersByTime(600);
  expect(changes.mock.calls).toEqual([[true]]);

  gate.buffer(true);
  jest.advanceTimersByTime(600);
  expect(changes.mock.calls).toEqual([[true], [false]]);
  gate.buffer(false);
  expect(changes.mock.calls).toEqual([[true], [false], [true]]);

  gate.buffer(true);
  gate.reset();
  jest.advanceTimersByTime(600);
  expect(changes.mock.calls).toEqual([[true], [false], [true], [false]]);
  gate.dispose();
});
