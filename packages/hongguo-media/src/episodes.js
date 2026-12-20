// TODO(htyf-native): openhongguo SDK needs a bounded raw-byte transport with per-hop URL/DNS checks; see docs/htyf-migration-gaps.md.
const axios = require('axios');
const { Buffer } = require('buffer');
const { getPlaybackDevice } = require('./playback-device');
const { requestJson, fetchAppEpisodeList, preserveLargeJsonIntegers } = require('./app-source');
const { fetchCreatorAlbum } = require('./hongguo-creator-album');
const { firstAvailable, boundedSignal, throwIfAborted } = require('./request-signal');
const { normalizeCoverUrl } = require('./cover-url');
function readRouterData(html) {
  const match = String(html).match(/(?:window\.)?_ROUTER_DATA\s*=\s*(\{)/);
  if (!match) throw new Error('来源页面未返回目录数据，请重试或打开来源页面');
  const start = match.index + match[0].length - 1;
  let depth = 0, quoted = false, escaped = false;
  for (let i = start; i < html.length; i++) {
    const char = html[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return JSON.parse(html.slice(start, i + 1));
  }
  throw new Error('来源目录数据不完整，请重试');
}

function parseEpisodeListHtml(html, seriesId) {
  const router = readRouterData(html);
  const data = router.loaderData?.['player_(series_id)/page']
    ?? router.loaderData?.['player_(series_id)/(vid)/page']
    ?? router.loaderData?.detail_page;
  const detail = data?.seriesDetail;
  // Read identity and episodes from the same current-player object, never recommendations.
  if (!data || data.isSuccess === false || (typeof detail?.series_id === 'number' && !Number.isSafeInteger(detail.series_id)) ||
      !/^\d{1,30}$/.test(String(detail?.series_id || '')) ||
      String(detail.series_id) !== String(seriesId) ||
      (typeof data.series_id === 'number' && !Number.isSafeInteger(data.series_id)) ||
      (data.series_id != null && String(data.series_id) !== String(seriesId))) {
    throw new Error('官网返回的剧集与请求不一致或缺少剧集身份');
  }
  if (!Array.isArray(detail.vid_list)) throw new Error('官网页面未找到分集数据（vid_list）');
  if (detail.vid_list.some(vid => typeof vid === 'number' && !Number.isSafeInteger(vid))) {
    throw new Error('官网分集编号精度无法确认');
  }
  const vids = detail.vid_list.map(String);
  if (vids.some(vid => !/^\d{1,30}$/.test(vid)) || new Set(vids).size !== vids.length) {
    throw new Error('官网分集数据异常');
  }
  if (!vids.length) throw new Error('官网分集列表为空');

  const seriesTitle = typeof detail.series_name === 'string' ? detail.series_name : '未命名短剧';
  const cover = normalizeCoverUrl(detail.series_cover);
  const accessible = detail.accessible_episode_cnt;
  const webAccessibleEpisodes = accessible != null && /^\d+$/.test(String(accessible))
    ? Math.min(Number(accessible), vids.length) : null;
  const reportedCount = Number(detail.episode_cnt) || Number(detail.series_episode_info?.episode_cnt) || null;
  const episodeCount = Number.isSafeInteger(reportedCount) && reportedCount > 0 ? reportedCount : null;

  const episodes = vids.map((vid, i) => ({
    vid,
    vid_index: i + 1,
    title: '',
    series_id: String(seriesId),
    series_title: seriesTitle,
    cover,
    web_available: webAccessibleEpisodes === null ? null : i < webAccessibleEpisodes,
  }));

  const intro = typeof detail.series_intro === 'string' ? detail.series_intro.trim() : '';
  const tags = Array.isArray(detail.tags) ? detail.tags.map(t => String(t).trim()).filter(Boolean) : [];
  const episodeLabel = typeof detail.episode_right_text === 'string' ? detail.episode_right_text.trim() : '';
  const celebrities = Array.isArray(detail.celebrities) ? detail.celebrities
    .filter(c => c && !c.is_label && (c.nickname || c.name))
    .map(c => ({
      actor_id: String(c.celebrity_id || c.actor_id || ''),
      name: String(c.nickname || c.name || '').trim(),
      avatar: normalizeCoverUrl(c.avatar),
      role: String(c.sub_title || c.role || '').trim()
    })) : [];
  const socialInfo = data?.seriesSocialInfo ? {
    rating: Number(data.seriesSocialInfo.rating) || null,
    rating_count: data.seriesSocialInfo.rating_count ? String(data.seriesSocialInfo.rating_count) : '',
    hot_text: data.seriesSocialInfo.hot_score_data?.text || '',
    like_count: data.seriesSocialInfo.series_like_count ? String(data.seriesSocialInfo.series_like_count) : '',
    favorite_count: data.seriesSocialInfo.series_favorite_count ? String(data.seriesSocialInfo.series_favorite_count) : ''
  } : null;

  return {
    series_id: String(seriesId),
    series_title: seriesTitle,
    cover: cover || (episodes[0] && episodes[0].cover) || '',
    total: episodes.length,
    episode_count: episodeCount,
    complete: episodeCount == null || episodes.length >= episodeCount,
    web_accessible_episodes: webAccessibleEpisodes,
    episodes,
    intro,
    tags,
    episode_label: episodeLabel,
    social_info: socialInfo,
    celebrities,
    source: 'web', // 标记来源，便于排查
  };
}

const SITE = 'https://hongguoduanju.com';
const API = 'https://api5-normal-sinfonlineb.fqnovel.com/novel/player/multi_video_detail/preload/v1';
const UA = 'com.phoenix.read/71532 (Linux; U; Android 9; SM-N9860; Build/PQ3A.190705.10241111;tt-ok/3.12.13.20)';
const cache = new Map();
const pending = new Map();
const CACHE_TTL_MS = 60 * 1000;
const CACHE_LIMIT = 64;

async function fromWeb(seriesId, signal) {
  const budget = boundedSignal(signal, 4200);
  const requestSignal = budget.signal;
  const urls = [`${SITE}/player/${seriesId}`, `${SITE}/detail?series_id=${seriesId}`];
  const attempts = urls.map(async url => {
    const response = await axios.get(url, {
      timeout: 4100, withCredentials: false, maxContentLength: 4 * 1024 * 1024, responseType: 'text', signal: requestSignal, maxRedirects: 0,
      headers: { Accept: 'text/html', Referer: `${SITE}/` },
    });
    if (typeof response.data !== 'string' || response.data.length > 4 * 1024 * 1024) {
      throw new Error('官网分集页面无效');
    }
    const result = parseEpisodeListHtml(response.data, seriesId);
    if (!result.complete) throw new Error('官网仅返回部分分集');
    return result;
  });
  try { return await firstAvailable(attempts, requestSignal); }
  finally { budget.dispose(); budget.cancel(); }
}

async function fromApp(seriesId, signal) {
  const identity = await getPlaybackDevice(requestJson, { signal });
  const query = new URLSearchParams({
    device_id: identity.device_id, iid: identity.iid, cdid: identity.cdid,
    ac: 'wifi', channel: 'oppo_8662_64', aid: '8662', app_name: 'novelread',
    version_code: '71532', version_name: '7.1.5.32', device_platform: 'android',
    os: 'android', ssmix: 'a', device_type: 'SM-N9860', device_brand: 'Samsung',
    language: 'zh', os_api: '28', os_version: '9', manifest_version_code: '71532',
    resolution: '900*1600', dpi: '320', update_version_code: '71532',
    host_abi: 'arm64-v8a', dragon_device_type: 'pad', pv_player: '71532',
    compliance_status: '0', need_personal_recommend: '1', player_so_load: '1',
    is_android_pad_screen: '0', rom_version: 'PQ3A.190705.10241111+release-keys',
    _rticket: String(Date.now()),
  });
  const body = {
    biz_param: {
      detail_page_version: 0, disable_digg_stat: false,
      image_shrink_datas_str: 'W3siaW1hZ2VfdHlwZSI6MywiaW1hZ2Vfd2lkdGgiOjkwMCwic2hyaW5rX3R5cGUiOjN9LHsiaW1hZ2VfdHlwZSI6NCwiaW1hZ2Vfd2lkdGgiOjcyLCJzaHJpbmtfdHlwZSI6NH1d\n',
      need_all_video_definition: false, need_mp4_align: false,
      screen_width_px: '900', source: 7, use_os_player: false, use_server_dns: false,
    },
    dr_scene: 'preload', series_id: seriesId,
  };
  const response = await axios.post(`${API}?${query.toString()}`, body, {
    timeout: 12000, signal, maxRedirects: 0, withCredentials: false,
    responseType: 'text', transformResponse: [data => data], maxContentLength: 2 * 1024 * 1024,
    headers: { 'User-Agent': UA, Accept: 'application/json; charset=utf-8', 'Content-Type': 'application/json; charset=utf-8' },
  });
  if (typeof response.data === 'string' && Buffer.byteLength(response.data, 'utf8') > 2 * 1024 * 1024) {
    throw new Error('备用接口响应过大');
  }
  let payload;
  try { payload = typeof response.data === 'string'
    ? JSON.parse(preserveLargeJsonIntegers(response.data, ['series_id', 'vid', 'video_id'])) : response.data; }
  catch (_) { throw new Error('备用接口数据无效'); }
  if (Number(payload?.code) !== 0 || !Object.prototype.hasOwnProperty.call(payload?.data || {}, seriesId)) {
    throw new Error('备用接口未返回所选剧集');
  }
  const videoData = payload.data[seriesId]?.video_data || {};
  if ((typeof videoData.series_id === 'number' && !Number.isSafeInteger(videoData.series_id)) ||
      (videoData.series_id && String(videoData.series_id) !== seriesId)) throw new Error('备用接口剧集身份不匹配');
  const rows = videoData.video_list;
  if (!Array.isArray(rows) || !rows.length || rows.some(row =>
    !row || (typeof row.vid === 'number' && !Number.isSafeInteger(row.vid)) ||
    (typeof row.series_id === 'number' && !Number.isSafeInteger(row.series_id)) || (row.series_id && String(row.series_id) !== seriesId))) {
    throw new Error('备用接口分集列表无效');
  }
  if (Number(videoData.episode_cnt) > rows.length) throw new Error('备用接口分集列表不完整');
  const episodes = rows.map((row, index) => ({
    vid: String(row.vid), vid_index: Number.isSafeInteger(Number(row.vid_index)) && Number(row.vid_index) > 0 ? Number(row.vid_index) : index + 1,
    title: row.title || '', duration: Number(row.duration) > 0 ? Number(row.duration) : null, series_id: seriesId,
    series_title: videoData.series_title || '',
    cover: normalizeCoverUrl(videoData.series_cover || videoData.cover_url || row.cover_url),
  })).sort((a, b) => a.vid_index - b.vid_index);
  if (episodes.some((row, index) => !/^\d{1,30}$/.test(row.vid) || row.vid_index !== index + 1)
      || new Set(episodes.map(row => row.vid)).size !== episodes.length) {
    throw new Error('备用接口分集编号无效');
  }
  return {
    series_id: seriesId, series_title: videoData.series_title || '未命名短剧',
    cover: normalizeCoverUrl(videoData.series_cover || videoData.cover_url) || episodes[0].cover || '',
    total: episodes.length, episodes, source: 'app',
  };
}

async function loadEpisodeList(id, parent, contentType = '1004') {
  const budget = boundedSignal(parent, 19000);
  try { return await readEpisodeList(id, budget.signal, contentType); }
  catch (error) { throwIfAborted(budget.signal); throw error; }
  finally { budget.dispose(); }
}

async function readEpisodeList(id, signal, contentType) {
  if (contentType === '1003') return fetchCreatorAlbum(id, { signal });
  let result;
  // Match upstream's available mobile ordering: signed App detail supplies
  // per-episode duration for verified public-source fallback; use the website
  // when App detail is unavailable, then retain the older App interface.
  try { result = await fetchAppEpisodeList(id, { signal, contentType }); }
  catch (detailError) {
    if (signal?.aborted) throw detailError;
    try { result = await fromWeb(id, signal); }
    catch (webError) {
      if (signal?.aborted) throw webError;
      try { result = await fromApp(id, signal); }
      catch (appError) {
        if (signal?.aborted) throw signal.reason || appError;
        throw Object.assign(new Error('分集目录暂时无法加载，请稍后重试'), {
          code: appError.code || detailError.code || 'EPISODES_UNAVAILABLE',
          status: appError.response?.status || detailError.status,
        });
      }
    }
  }
  if (signal?.aborted) throw signal.reason || new Error('已取消分集请求');
  const now = Date.now();
  for (const [key, value] of cache) if (value.until <= now) cache.delete(key);
  cache.delete(id);
  cache.set(id, { until: now + CACHE_TTL_MS, value: result });
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  return result;
}

function shareEpisodeRequest(id, signal, contentType = '1004') {
  if (signal?.aborted) return Promise.reject(signal.reason || new Error('已取消分集请求'));
  const jobKey = `${contentType}:${id}`;
  let job = pending.get(jobKey);
  if (!job) {
    const controller = new AbortController();
    job = { controller, users: 0, promise: null };
    pending.set(jobKey, job);
    job.promise = loadEpisodeList(id, controller.signal, contentType).finally(() => {
      if (pending.get(jobKey) === job) pending.delete(jobKey);
    });
  }
  return new Promise((resolve, reject) => {
    job.users++;
    let settled = false;
    const finish = (complete, value) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', abort);
      job.users--;
      if (!job.users && pending.get(jobKey) === job) {
        pending.delete(jobKey);
        job.controller.abort();
      }
      complete(value);
    };
    const abort = () => finish(reject, signal.reason || new Error('已取消分集请求'));
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    job.promise.then(value => finish(resolve, value), error => finish(reject, error));
  });
}

async function fetchEpisodeList(seriesId, { signal, force = false, contentType = '1004' } = {}) {
  const id = String(seriesId || '');
  if (!/^\d{1,30}$/.test(id)) throw new Error('剧集编号无效');
  if (signal?.aborted) throw signal.reason || new Error('已取消分集请求');
  contentType = String(contentType);
  if (!['1003', '1004'].includes(contentType)) throw new Error('剧集内容类型无效');
  const cached = contentType === '1003' ? null : cache.get(id);
  if (!force && cached?.until > Date.now()) {
    cache.delete(id);
    cache.set(id, cached);
    return cached.value;
  }
  if (force) return loadEpisodeList(id, signal, contentType);
  return shareEpisodeRequest(id, signal, contentType);
}

module.exports = { fetchEpisodeList, parseEpisodeListHtml, readRouterData, fromApp };

