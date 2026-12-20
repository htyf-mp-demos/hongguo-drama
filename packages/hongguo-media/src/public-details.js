// SPDX-License-Identifier: GPL-3.0-only
// Public episode reviews adapted from jackotom/hongguo-drama v5.5,
// src/native/public-details.js. React Native transport never sends cookies.
const axios = require('axios');
const { normalizeCoverUrl } = require('./cover-url');
const { readRouterData } = require('./episodes');

const SITE = 'https://hongguoduanju.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const cache = new Map();
const count = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0
  ? Number(value) : null;

function reviews(value, max = 50) {
  return { total: count(value?.total_count), items: (Array.isArray(value?.reviews) ? value.reviews : [])
    .filter(item => typeof item?.content === 'string' && item.content.trim()).slice(0, max).map(item => {
      const created = count(item.create_time);
      return {
        avatar: normalizeCoverUrl(typeof item.user_avatar === 'string' ? item.user_avatar.slice(0, 4096) : ''),
        author: typeof item.user_name === 'string' ? item.user_name.slice(0, 200) : '',
        content: item.content.slice(0, 20000),
        created_at: created ? created * (created < 1e12 ? 1000 : 1) : null,
        likes: count(item.digg_count), rating: count(item.rating),
      };
    }) };
}

function parsePublicDetails(html, seriesId, vid = '') {
  const router = readRouterData(html);
  const data = Object.values(router.loaderData || {}).find(value => value?.seriesDetail && value.isSuccess !== false);
  if (!data || String(data.seriesDetail.series_id) !== seriesId) throw new Error('来源页面剧集不匹配');
  if (vid && String(data.vid) !== vid) throw new Error('来源页面分集不匹配');
  return {
    success: true, series_id: seriesId, episode_id: vid || null,
    cover: normalizeCoverUrl(data.seriesDetail.series_cover),
    reviews: reviews(data.seriesSocialInfo?.reviews),
    episode_reviews: vid ? reviews(data.episodeSocialInfo?.reviews) : null,
    episode_like_count: vid ? count(data.episodeSocialInfo?.episode_like_count) : null,
  };
}

async function fetchPublicDetails(seriesId, vid = '', { signal } = {}) {
  seriesId = String(seriesId || '');
  vid = String(vid || '');
  if (!/^\d{6,30}$/.test(seriesId) || (vid && !/^\d{6,30}$/.test(vid))) {
    return { success: false, error: '仅支持有效的红果剧集和分集编号' };
  }
  const url = vid ? `${SITE}/player/${seriesId}/${vid}` : `${SITE}/detail?series_id=${seriesId}`;
  const cached = cache.get(url);
  if (cached?.expires > Date.now()) return cached.data;
  try {
    const response = await axios.get(url, {
      timeout: 10000, signal, maxRedirects: 0, withCredentials: false,
      responseType: 'text', transformResponse: [data => data], maxContentLength: 8 * 1024 * 1024,
      headers: { 'User-Agent': UA, Referer: `${SITE}/` },
    });
    if (typeof response.data !== 'string' || response.data.length > 8 * 1024 * 1024) {
      throw new Error('公开评论页面数据无效');
    }
    const data = parsePublicDetails(response.data, seriesId, vid);
    cache.set(url, { expires: Date.now() + 30000, data });
    if (cache.size > 64) cache.delete(cache.keys().next().value);
    return data;
  } catch (error) {
    if (signal?.aborted) throw signal.reason || error;
    if (vid && [404, 410].includes(error?.response?.status)) {
      return { success: false, error: '官网暂未提供本集评论页', source_limited: true };
    }
    if (vid && error?.response?.status === 302) {
      try {
        const redirect = new URL(error.response.headers?.location, SITE);
        if (redirect.origin === SITE && !redirect.username && !redirect.password &&
            new RegExp(`^/player/${seriesId}/\\d{6,30}$`).test(redirect.pathname) &&
            redirect.searchParams.get('pc_locked_episode') === vid) {
          return { success: false, error: '官网未开放本集评论，请到红果短剧 App 查看', source_limited: true };
        }
      } catch (_) { /* Report an ordinary redirect error below. */ }
    }
    return { success: false, error: error?.response?.status ? `公开评论加载失败（HTTP ${error.response.status}）`
      : error?.code === 'ECONNABORTED' ? '公开评论加载超时，请重试' : error.message || '公开评论暂不可用' };
  }
}

module.exports = { fetchPublicDetails, parsePublicDetails };
