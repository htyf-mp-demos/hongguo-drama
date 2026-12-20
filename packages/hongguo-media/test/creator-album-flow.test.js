require('../node');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseSearchPayload } = require('../src/hongguo-app-search');

const albumId = '7676321126145854488';
function cell(type, id, album = {}) {
  return { video_data: [{ content_type: type, series_id: id, title: '合集样例', album_info: album }] };
}
test('album search accepts only matching nonempty album identities and keeps the content type', () => {
  const payload = { code: 0, search_tabs: [{ tab_type: 11, data: [
    cell(1003, albumId, { album_id_str: albumId, episode_cnt: 2, title: '合集样例' }),
    cell(1003, '7777777777777777777', { album_id_str: '1111111111111111111', episode_cnt: 2 }),
    cell(1001, '8888888888888888888'),
  ] }] };
  const result = parseSearchPayload(payload, { keyword: '合集' });
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].series_id, albumId);
  assert.equal(result.results[0].content_type, '1003');
  assert.equal(result.results[0].episode_count, 2);
});
