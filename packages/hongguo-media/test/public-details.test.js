const { test } = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
require('../node');
const { parsePublicDetails, fetchPublicDetails } = require('../src/public-details');

const seriesId = '7697696752232582000';
const vid = '7697696752232582168';
const html = overrides => `window._ROUTER_DATA = ${JSON.stringify({ loaderData: {
  'player_(series_id)/(vid)/page': {
    seriesDetail: { series_id: seriesId, series_name: '测试短剧' }, vid,
    seriesSocialInfo: { reviews: { total_count: 2, reviews: [
      { user_name: '甲', content: '整剧评论', create_time: 123, digg_count: 4 },
    ] } },
    episodeSocialInfo: { episode_like_count: 9, reviews: { total_count: 3, reviews: [
      { user_name: '乙', content: '本集评论', create_time: 124, digg_count: 2 },
    ] } },
    ...overrides,
  },
} })};`;

test('public comments bind to requested series and episode and report partial counts', () => {
  const parsed = parsePublicDetails(html(), seriesId, vid);
  assert.equal(parsed.episode_reviews.total, 3);
  assert.equal(parsed.episode_reviews.items.length, 1);
  assert.equal(parsed.episode_reviews.items[0].content, '本集评论');
  assert.equal(parsed.reviews.items[0].content, '整剧评论');
  assert.equal(parsed.episode_like_count, 9);
  assert.throws(() => parsePublicDetails(html({ vid: '7697696752232582169' }), seriesId, vid), /分集不匹配/);
  assert.throws(() => parsePublicDetails(html(), '7697696752232582001', vid), /剧集不匹配/);
});

test('public comments request is on demand and sends no app account credentials', async () => {
  const original = axios.get;
  let request;
  axios.get = async (url, options) => { request = { url, options }; return { data: html() }; };
  try {
    assert.equal((await fetchPublicDetails('../private', vid)).success, false);
    assert.equal(request, undefined);
    const result = await fetchPublicDetails(seriesId, vid);
    assert.equal(result.episode_reviews.items.length, 1);
    assert.equal(request.url, `https://hongguoduanju.com/player/${seriesId}/${vid}`);
    assert.equal(request.options.withCredentials, false);
    assert.equal(request.options.headers.Cookie, undefined);
  } finally { axios.get = original; }
});
