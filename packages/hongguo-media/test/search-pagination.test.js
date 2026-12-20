require('../node');
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSearchResponse } = require('../src/hongguo-search');
const { parseSearchPayload } = require('../src/hongguo-app-search');

test('filtering unrelated results does not hide later official website pages', () => {
  const payload = { pageNum: 1, totalCount: 21, totalPages: 2, hasMore: true,
    searchList: [{ video_data: { series_id: '1234567', series_name: '其他短剧' } }] };
  const result = parseSearchResponse(payload, { keyword: '目标' });
  assert.deepEqual(result.results, []);
  assert.equal(result.hasMore, true);
  assert.equal(result.totalPages, 2);
});

test('filtering unrelated App results preserves the upstream cursor and has-more flag', () => {
  const payload = { code: 0, search_tabs: [{ tab_type: 11, has_more: true, next_offset: 20,
    search_id: 'search', passback: 'token', data: [{ video_data: [{ series_id: '1234567', title: '其他短剧' }] }] }] };
  const result = parseSearchPayload(payload, { page: 1, keyword: '目标' });
  assert.deepEqual(result.results, []);
  assert.equal(result.hasMore, true);
  assert.equal(result.cursor.next_offset, 20);
});

test('App search rejects IDs that were already rounded and preserves string IDs', () => {
  const cell = id => ({ video_data: [{ series_id: id, title: '目标短剧' }] });
  const payload = { code: 0, search_tabs: [{ tab_type: 11, data: [cell(7704703106621115417), cell('7704703106621115417')] }] };
  assert.deepEqual(parseSearchPayload(payload, { keyword: '目标' }).results.map(item => item.series_id), ['7704703106621115417']);
});
