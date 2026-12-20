const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const { browseWebList, parseCatalog, parseRanking } = require('../src/hongguo-web-catalog');

const catalog = (page = 1) => `<script>_ROUTER_DATA = ${JSON.stringify({ loaderData: { page: {
  isSuccess: true, categoryRoute: { contentType: 'real-drama' },
  recommendList: [{ series_id: '1234567890123456789', series_name: '真实剧名', series_cover: 'https://example.com/1.jpg', episode_cnt: 32 },
    { series_id: '1234567890123456789', series_name: '重复条目' }],
  pagination: { pageNum: page, total: 30, totalPages: 2 },
  selectorList: [{ items: [{ selector_item_id: 'romance', show_name: '爱情' }] }],
} } })};</script>`;

test('catalog extracts the requested category, preserves IDs and removes duplicates', () => {
  const result = parseCatalog(catalog(2), 'real-drama', 2, 'https://hongguoduanju.com/category/real-drama?page=2');
  assert.equal(result.page, 2);
  assert.deepEqual(result.results.map(item => item.series_id), ['1234567890123456789']);
  assert.deepEqual(result.genres, [{ slug: 'romance', label: '爱情' }]);
  assert.throws(() => parseCatalog(catalog(), 'ai-drama', 1, ''), /暂不可用/);
  const unsafe = catalog().replaceAll('"1234567890123456789"', '1234567890123456789');
  assert.throws(() => parseCatalog(unsafe, 'real-drama', 1, ''), /无法识别/);
});

test('rankings preserve source order and recognize the actual page links', () => {
  const html = '<article><h2 id="rank-title-1234567">第一名</h2><a href="/detail?series_id=1234567">详情</a><span>1</span></article>' +
    '<article><h2 id="rank-title-7654321">第二名</h2><a href="/detail?series_id=7654321">详情</a><span>2</span></article>' +
    '<nav aria-label="榜单分页"><a href="/rank/hot-drama?page=2">2</a></nav>';
  const result = parseRanking(html, 'hot-drama', 1, '');
  assert.deepEqual(result.results.map(item => item.rank), [1, 2]);
  assert.equal(result.totalPages, 2);
});

test('website requests keep pagination, validate inputs and never send cookies', async () => {
  const original = axios.get;
  const calls = [];
  axios.get = async (url, options) => { calls.push({ url, options }); return { data: catalog(2) }; };
  try {
    const result = await browseWebList({ category: 'real-drama', genre: 'romance', page: 2, forceRefresh: true });
    assert.equal(result.success, true);
    assert.equal(result.hasMore, false);
    assert.match(calls[0].url, /category\/real-drama\/romance\?page=2$/);
    assert.equal(calls[0].options.withCredentials, false);
    assert.equal(calls[0].options.maxRedirects, 0);
    assert.equal((await browseWebList({ category: 'hot-drama', genre: 'romance' })).success, false);
    assert.equal(calls.length, 1);
    const wrongPage = await browseWebList({ category: 'ai-drama', page: 1, forceRefresh: true });
    assert.equal(wrongPage.success, false);
  } finally { axios.get = original; }
});

test('a late stale response cannot overwrite a newer refreshed catalog page', async () => {
  const original = axios.get;
  const resolvers = [];
  axios.get = () => new Promise(resolve => resolvers.push(resolve));
  const options = { category: 'real-drama', genre: 'suspense', page: 1, forceRefresh: true };
  try {
    const first = browseWebList(options);
    const second = browseWebList(options);
    resolvers[1]({ data: catalog(1).replace('真实剧名', '新结果') });
    assert.equal((await second).results[0].series_title, '新结果');
    resolvers[0]({ data: catalog(1).replace('真实剧名', '旧结果') });
    await first;
    const cached = await browseWebList({ ...options, forceRefresh: false });
    assert.equal(cached.results[0].series_title, '新结果');
  } finally { axios.get = original; }
});
