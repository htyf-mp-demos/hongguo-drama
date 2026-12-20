const { cachedRoute, cachedEpisode } = require('../src/state/cached-episode');

const saved = { series_id: '12', vid: '7717114645307198488', episode_index: 81 };
const entry = suffix => ({ vid: saved.vid + suffix, size: 1200, label: '本机剧集' });

test('offline resume matches the complete video ID, never the visible title, partial file or episode number', () => {
  const unrelated = [entry('1'), entry('-540p.part'), entry('-360p/other'), { ...entry(''), size: 0 }];
  expect(cachedEpisode(unrelated, saved)).toBeNull();
  expect(cachedEpisode([entry('')], null)).toBeNull();
  expect(cachedEpisode([entry('')], { vid: 7717114645307198488 })).toBeNull();
  const row = entry('-360p');
  expect(cachedEpisode([...unrelated, row], saved)).toBe(row);
});

test('offline resume prefers the automatic cache then the highest available floor', () => {
  const choices = [entry('-360p'), entry('-720p'), entry('-540p')];
  expect(cachedEpisode(choices, saved)).toBe(choices[1]);
  expect(cachedEpisode([...choices, entry('')], saved).vid).toBe(saved.vid);
});

test('local player route passes a canonical cache key and no file path or remote source', () => {
  expect(cachedRoute({ ...entry('-540p'), uri: 'invalid', url: 'invalid' }, true)).toEqual({
    name: 'CachedEpisode', params: { cacheId: saved.vid + '-540p', title: '本机剧集', resume: true },
  });
  for (const vid of ['../12', 'file:///tmp/video', 'https://example.invalid', '123-240p', '123.mp4']) {
    expect(() => cachedRoute({ vid })).toThrow('无效的缓存编号');
  }
});
