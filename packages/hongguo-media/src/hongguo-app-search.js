const { Buffer } = require('buffer');
const { boundedSignal, throwIfAborted } = require('./request-signal');
// Registered, signed App search; the caller chooses website/new-release fallback.
const { signedSearchRequest, parseSearchInteger, requestJson } = require('./app-source');
const { getPlaybackDevice } = require('./playback-device');
const { matchesSearchKeyword } = require('./search-relevance');

const SEARCH_TAB = 11;
const DEFAULT_TIMEOUT_MS = 8000;
let preferBackupUntil = 0;

function appError(message, code) {
  return Object.assign(new Error(message), { code });
}

function cleanTitle(value) {
  return String(value || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ').trim();
}

const { normalizeCoverUrl } = require('./cover-url');

function appCover(value) { return normalizeCoverUrl(value); }

async function defaultRequest(signed, deadline, signal) {
  try {
    return await requestJson(signed.url, { method: 'GET', headers: signed.headers, preserveLargeIntegerFields: ['series_id', 'album_id', 'album_id_str'] }, deadline, signal);
  } catch (error) {
    const code = error.code === 'ETIMEDOUT' || error.name === 'AbortError' || error.name === 'TimeoutError' ? 'APP_TIMEOUT'
      : /未返回有效数据|空响应/i.test(error.message) ? 'APP_EMPTY'
      : error.code || 'APP_NETWORK';
    throw Object.assign(appError(code === 'APP_TIMEOUT' ? 'App 搜索超时' : 'App 搜索暂不可用', code), { status: error.status });
  }
}

function parseSearchPayload(payload, { page = 1, keyword = '' } = {}) {
  page = parseSearchInteger(page);
  if (page === null || page < 1 || page > 50) throw appError('App 搜索页码需为 1 至 50 的整数', 'APP_INPUT');
  if (!payload || typeof payload !== 'object') throw appError('App 搜索返回空响应', 'APP_EMPTY');
  if (Number(payload.code ?? 0) !== 0) throw appError('App 搜索返回业务错误', 'APP_BUSINESS');
  const tabs = Array.isArray(payload.search_tabs) ? payload.search_tabs : payload.data?.search_tabs;
  if (!Array.isArray(tabs)) throw appError('App 搜索数据结构异常', 'APP_SCHEMA');
  const tab = tabs.find(item => Number(item?.tab_type) === SEARCH_TAB);
  if (!tab) throw appError('App 搜索暂未返回短剧结果', 'APP_TAB_MISSING');
  const seen = new Set(), results = [];
  const playableSeries = item => {
    const type = item?.content_type == null ? 1004 : Number(item.content_type);
    if (![1003, 1004].includes(type)) return false;
    if (typeof item?.series_id === 'number' && !Number.isSafeInteger(item.series_id)) return false;
    const id = String(item?.series_id || '');
    if (!/^\d{1,30}$/.test(id)) return false;
    if (type === 1003) {
      const rawAlbumId = item?.album_info?.album_id_str || item?.album_info?.album_id;
      if (typeof rawAlbumId === 'number' && !Number.isSafeInteger(rawAlbumId)) return false;
      const albumId = String(rawAlbumId || '');
      return albumId === id && Number(item.album_info?.episode_cnt) > 0;
    }
    return true;
  };
  for (const cell of Array.isArray(tab.data) ? tab.data : []) {
    const video = (Array.isArray(cell?.video_data) ? cell.video_data : [])
      .find(playableSeries);
    // Header/ad/search-suggestion cells have no video_data; their book_id is not a drama.
    if (!video) continue;
    const contentType = String(video.content_type ?? 1004);
    const album = contentType === '1003' ? video.album_info || {} : {};
    const seriesId = String(contentType === '1003' ? album.album_id_str || album.album_id : video.series_id);
    const title = cleanTitle(cell?.search_high_light?.title?.text || album.title || video.title || cell?.cell_name || '');
    if (!title || seen.has(seriesId)) continue;
    seen.add(seriesId);
    if (!matchesSearchKeyword(keyword, title, album.intro, video?.series_intro, video?.video_desc,
      cell?.series_intro, video?.tags, video?.category_list, video?.celebrities,
      cell?.search_high_light)) continue;
    results.push({
      series_id: seriesId,
      series_title: title,
      cover: appCover(album.cover || video?.cover),
      episode_count: Number(album.episode_cnt ?? video?.episode_cnt ?? video?.episode_count ?? 0) || 0,
      description: cleanTitle(album.intro || video?.series_intro || video?.video_desc || cell?.series_intro || ''),
      content_type: contentType,
      source: 'hongguo',
      url: `https://hongguoduanju.com/detail?series_id=${seriesId}`,
    });
  }
  const hasMore = tab.has_more === true && page < 50;
  return {
    success: true,
    results,
    page,
    total: 0,
    totalPages: 0,
    hasMore,
    nextPage: hasMore ? page + 1 : null,
    channel: 'app',
    cursor: {
      search_id: String(tab.search_id || ''),
      passback: String(tab.passback || ''),
      next_offset: parseSearchInteger(tab.next_offset),
    },
  };
}

async function searchApp(keyword, { page = 1, cursor = null, deadline = 0, signal, request = defaultRequest } = {}) {
  const kw = cleanTitle(keyword);
  if (!kw || kw.length > 80) throw appError('App 搜索词无效', 'APP_INPUT');
  const pg = parseSearchInteger(page);
  if (pg === null || pg < 1 || pg > 50) throw appError('App 搜索页码需为 1 至 50 的整数', 'APP_INPUT');
  if (pg > 1 && !cursor?.search_id && !cursor?.passback && parseSearchInteger(cursor?.next_offset) === null) {
    throw appError('App 搜索游标已失效，请重新搜索', 'APP_CURSOR');
  }
  const budget = Number(deadline) > 0 ? deadline : Date.now() + DEFAULT_TIMEOUT_MS;
  if (budget <= Date.now()) throw appError('App 搜索超时', 'APP_TIMEOUT');
  const scope = boundedSignal(signal, budget - Date.now());
  try {
    const identity = await getPlaybackDevice(requestJson, { signal: scope.signal });
    // Read-only search can use the existing secondary edge once on a transport
    // failure. Rebuild for the final origin. Never retry a refusal or change cursor.
    const preferred = request === defaultRequest && preferBackupUntil > Date.now();
    for (let attempt = 0; attempt < 2; attempt++) {
      const backup = attempt ? !preferred : preferred;
      throwIfAborted(scope.signal);
      if (budget <= Date.now()) throw appError('App 搜索超时', 'APP_TIMEOUT');
      const signed = signedSearchRequest({ keyword: kw, page: pg, cursor, identity, backup });
      const end = attempt ? budget : Math.min(budget, Date.now() + 4500);
      try {
        const payload = await request(signed, end, scope.signal);
        throwIfAborted(scope.signal);
        const result = parseSearchPayload(payload, { page: pg, keyword: kw });
        if (request === defaultRequest) preferBackupUntil = backup ? Date.now() + 120000 : 0;
        return result;
      } catch (error) {
        throwIfAborted(scope.signal);
        const transient = [502, 503, 504].includes(error.status) || (!error.status &&
          ['ECONNRESET', 'ECONNABORTED', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'ERR_NETWORK', 'APP_TIMEOUT'].includes(error.code));
        if (attempt || !transient || budget - Date.now() < 1000) throw error;
      }
    }
  } finally { scope.dispose(); }
}

module.exports = { searchApp, parseSearchPayload, cleanTitle, appCover, DEFAULT_TIMEOUT_MS };
