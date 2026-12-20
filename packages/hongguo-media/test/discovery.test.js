require('../node');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createSearchDrama, createBrowseDrama } = require('../src/discovery');

test('catalog uses only the selected channel and never substitutes search results for a ranking', async () => {
  const calls = [];
  const browse = createBrowseDrama({
    app: async options => { calls.push(['app', options.page]); return { success: false, error: 'App unavailable' }; },
    web: async options => { calls.push(['web', options.page]); return { success: true, results: [] }; },
  });
  assert.equal((await browse({ category: 'hot-drama', page: 1 })).success, false);
  assert.deepEqual(calls, [['app', 1]]);
  assert.equal((await browse({ category: 'hot-drama', catalogChannel: 'web', page: 2 })).success, true);
  assert.deepEqual(calls, [['app', 1], ['web', 2]]);
  assert.equal((await browse({ catalogChannel: 'other' })).success, false);
});

test('search supplements and merges recent releases without changing web pagination', async () => {
  const search = createSearchDrama({
    web: async () => ({ results: [{ series_id: '1', series_title: '目标旧剧' }], hasMore: true }),
    newReleases: async () => ({ results: [{ series_id: '1', series_title: '目标旧剧', released_today: true }, { series_id: '2', series_title: '目标' }] }),
  });
  const result = await search('目标');
  assert.deepEqual(result.results.map(item => item.series_id), ['1', '2']);
  assert.equal(result.results[0].released_today, true);
  assert.equal(result.channel, 'web');
  assert.equal(result.hasMore, true);
});

test('App fallback keeps its own cursor on later pages and does not switch to website', async () => {
  const calls = [];
  const search = createSearchDrama({
    web: async () => { calls.push('web'); throw new Error('offline'); },
    app: async (_word, options) => { calls.push(options); return { results: [{ series_id: '1', series_title: '目标' }], channel: 'app', hasMore: true, cursor: { next_offset: 20 } }; },
  });
  const first = await search('目标');
  await search('目标', { page: 2, cursor: first.cursor, channel: first.channel });
  assert.deepEqual(calls, ['web', { page: 1, deadline: calls[1].deadline }, { page: 2, cursor: { next_offset: 20 } }]);
  await assert.rejects(search('目标', { page: 2 }), /重新搜索/);
});

test('punctuation retry finds a title and a partial supplement stays visible', async () => {
  const search = createSearchDrama({
    web: async word => ({ results: word === '新剧' ? [{ series_id: '2', series_title: '新剧' }] : [], hasMore: false }),
    newReleases: async () => { throw new Error('must not be called after exact match'); },
  });
  const result = await search('新 剧');
  assert.equal(result.results[0].fuzzy, true);
  const partial = createSearchDrama({ web: async () => ({ results: [{ series_id: '1', series_title: '其他目标' }] }), newReleases: async () => ({ results: [], partial: true }) });
  assert.match((await partial('目标')).notice, /部分/);
});

test('failed search does not present an empty list as a confirmed no-match', async () => {
  const search = createSearchDrama({ web: async () => { throw new Error('web'); }, app: async () => { throw new Error('app'); }, newReleases: async () => { throw new Error('new'); } });
  await assert.rejects(search('目标'), /未完成/);
});

test('an incomplete supplement cannot hide a known next search page', async () => {
  const search = createSearchDrama({ web: async () => ({ results: [], hasMore: true }),
    newReleases: async () => { throw new Error('unavailable'); } });
  const result = await search('目标');
  assert.equal(result.hasMore, true);
  assert.equal(result.partial, true);
  assert.deepEqual(result.results, []);
});
