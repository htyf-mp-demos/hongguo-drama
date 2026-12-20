const { prepareWithFileFallback } = require('../src/playback-source-fallback');

test.each([
  { code: 'BUSINESS_REJECTED' }, { code: 'DEVICE_REGISTRATION_FAILED' },
  { code: 'QUALITY_UNAVAILABLE' }, { code: 'NO_COMPATIBLE_SOURCE' },
  { code: 'SECURITY_BLOCKED' }, { code: 'EMPTY_RESPONSE' },
  { status: 403 }, { response: { status: 429 } },
])('source rejection stops automatic whole-file retries: %j', async details => {
  const failure = Object.assign(new Error('rejected'), details);
  const media = { prepareStreamingEpisode: jest.fn().mockRejectedValue(failure), prepareEpisode: jest.fn() };
  await expect(prepareWithFileFallback(media, '123', {})).rejects.toBe(failure);
  expect(media.prepareEpisode).not.toHaveBeenCalled();
});

test('a Range failure reuses the selected source and cancellation prevents fallback', async () => {
  const playbackSource = { vid: '123', url: 'https://qznovelvod.com/file.mp4' };
  const failure = Object.assign(new Error('Range unavailable'), { code: 'RANGE_UNSUPPORTED', playbackSource });
  const media = { prepareStreamingEpisode: jest.fn().mockRejectedValue(failure), prepareEpisode: jest.fn().mockResolvedValue({ uri: 'file://ok' }) };
  const onFallback = jest.fn();
  expect(await prepareWithFileFallback(media, '123', {}, onFallback)).toEqual({ uri: 'file://ok' });
  expect(media.prepareEpisode).toHaveBeenCalledWith('123', { playbackSource });
  expect(onFallback).toHaveBeenCalledTimes(1);
  const controller = new AbortController(); controller.abort();
  media.prepareEpisode.mockClear();
  await expect(prepareWithFileFallback(media, '123', { signal: controller.signal })).rejects.toBe(failure);
  expect(media.prepareEpisode).not.toHaveBeenCalled();
});

test('a CDN 403 after obtaining a source still allows the whole-file path', async () => {
  const playbackSource = { vid: '123' };
  const media = { prepareStreamingEpisode: jest.fn().mockRejectedValue(Object.assign(new Error('CDN denied'), { status: 403, playbackSource })),
    prepareEpisode: jest.fn().mockResolvedValue({ uri: 'file://ok' }) };
  await prepareWithFileFallback(media, '123', {});
  expect(media.prepareEpisode).toHaveBeenCalledWith('123', { playbackSource });
});
