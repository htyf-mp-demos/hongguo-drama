jest.mock('axios', () => ({
  get: jest.fn(async (_url, options) => {
    const [, first, last] = /^bytes=(\d+)-(\d+)$/.exec(options.headers.Range);
    const start = Number(first);
    const end = Math.min(Number(last), 1023);
    return { status: 206, headers: { 'content-range': `bytes ${start}-${end}/1024` },
      data: Buffer.alloc(end - start + 1) };
  }),
}));
jest.mock('react-native-nitro-http-server', () => {
  const instances = [];
  let failNextStart = false;
  class HttpServer {
    constructor() {
      this.start = jest.fn(async (_port, handler) => {
        if (failNextStart) { failNextStart = false; throw new Error('listen failed'); }
        this.handler = handler;
        return 41000 + instances.length;
      });
      this.stop = jest.fn(async () => {});
      instances.push(this);
    }
  }
  return { HttpServer, instances, failNextStart: () => { failNextStart = true; } };
});
jest.mock('../packages/hongguo-media/src/runtime', () => {
  let nextToken = 0;
  return { crypto: { randomBytes: () => Buffer.alloc(16, ++nextToken) } };
});
jest.mock('../packages/hongguo-media/src/app-source', () => ({
  fetchAppPlayUrl: jest.fn(async vid => ({ url: 'https://cdn.example/video.mp4', contentKey: '', vid: String(vid) })),
}));
jest.mock('../packages/hongguo-media/src/rn-file', () => ({
  prepareEpisode: jest.fn(),
}));
jest.mock('../packages/hongguo-media/src/range-stream', () => ({
  parsePlayerRange: jest.requireActual('../packages/hongguo-media/src/range-stream').parsePlayerRange,
  exactArrayBuffer: jest.requireActual('../packages/hongguo-media/src/range-stream').exactArrayBuffer,
  MAX_RESPONSE_BYTES: 32 * 1024 * 1024,
  prepareRangePlan: jest.fn(async () => ({ size: 1024 })),
  readPlannedRange: jest.fn(async (_plan, start, end) => Buffer.alloc(end - start + 1)),
  readPlannedRangeWithPrefix: jest.fn(async (_plan, start, end) => Buffer.alloc(end - start + 1, 5)),
}));
jest.mock('../packages/hongguo-media/src/rn-cache', () => ({
  getCachedVideo: jest.fn(async () => null),
  isVideoCached: jest.fn(async () => false),
  storeCachedVideoBytes: jest.fn(async () => false),
  storeCachedVideoRange: jest.fn(async () => false),
  cancelPendingVideoCacheWrite: jest.fn(() => true),
  discardIncompleteVideoCache: jest.fn(() => true),
}));

const { instances, failNextStart } = require('react-native-nitro-http-server');
const { get: cdnGet } = require('axios');
const { fetchAppPlayUrl } = require('../packages/hongguo-media/src/app-source');
const { prepareEpisode } = require('../packages/hongguo-media/src/rn-file');
const { prepareRangePlan, readPlannedRange, readPlannedRangeWithPrefix } = require('../packages/hongguo-media/src/range-stream');
const { getCachedVideo, isVideoCached, storeCachedVideoRange, cancelPendingVideoCacheWrite,
  discardIncompleteVideoCache, storeCachedVideoBytes } = require('../packages/hongguo-media/src/rn-cache');
const { prepareStreamingEpisode, prefetchStreamingEpisode } = require('../packages/hongguo-media/src/rn-stream');

afterEach(() => jest.useRealTimers());

test('quick episode changes reuse the loopback server and idle playback closes it', async () => {
  jest.useFakeTimers();
  const first = await prepareStreamingEpisode('1');
  await first.dispose();
  expect(instances).toHaveLength(1);
  expect(instances[0].stop).not.toHaveBeenCalled();

  const second = await prepareStreamingEpisode('2');
  expect(instances).toHaveLength(1);
  expect(second.uri).toContain('127.0.0.1:41001');
  await second.dispose();
  await jest.advanceTimersByTimeAsync(2499);
  expect(instances[0].stop).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1);
  expect(instances[0].stop).toHaveBeenCalledTimes(1);

  const third = await prepareStreamingEpisode('3');
  expect(instances).toHaveLength(2);
  await third.dispose();
  await jest.advanceTimersByTimeAsync(2500);
  expect(instances[1].stop).toHaveBeenCalledTimes(1);
});

test('same-episode navigation reuses the source plan, but a failed plan is discarded', async () => {
  jest.useFakeTimers();
  fetchAppPlayUrl.mockClear();
  prepareRangePlan.mockClear();
  getCachedVideo.mockClear();
  cancelPendingVideoCacheWrite.mockClear();

  const feed = await prepareStreamingEpisode('11');
  expect(feed.playbackSource?.vid).toBe('11');
  const detail = await prepareStreamingEpisode('11');
  expect(fetchAppPlayUrl).toHaveBeenCalledTimes(1);
  expect(prepareRangePlan).toHaveBeenCalledTimes(1);
  expect(getCachedVideo).toHaveBeenCalledTimes(2);
  expect(getCachedVideo.mock.calls[1][1]).toEqual({ waitPending: false });
  await feed.dispose();
  await detail.dispose();

  const reopened = await prepareStreamingEpisode('11');
  expect(fetchAppPlayUrl).toHaveBeenCalledTimes(1);
  expect(getCachedVideo.mock.calls[2][1]).toEqual({ waitPending: false });
  reopened.discardSource();
  expect(cancelPendingVideoCacheWrite).toHaveBeenCalledWith('11');
  await reopened.dispose();

  const afterFailure = await prepareStreamingEpisode('11');
  expect(fetchAppPlayUrl).toHaveBeenCalledTimes(2);
  expect(prepareRangePlan).toHaveBeenCalledTimes(2);
  await afterFailure.dispose();
  await jest.advanceTimersByTimeAsync(2500);
});

test('a recently closed session can warm its missing prefix without another source request', async () => {
  jest.useFakeTimers();
  fetchAppPlayUrl.mockClear();
  const first = await prepareStreamingEpisode('12');
  await first.dispose();
  const warmed = await prefetchStreamingEpisode('12');
  expect(warmed.bytes).toBe(1024);
  expect(isVideoCached).toHaveBeenCalledWith('12', { includePending: true, includeStaged: false });
  expect(fetchAppPlayUrl).toHaveBeenCalledTimes(1);
  const second = await prepareStreamingEpisode('12');
  expect(fetchAppPlayUrl).toHaveBeenCalledTimes(1);
  await second.dispose();
  await jest.advanceTimersByTimeAsync(2500);
});

test('a nearby episode with only an incomplete range cache is still prewarmed', async () => {
  jest.useFakeTimers();
  fetchAppPlayUrl.mockClear();
  isVideoCached.mockImplementationOnce(async (_vid, options) => {
    expect(options).toEqual({ includePending: true, includeStaged: false });
    return false;
  });
  const warmed = await prefetchStreamingEpisode('16');
  expect(warmed.bytes).toBe(1024);
  const playing = await prepareStreamingEpisode('16');
  expect(fetchAppPlayUrl).toHaveBeenCalledTimes(1);
  await playing.dispose();
  await jest.advanceTimersByTimeAsync(2500);
});

test('the nearest small episode can warm its complete cleartext bytes before playback', async () => {
  readPlannedRange.mockClear();
  prepareRangePlan.mockImplementationOnce(async () => ({ size: 2 * 1024 * 1024 }));
  const warmed = await prefetchStreamingEpisode('90', { full: true });
  expect(readPlannedRange).toHaveBeenCalledWith(expect.anything(), 0, 2 * 1024 * 1024 - 1,
    expect.any(Function), undefined);
  expect(warmed).toMatchObject({ vid: '90', bytes: 2 * 1024 * 1024, full: true });
  expect(warmed.expiresAt).toBe(Infinity);
});

test('a fully warmed nearest episode is saved and opens as a local cached file', async () => {
  storeCachedVideoBytes.mockClear().mockResolvedValueOnce(true);
  getCachedVideo.mockResolvedValueOnce({ uri: 'file:///cache/96.mp4', mode: 'cache',
    size: 2 * 1024 * 1024, dispose: async () => {} });
  prepareRangePlan.mockImplementationOnce(async () => ({ size: 2 * 1024 * 1024 }));
  const warmed = await prefetchStreamingEpisode('96', { full: true, label: '测试 · 第 96 集' });
  expect(storeCachedVideoBytes).toHaveBeenCalledWith('96', expect.objectContaining({
    length: 2 * 1024 * 1024,
  }), '测试 · 第 96 集', undefined, undefined);
  expect(warmed).toMatchObject({ vid: '96', full: true, cached: true });
  const playing = await prepareStreamingEpisode('96');
  expect(playing).toMatchObject({ uri: 'file:///cache/96.mp4', mode: 'cache' });
  await playing.dispose();
});

test('a nearest episode above the stream limit is fully cached before playback', async () => {
  const size = 40 * 1024 * 1024;
  const dispose = jest.fn(async () => {});
  cdnGet.mockImplementationOnce(async () => ({ status: 206,
    headers: { 'content-range': `bytes 0-4095/${size}` }, data: Buffer.alloc(4096) }));
  prepareEpisode.mockClear().mockResolvedValueOnce({ mode: 'cache',
    uri: 'file:///cache/large.mp4', dispose });
  getCachedVideo.mockResolvedValueOnce({ mode: 'cache', uri: 'file:///cache/large.mp4',
    size, dispose: async () => {} });

  const warmed = await prefetchStreamingEpisode('201', { full: true, label: '大剧 · 第 1 集' });
  expect(prepareEpisode).toHaveBeenCalledWith('201', expect.objectContaining({
    label: '大剧 · 第 1 集', playbackSource: expect.objectContaining({ vid: '201' }),
  }));
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(warmed).toMatchObject({ vid: '201', full: true, cached: true });
  const playing = await prepareStreamingEpisode('201');
  expect(playing).toMatchObject({ mode: 'cache', uri: 'file:///cache/large.mp4' });
  await playing.dispose();
});

test('a streamable 20 MiB nearest episode is cached as a file without keeping a full JS buffer', async () => {
  const size = 20 * 1024 * 1024;
  const dispose = jest.fn(async () => {});
  prepareRangePlan.mockImplementationOnce(async () => ({ size }));
  prepareEpisode.mockClear().mockResolvedValueOnce({ mode: 'cache', size,
    uri: 'file:///cache/203.mp4', dispose });
  readPlannedRange.mockClear();

  const warmed = await prefetchStreamingEpisode('203', { full: true });
  expect(prepareEpisode).toHaveBeenCalledWith('203', expect.objectContaining({
    playbackSource: expect.objectContaining({ vid: '203' }),
  }));
  expect(readPlannedRange).not.toHaveBeenCalled();
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(warmed).toMatchObject({ vid: '203', bytes: size, full: true, cached: true });
});

test('a 20 MiB prefix is promoted to a cached file when it becomes nearest', async () => {
  const size = 20 * 1024 * 1024;
  fetchAppPlayUrl.mockClear();
  prepareRangePlan.mockImplementationOnce(async () => ({ size }));
  prepareEpisode.mockClear().mockResolvedValueOnce({ mode: 'cache', size,
    uri: 'file:///cache/205.mp4', dispose: async () => {} });

  const partial = await prefetchStreamingEpisode('205');
  expect(partial).toMatchObject({ bytes: 256 * 1024, full: false, fullAttempted: false });
  const promoted = await prefetchStreamingEpisode('205', { full: true });
  expect(promoted).toMatchObject({ bytes: size, full: true, cached: true });
  expect(prepareEpisode).toHaveBeenCalledTimes(1);
  expect(fetchAppPlayUrl).toHaveBeenCalledTimes(1);
});

test('a large source-only neighbor is promoted to a cached file without another lookup', async () => {
  const size = 40 * 1024 * 1024;
  fetchAppPlayUrl.mockClear();
  cdnGet.mockImplementationOnce(async () => ({ status: 206,
    headers: { 'content-range': `bytes 0-4095/${size}` }, data: Buffer.alloc(4096) }))
    .mockRejectedValueOnce(new Error('tail unavailable'));
  prepareEpisode.mockClear().mockResolvedValueOnce({ mode: 'cache', size,
    uri: 'file:///cache/206.mp4', dispose: async () => {} });

  const partial = await prefetchStreamingEpisode('206');
  expect(partial).toMatchObject({ full: false, fullAttempted: false });
  const promoted = await prefetchStreamingEpisode('206', { full: true });
  expect(promoted).toMatchObject({ bytes: size, full: true, cached: true });
  expect(prepareEpisode).toHaveBeenCalledTimes(1);
  expect(fetchAppPlayUrl).toHaveBeenCalledTimes(1);
});

test('a failed large-file prewarm retains a short streaming prefix', async () => {
  prepareRangePlan.mockImplementationOnce(async () => ({ size: 20 * 1024 * 1024 }));
  prepareEpisode.mockClear().mockRejectedValueOnce(new Error('离线'));
  readPlannedRange.mockClear();

  const warmed = await prefetchStreamingEpisode('204', { full: true });
  expect(prepareEpisode).toHaveBeenCalledTimes(1);
  expect(readPlannedRange).toHaveBeenCalledWith(expect.anything(), 0,
    256 * 1024 - 1, expect.any(Function), undefined);
  expect(warmed).toMatchObject({ vid: '204', bytes: 256 * 1024, full: false });
});

test('a rapid swipe cancels a large neighbor download before it is cached', async () => {
  const size = 40 * 1024 * 1024;
  const controller = new AbortController();
  cdnGet.mockImplementationOnce(async () => ({ status: 206,
    headers: { 'content-range': `bytes 0-4095/${size}` }, data: Buffer.alloc(4096) }));
  prepareEpisode.mockClear().mockImplementationOnce(async (_vid, { signal }) => {
    controller.abort();
    expect(signal.aborted).toBe(true);
    throw new Error('已取消下载');
  });
  await expect(prefetchStreamingEpisode('202', { signal: controller.signal, full: true }))
    .rejects.toThrow('已取消下载');
  expect(prepareEpisode).toHaveBeenCalledTimes(1);
});

test('a cancelled cache write keeps only a short source prefix for a focused handoff', async () => {
  fetchAppPlayUrl.mockClear();
  const controller = new AbortController();
  storeCachedVideoBytes.mockImplementationOnce(async (_vid, _bytes, _label, signal) => {
    expect(signal).toBe(controller.signal);
    controller.abort();
    return false;
  });
  prepareRangePlan.mockImplementationOnce(async () => ({ size: 2 * 1024 * 1024 }));
  const warmed = await prefetchStreamingEpisode('97', { signal: controller.signal, full: true });
  expect(warmed).toMatchObject({ vid: '97', bytes: 256 * 1024, full: false });
  const playing = await prepareStreamingEpisode('97');
  expect(fetchAppPlayUrl.mock.calls.filter(([vid]) => vid === '97')).toHaveLength(1);
  await playing.dispose();
});

test('a typical 9 MiB nearest episode is fully warmed before playback', async () => {
  readPlannedRange.mockClear();
  prepareRangePlan.mockImplementationOnce(async () => ({ size: 9 * 1024 * 1024 }));
  const warmed = await prefetchStreamingEpisode('91', { full: true });
  expect(readPlannedRange).toHaveBeenCalledWith(expect.anything(), 0, 9 * 1024 * 1024 - 1,
    expect.any(Function), undefined);
  expect(warmed).toMatchObject({ vid: '91', bytes: 9 * 1024 * 1024, full: true });
});

test('episodes above 16 MiB keep bounded prefix warming', async () => {
  readPlannedRange.mockClear();
  prepareRangePlan.mockImplementationOnce(async () => ({ size: 17 * 1024 * 1024 }));
  const warmed = await prefetchStreamingEpisode('93', { full: true });
  expect(readPlannedRange).toHaveBeenCalledWith(expect.anything(), 0, 256 * 1024 - 1,
    expect.any(Function), undefined);
  expect(warmed).toMatchObject({ vid: '93', bytes: 256 * 1024, full: false });
});

test('a new full nearest warm demotes the old full buffer and can promote it again', async () => {
  fetchAppPlayUrl.mockClear();
  readPlannedRange.mockClear();
  readPlannedRangeWithPrefix.mockClear();
  prepareRangePlan.mockImplementationOnce(async () => ({ size: 9 * 1024 * 1024 }))
    .mockImplementationOnce(async () => ({ size: 9 * 1024 * 1024 }));
  await prefetchStreamingEpisode('94', { full: true });
  await prefetchStreamingEpisode('95', { full: true });
  const refreshed = await prefetchStreamingEpisode('94', { full: true });
  expect(refreshed).toMatchObject({ vid: '94', bytes: 9 * 1024 * 1024, full: true });
  expect(readPlannedRangeWithPrefix).toHaveBeenCalledWith(expect.anything(), 0,
    9 * 1024 * 1024 - 1, expect.any(Function), undefined,
    expect.objectContaining({ length: 256 * 1024 }));
  expect(fetchAppPlayUrl.mock.calls.filter(([vid]) => vid === '94')).toHaveLength(1);
});

test('a partial neighbor is extended in place when promoted to nearest', async () => {
  fetchAppPlayUrl.mockClear();
  readPlannedRange.mockClear();
  readPlannedRangeWithPrefix.mockClear();
  prepareRangePlan.mockImplementationOnce(async () => ({ size: 2 * 1024 * 1024 }));
  const partial = await prefetchStreamingEpisode('92');
  expect(partial).toMatchObject({ bytes: 256 * 1024, full: false, fullAttempted: false });
  const complete = await prefetchStreamingEpisode('92', { full: true });
  expect(complete).toMatchObject({ bytes: 2 * 1024 * 1024, full: true, fullAttempted: true });
  expect(readPlannedRange.mock.calls.map(([, start, end]) => [start, end])).toEqual([
    [0, 256 * 1024 - 1],
  ]);
  expect(readPlannedRangeWithPrefix).toHaveBeenCalledWith(expect.anything(), 0,
    2 * 1024 * 1024 - 1, expect.any(Function), undefined, expect.any(Buffer));
  expect(fetchAppPlayUrl).toHaveBeenCalledTimes(1);
});

test('an almost-expired neighbor is refreshed before a near-end handoff', async () => {
  jest.useFakeTimers();
  fetchAppPlayUrl.mockClear();
  prepareRangePlan.mockImplementationOnce(async () => ({ size: 1024 * 1024 }))
    .mockImplementationOnce(async () => ({ size: 1024 * 1024 }));
  const first = await prefetchStreamingEpisode('30');
  expect(first.expiresAt).toBe(Date.now() + 45000);
  const reused = await prefetchStreamingEpisode('30');
  expect(reused.expiresAt).toBe(first.expiresAt);
  expect(fetchAppPlayUrl).toHaveBeenCalledTimes(1);

  await jest.advanceTimersByTimeAsync(11000);
  const refreshed = await prefetchStreamingEpisode('30');
  expect(refreshed.expiresAt).toBe(Date.now() + 45000);
  expect(fetchAppPlayUrl).toHaveBeenCalledTimes(2);
});

test('closing the previous episode preserves the next episode source after four neighbors warm', async () => {
  jest.useFakeTimers();
  fetchAppPlayUrl.mockClear();
  const previous = await prepareStreamingEpisode('71');
  for (const vid of ['72', '70', '73', '69']) await prefetchStreamingEpisode(vid);
  expect(fetchAppPlayUrl.mock.calls.filter(([vid]) => vid === '72')).toHaveLength(1);

  await previous.dispose();
  const next = await prepareStreamingEpisode('72');
  expect(fetchAppPlayUrl.mock.calls.filter(([vid]) => vid === '72')).toHaveLength(1);
  await next.dispose();
  await jest.advanceTimersByTimeAsync(2500);
});

test('one bounded probe supplies both the CDN size and MP4 head reads', async () => {
  jest.useFakeTimers();
  cdnGet.mockClear();
  prepareRangePlan.mockImplementationOnce(async (total, readAt) => {
    expect(total).toBe(1024);
    const first = await readAt(0, 16);
    first[0] = 255;
    expect(await readAt(0, 16)).toEqual(Buffer.alloc(16));
    expect(await readAt(32, 16)).toEqual(Buffer.alloc(16));
    return { size: 1024 };
  });
  const prepared = await prepareStreamingEpisode('13');
  expect(cdnGet).toHaveBeenCalledTimes(1);
  expect(cdnGet.mock.calls[0][1].headers.Range).toBe('bytes=0-4095');
  await prepared.dispose();
  await jest.advanceTimersByTimeAsync(2500);
});

test('a truncated probe is accepted only when the CDN reached EOF', async () => {
  cdnGet.mockImplementationOnce(async () => ({ status: 206,
    headers: { 'content-range': 'bytes 0-200/1024' }, data: Buffer.alloc(201) }));
  await expect(prepareStreamingEpisode('14')).rejects.toThrow('CDN 视频 Range 响应无效');
});

test('an oversized Range probe aborts early so whole-file fallback can start', async () => {
  let signal;
  cdnGet.mockImplementationOnce(async (_url, options) => {
    signal = options.signal;
    options.onDownloadProgress({ loaded: 65 * 1024 });
    throw new Error('request aborted');
  });
  await expect(prepareStreamingEpisode('25')).rejects.toMatchObject({ code: 'RANGE_UNSUPPORTED' });
  expect(signal.aborted).toBe(true);
});

test('a probe with an oversized advertised body aborts before receiving it', async () => {
  let signal;
  cdnGet.mockImplementationOnce(async (_url, options) => {
    signal = options.signal;
    options.onDownloadProgress({ loaded: 1024, total: 1024 * 1024 });
    throw new Error('request aborted');
  });
  await expect(prepareStreamingEpisode('26')).rejects.toMatchObject({ code: 'RANGE_UNSUPPORTED' });
  expect(signal.aborted).toBe(true);
});

test('a failed Range probe carries the already fetched source into whole-file fallback', async () => {
  fetchAppPlayUrl.mockClear();
  cdnGet.mockImplementationOnce(async () => ({ status: 200, headers: {}, data: Buffer.alloc(1024) }));
  let failure;
  try { await prepareStreamingEpisode('18'); } catch (error) { failure = error; }
  expect(failure?.code).toBe('RANGE_UNSUPPORTED');
  expect(failure.playbackSource).toEqual({
    vid: '18', url: 'https://cdn.example/video.mp4', contentKey: '',
  });
  expect(fetchAppPlayUrl).toHaveBeenCalledTimes(1);
});

test('an oversized nearby video reuses its warmed source for whole-file playback', async () => {
  fetchAppPlayUrl.mockClear();
  cdnGet.mockClear();
  const total = 40 * 1024 * 1024;
  cdnGet.mockImplementationOnce(async () => ({ status: 206,
    headers: { 'content-range': `bytes 0-4095/${total}` }, data: Buffer.alloc(4096) }));

  const warmed = await prefetchStreamingEpisode('27');
  expect(warmed).toMatchObject({ vid: '27', bytes: 0 });
  await expect(prepareStreamingEpisode('27')).rejects.toMatchObject({
    code: 'RANGE_UNSUPPORTED',
    playbackSource: { vid: '27', url: 'https://cdn.example/video.mp4' },
  });
  expect(fetchAppPlayUrl).toHaveBeenCalledTimes(1);
  expect(cdnGet).toHaveBeenCalledTimes(2);
});

test('an oversized neighbor carries a bounded encrypted tail into whole-file playback', async () => {
  fetchAppPlayUrl.mockClear();
  cdnGet.mockClear();
  const total = 40 * 1024 * 1024;
  const tailBytes = 2 * 1024 * 1024;
  cdnGet.mockImplementationOnce(async () => ({ status: 206,
    headers: { 'content-range': `bytes 0-4095/${total}` }, data: Buffer.alloc(4096) }));
  cdnGet.mockImplementationOnce(async (_url, options) => {
    expect(options.headers.Range).toBe(`bytes=${total - tailBytes}-${total - 1}`);
    return { status: 206, headers: {
      'content-range': `bytes ${total - tailBytes}-${total - 1}/${total}`,
      etag: '"episode-v1"',
    }, data: Buffer.alloc(tailBytes, 7) };
  });
  const warmed = await prefetchStreamingEpisode('28');
  expect(warmed).toMatchObject({ vid: '28', bytes: tailBytes });
  let failure;
  try { await prepareStreamingEpisode('28'); } catch (error) { failure = error; }
  expect(failure?.code).toBe('RANGE_UNSUPPORTED');
  const tail = failure.playbackSource.prefetchedTail;
  expect(tail).toMatchObject({ url: 'https://cdn.example/video.mp4',
    total, offset: total - tailBytes, validator: '"episode-v1"', validatorHeader: 'etag' });
  expect(tail.bytes).toEqual(Buffer.alloc(tailBytes, 7));
  expect(fetchAppPlayUrl).toHaveBeenCalledTimes(1);
});

test('cancelling an oversized tail preload does not retain a stale source', async () => {
  jest.useFakeTimers();
  fetchAppPlayUrl.mockClear();
  const total = 40 * 1024 * 1024;
  const controller = new AbortController();
  cdnGet.mockImplementationOnce(async () => ({ status: 206,
    headers: { 'content-range': `bytes 0-4095/${total}` }, data: Buffer.alloc(4096) }));
  cdnGet.mockImplementationOnce(async () => {
    controller.abort();
    throw new Error('cancelled');
  });
  await expect(prefetchStreamingEpisode('29', { signal: controller.signal })).rejects.toThrow('cancelled');
  const playing = await prepareStreamingEpisode('29');
  expect(fetchAppPlayUrl.mock.calls.filter(([vid]) => vid === '29')).toHaveLength(2);
  await playing.dispose();
  await jest.advanceTimersByTimeAsync(2500);
});

test('player byte ranges are staged for cache and an abandoned partial is released', async () => {
  jest.useFakeTimers();
  storeCachedVideoRange.mockClear();
  discardIncompleteVideoCache.mockClear();
  const playing = await prepareStreamingEpisode('15');
  const path = new URL(playing.uri).pathname;
  const server = instances.at(-1);
  const response = await server.handler({ path, method: 'GET', headers: { range: 'bytes=100-199' },
    signal: { aborted: false } });
  expect(response.statusCode).toBe(206);
  expect(Buffer.from(response.body)).toEqual(Buffer.alloc(100, 5));
  expect(storeCachedVideoRange).toHaveBeenCalledWith('15', 100, Buffer.alloc(100, 5), 1024, undefined, undefined);
  await playing.dispose();
  await jest.advanceTimersByTimeAsync(2500);
  expect(discardIncompleteVideoCache).toHaveBeenCalledWith('15');
});

test('closing a video session aborts its in-flight player range', async () => {
  jest.useFakeTimers();
  storeCachedVideoRange.mockClear();
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  let observedSignal;
  readPlannedRangeWithPrefix.mockImplementationOnce((_plan, _start, _end, _readAt, signal) => {
    observedSignal = signal;
    entered();
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
    });
  });
  const playing = await prepareStreamingEpisode('23');
  const server = instances.at(-1);
  const response = server.handler({ path: new URL(playing.uri).pathname, method: 'GET',
    headers: { range: 'bytes=0-1023' } });
  await started;
  await playing.dispose();
  expect(observedSignal.aborted).toBe(true);
  expect((await response).statusCode).toBe(499);
  expect(storeCachedVideoRange).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(2500);
});

test('a disconnected range cancels only that request and keeps its video session usable', async () => {
  jest.useFakeTimers();
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  readPlannedRangeWithPrefix.mockImplementationOnce((_plan, _start, _end, _readAt, signal) => {
    entered();
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('disconnected')), { once: true });
    });
  });
  const playing = await prepareStreamingEpisode('24');
  const server = instances.at(-1);
  const path = new URL(playing.uri).pathname;
  const disconnected = new AbortController();
  const abandoned = server.handler({ path, method: 'GET', headers: { range: 'bytes=0-99' },
    signal: disconnected.signal });
  await started;
  disconnected.abort();
  expect((await abandoned).statusCode).toBe(499);
  const next = await server.handler({ path, method: 'GET', headers: { range: 'bytes=100-199' } });
  expect(next.statusCode).toBe(206);
  await playing.dispose();
  await jest.advanceTimersByTimeAsync(2500);
});

test('a failed local listener also hands the fetched source to file fallback', async () => {
  jest.useFakeTimers();
  fetchAppPlayUrl.mockClear();
  failNextStart();
  let failure;
  try { await prepareStreamingEpisode('19'); } catch (error) { failure = error; }
  expect(failure?.message).toBe('listen failed');
  expect(failure.playbackSource?.vid).toBe('19');
  expect(fetchAppPlayUrl).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(2500);
});

test('changing quality keeps the original video ID but isolates plans and cached files', async () => {
  jest.useFakeTimers();
  fetchAppPlayUrl.mockClear();
  getCachedVideo.mockClear();
  const auto = await prepareStreamingEpisode('3001');
  const fixed = await prepareStreamingEpisode('3001', { quality: '540p' });
  const again = await prepareStreamingEpisode('3001', { quality: '540p' });
  expect(fetchAppPlayUrl.mock.calls.map(([vid]) => vid)).toEqual(['3001', '3001']);
  expect(fetchAppPlayUrl.mock.calls[1][1].quality).toBe('540p');
  expect(getCachedVideo.mock.calls.map(([key]) => key)).toEqual(['3001', '3001-540p', '3001-540p']);
  await Promise.all([auto.dispose(), fixed.dispose(), again.dispose()]);
  await jest.advanceTimersByTimeAsync(2500);
});
