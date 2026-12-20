require('../node');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSeasonFinder } = require('../src/season-finder');
const { seasonTitle } = require('../src/watch-history-seasons');
const current = { series_id: '100002', series_title: '明月第二季' };
const first = { series_id: '100001', series_title: '明月', cover: 'https://example.com/a.jpg', content_type: '1003' };
const third = { series_id: '100003', series_title: '明月第三季', cover: 'https://example.com/b.jpg', content_type: '1004' };

test('previous and next season searches keep exact families and card metadata', async () => {
  const queries = [];
  const find = createSeasonFinder(async (keyword, options) => {
    queries.push({ keyword, deadline: options.deadline });
    return { results: [first, third, { series_id: '100004', series_title: '明月传第三季' },
      { series_id: 'other:3', series_title: '明月第三季' }] };
  });
  const deadline = Date.now() + 10000;
  const previous = await find(current, [first], { direction: 'prev', deadline });
  assert.deepEqual(previous.results.map(item => item.series_id), ['100001']);
  assert.equal(previous.results[0].content_type, '1003');
  const next = await find(current, [], { direction: 'next', deadline });
  assert.deepEqual(next.results.map(item => item.series_id), ['100003']);
  assert.equal(next.results[0].cover, third.cover);
  assert.ok(queries.every(query => query.deadline === deadline));
  assert.deepEqual(seasonTitle('明月第二季'), { base: '明月', season: 2, explicit: true });
});

test('first season avoids a network request; local results survive a search failure', async () => {
  let calls = 0;
  const find = createSeasonFinder(async () => { calls++; throw new Error('offline'); });
  const beginning = await find(first, [], { direction: 'prev' });
  assert.equal(beginning.atFirstSeason, true); assert.equal(calls, 0);
  const previous = await find(current, [first], { direction: 'prev' });
  assert.equal(previous.partial, true); assert.equal(previous.results[0].series_id, '100001');
});

test('leaving the season finder discards a late search result', async () => {
  let finish;
  const find = createSeasonFinder(() => new Promise(resolve => { finish = resolve; }));
  const controller = new AbortController();
  const pending = find(current, [], { direction: 'next', signal: controller.signal });
  controller.abort(); finish({ results: [third] });
  await assert.rejects(pending, { code: 'ERR_CANCELED' });
});
