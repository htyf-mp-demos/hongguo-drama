jest.mock('@dr.pogodin/react-native-fs', () => ({
  CachesDirectoryPath: '/cache',
  exists: jest.fn(), unlink: jest.fn(), downloadFile: jest.fn(), stopDownload: jest.fn(),
  stat: jest.fn(), moveFile: jest.fn(), appendFile: jest.fn(),
}));
jest.mock('../packages/hongguo-media/src/runtime', () => ({
  crypto: { randomUUID: () => 'test-file' },
}));
jest.mock('../packages/hongguo-media/src/app-source', () => ({
  fetchAppPlayUrl: jest.fn(),
  checkedPlaybackUrl: jest.fn(),
}));
jest.mock('../packages/hongguo-media/src/local-mp4', () => ({ rewriteLocalMp4: jest.fn() }));
jest.mock('../packages/hongguo-media/src/rn-cache', () => ({
  VIDEO_CACHE_ROOT: '/cache/video',
  getCachedVideo: jest.fn(), adoptCachedVideoFile: jest.fn(),
}));

const FS = require('@dr.pogodin/react-native-fs');
const { fetchAppPlayUrl, checkedPlaybackUrl } = require('../packages/hongguo-media/src/app-source');
const { getCachedVideo, adoptCachedVideoFile } = require('../packages/hongguo-media/src/rn-cache');
const { prepareEpisode } = require('../packages/hongguo-media/src/rn-file');

beforeEach(() => {
  jest.resetAllMocks();
  checkedPlaybackUrl.mockImplementation(url => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'qznovelvod.com') throw new Error('unsafe playback URL');
    return parsed.href;
  });
  FS.exists.mockResolvedValue(false);
  FS.stat.mockResolvedValue({ size: 12 });
  FS.moveFile.mockResolvedValue();
  FS.downloadFile.mockImplementation(() => ({ jobId: 1,
    promise: Promise.resolve({ statusCode: 200, bytesWritten: 12 }) }));
  getCachedVideo.mockResolvedValue(null);
  adoptCachedVideoFile.mockResolvedValue({ uri: 'file:///cache/video/11.mp4', mode: 'cache' });
  fetchAppPlayUrl.mockImplementation(async vid => ({ vid: String(vid), url: 'https://qznovelvod.com/fresh.mp4' }));
});

test('whole-file fallback reuses the matching playback source without another API lookup', async () => {
  const hint = { vid: '11', url: 'https://qznovelvod.com/hinted.mp4' };
  const result = await prepareEpisode('11', { playbackSource: hint });
  expect(result.mode).toBe('cache');
  expect(fetchAppPlayUrl).not.toHaveBeenCalled();
  expect(FS.downloadFile).toHaveBeenCalledTimes(1);
  expect(FS.downloadFile.mock.calls[0][0].fromUrl).toBe(hint.url);
});

test('an expired hinted URL refreshes the source after its download fails', async () => {
  FS.downloadFile.mockImplementationOnce(() => ({ jobId: 1,
    promise: Promise.resolve({ statusCode: 403, bytesWritten: 0 }) }));
  const result = await prepareEpisode('11', {
    playbackSource: { vid: '11', url: 'https://qznovelvod.com/expired.mp4' },
  });
  expect(result.mode).toBe('cache');
  expect(fetchAppPlayUrl).toHaveBeenCalledTimes(1);
  expect(FS.downloadFile.mock.calls.map(([options]) => options.fromUrl)).toEqual([
    'https://qznovelvod.com/expired.mp4', 'https://qznovelvod.com/fresh.mp4',
  ]);
});

test('a source hint from another episode is ignored', async () => {
  await prepareEpisode('11', { playbackSource: { vid: '12', url: 'https://qznovelvod.com/wrong.mp4' } });
  expect(fetchAppPlayUrl).toHaveBeenCalledTimes(1);
  expect(FS.downloadFile.mock.calls[0][0].fromUrl).toBe('https://qznovelvod.com/fresh.mp4');
});

test('a source hint with an unapproved host is ignored', async () => {
  await prepareEpisode('11', { playbackSource: { vid: '11', url: 'https://other.example/video.mp4' } });
  expect(fetchAppPlayUrl).toHaveBeenCalledTimes(1);
  expect(FS.downloadFile.mock.calls[0][0].fromUrl).toBe('https://qznovelvod.com/fresh.mp4');
});

test('whole-file fallback resumes after a prefetched encrypted tail', async () => {
  const url = 'https://qznovelvod.com/hinted.mp4';
  const tail = Buffer.from([9, 8, 7, 6]);
  FS.downloadFile.mockImplementationOnce(() => ({ jobId: 1,
    promise: Promise.resolve({ statusCode: 206, bytesWritten: 8,
      headers: { 'Content-Range': 'bytes 0-7/12', ETag: '"same"' } }) }));
  await prepareEpisode('11', { playbackSource: {
    vid: '11', url, prefetchedTail: { url, total: 12, offset: 8, bytes: tail,
      validator: '"same"', validatorHeader: 'etag' },
  } });
  expect(FS.downloadFile).toHaveBeenCalledTimes(1);
  expect(FS.downloadFile.mock.calls[0][0].headers.Range).toBe('bytes=0-7');
  expect(FS.downloadFile.mock.calls[0][0].headers['If-Range']).toBe('"same"');
  expect(FS.appendFile).toHaveBeenCalledWith('/cache/video/hongguo-test-file.download.part',
    tail.toString('base64'), 'base64');
  expect(fetchAppPlayUrl).not.toHaveBeenCalled();
});

test('an invalid resumed range safely retries the original whole-file download', async () => {
  const url = 'https://qznovelvod.com/hinted.mp4';
  FS.downloadFile.mockImplementationOnce(() => ({ jobId: 1,
    promise: Promise.resolve({ statusCode: 206, bytesWritten: 8,
      headers: { 'Content-Range': 'bytes 1-8/12' } }) }));
  await prepareEpisode('11', { playbackSource: {
    vid: '11', url, prefetchedTail: { url, total: 12, offset: 8, bytes: Buffer.alloc(4) },
  } });
  expect(FS.downloadFile).toHaveBeenCalledTimes(2);
  expect(FS.downloadFile.mock.calls[1][0].headers.Range).toBeUndefined();
  expect(FS.appendFile).not.toHaveBeenCalled();
});

test('a changed CDN entity discards the prefetched tail and downloads a fresh whole file', async () => {
  const url = 'https://qznovelvod.com/hinted.mp4';
  FS.downloadFile.mockImplementationOnce(() => ({ jobId: 1,
    promise: Promise.resolve({ statusCode: 206, bytesWritten: 8,
      headers: { 'Content-Range': 'bytes 0-7/12', ETag: '"new"' } }) }));
  await prepareEpisode('11', { playbackSource: {
    vid: '11', url, prefetchedTail: { url, total: 12, offset: 8,
      bytes: Buffer.alloc(4), validator: '"old"', validatorHeader: 'etag' },
  } });
  expect(FS.downloadFile).toHaveBeenCalledTimes(2);
  expect(FS.downloadFile.mock.calls[0][0].headers['If-Range']).toBe('"old"');
  expect(FS.downloadFile.mock.calls[1][0].headers.Range).toBeUndefined();
  expect(FS.appendFile).not.toHaveBeenCalled();
});

test('a stalled iOS connection is stopped and a late native callback cannot affect the next URL', async () => {
  jest.useFakeTimers();
  try {
    let stale;
    FS.downloadFile.mockImplementationOnce(options => {
      stale = options;
      return { jobId: 7, promise: new Promise(() => {}) };
    });
    const first = { vid: '11', url: 'https://qznovelvod.com/first.mp4' };
    const second = { ...first, url: 'https://qznovelvod.com/second.mp4' };
    const onProgress = jest.fn();
    const pending = prepareEpisode('11', { playbackSource: { ...first, variants: [first, second] }, onProgress });
    await jest.advanceTimersByTimeAsync(5500);
    await expect(pending).resolves.toHaveProperty('mode', 'cache');
    expect(FS.stopDownload).toHaveBeenCalledWith(7);
    expect(FS.downloadFile).toHaveBeenCalledTimes(2);
    onProgress.mockClear();
    stale.progress({ bytesWritten: 20, contentLength: 50 });
    expect(onProgress).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  } finally { jest.useRealTimers(); }
});

test('slow progress extends the read timer, then cancellation ends the wait without a retry', async () => {
  jest.useFakeTimers();
  try {
    const controller = new AbortController();
    FS.downloadFile.mockReturnValueOnce({ jobId: 8, promise: new Promise(() => {}) });
    const pending = prepareEpisode('11', { signal: controller.signal });
    const check = expect(pending).rejects.toMatchObject({ code: 'ERR_CANCELED' });
    await jest.advanceTimersByTimeAsync(4000);
    FS.downloadFile.mock.calls[0][0].progress({ bytesWritten: 20, contentLength: 30 });
    await jest.advanceTimersByTimeAsync(9000);
    expect(FS.stopDownload).not.toHaveBeenCalled();
    controller.abort();
    await check;
    expect(FS.stopDownload).toHaveBeenCalledWith(8);
    expect(FS.downloadFile).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  } finally { jest.useRealTimers(); }
});

test('the entire fallback list has a shared startup deadline', async () => {
  jest.useFakeTimers();
  try {
    FS.downloadFile.mockReturnValue({ jobId: 9, promise: new Promise(() => {}) });
    const variants = Array.from({ length: 12 }, (_, i) => ({ vid: '11', url: 'https://qznovelvod.com/' + i + '.mp4' }));
    const pending = prepareEpisode('11', { playbackSource: { ...variants[0], variants } });
    const check = expect(pending).rejects.toMatchObject({ code: 'ETIMEDOUT' });
    await jest.advanceTimersByTimeAsync(24000);
    await check;
    expect(FS.downloadFile).toHaveBeenCalledTimes(5);
    expect(fetchAppPlayUrl).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  } finally { jest.useRealTimers(); }
});
