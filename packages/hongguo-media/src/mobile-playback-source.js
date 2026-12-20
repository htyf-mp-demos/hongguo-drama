// Official website's public full-episode fallback after a transient App failure.
// RN's network stack cannot expose every redirect/DNS hop; see htyf-migration-gaps.md.
const axios = require('axios');
const { Buffer } = require('buffer');
const { fetchAppPlayUrl, checkedPlaybackUrl } = require('./app-source');
const { readRouterData } = require('./episodes');
const { inspectFile } = require('./local-mp4');
const { parseBoxes, createMp4StreamingPlan } = require('./mp4');
const { throwIfAborted } = require('./request-signal');
const ORIGIN = 'https://hongguoduanju.com';
const ENDPOINT = `${ORIGIN}/api/video/protected/fallback-play-info`;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

function movieDuration(metadata) {
  const moov = parseBoxes(metadata, 0, metadata.length).find(box => box.typ === 'moov');
  const mvhd = moov?.children?.find(box => box.typ === 'mvhd');
  if (!mvhd) throw new Error('公开备用视频缺少时长');
  const start = mvhd.off + mvhd.hdr, version = metadata[start];
  const timescaleAt = start + (version === 0 ? 12 : version === 1 ? 20 : -1);
  const durationAt = timescaleAt + 4, needed = durationAt + (version === 1 ? 8 : 4);
  if (timescaleAt < start || needed > mvhd.off + mvhd.size) throw new Error('公开备用视频时长无效');
  const scale = metadata.readUInt32BE(timescaleAt);
  const duration = version === 1 ? Number(metadata.readBigUInt64BE(durationAt)) : metadata.readUInt32BE(durationAt);
  if (!scale || !Number.isSafeInteger(duration) || duration <= 0) throw new Error('公开备用视频时长无效');
  return duration / scale;
}

// A public URL is not enough: compare its MP4 movie duration with the selected
// App episode and reject encrypted or malformed media before handing it to RN.
async function verifyPublicEpisode(source, expectedDuration, { signal, request = axios } = {}) {
  const expected = Number(expectedDuration);
  if (!Number.isFinite(expected) || expected <= 0) throw Object.assign(new Error('无法确认公开备用视频的完整时长'), { code: 'PUBLIC_FALLBACK_UNVERIFIED' });
  let total = 0;
  const readAt = async (offset, length) => {
    throwIfAborted(signal);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) controller.abort();
    try {
      const response = await request({ url: source.url, method: 'GET', responseType: 'arraybuffer', timeout: 15000,
        maxRedirects: 0, withCredentials: false, signal: controller.signal, maxContentLength: length,
        validateStatus: () => true, headers: { Range: `bytes=${offset}-${offset + length - 1}`,
          'Accept-Encoding': 'identity', 'User-Agent': source.userAgent, Referer: source.referer },
        onDownloadProgress: event => { if (event.loaded > length) controller.abort(); } });
      throwIfAborted(signal);
      const header = response.headers?.get?.('content-range') || response.headers?.['content-range'] || '';
      const match = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(String(header));
      const bytes = Buffer.from(response.data || []), size = Number(match?.[3]);
      if (response.status !== 206 || !match || Number(match[1]) !== offset || Number(match[2]) !== offset + length - 1
          || bytes.length !== length || !Number.isSafeInteger(size) || size < 8 || size > 1024 * 1024 * 1024
          || (total && total !== size)) throw new Error('公开备用视频 Range 响应无效');
      total = size;
      return bytes;
    } finally { signal?.removeEventListener('abort', abort); }
  };
  await readAt(0, 16);
  const { boxes, metadata } = await inspectFile(readAt, total);
  const actual = movieDuration(metadata);
  if (Math.abs(actual - expected) > 1.5) throw Object.assign(new Error('公开备用视频时长与所选分集不符'), { code: 'PUBLIC_FALLBACK_UNVERIFIED' });
  if (createMp4StreamingPlan(metadata, boxes, total).samples.length) throw Object.assign(new Error('公开备用视频不是明文 MP4'), { code: 'PUBLIC_FALLBACK_UNVERIFIED' });
  return source;
}

async function publicFallback(vid, { seriesId, episodeIndex, signal, request = axios } = {}) {
  const read = async item => {
    const response = await request({ url: ENDPOINT, method: 'POST', data: { item_id: item }, signal,
      timeout: 6000, withCredentials: false, maxRedirects: 0, maxContentLength: 64 * 1024,
      responseType: 'text', transformResponse: [value => value], validateStatus: () => true,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', 'Content-Type': 'application/json', Referer: `${ORIGIN}/` } });
    throwIfAborted(signal);
    const raw = typeof response.data === 'string' ? response.data : '';
    if (Buffer.byteLength(raw, 'utf8') > 64 * 1024) throw Object.assign(new Error('官网备用响应过大'), { code: 'INVALID_RESPONSE' });
    let data; try { data = JSON.parse(raw); } catch (_) { throw Object.assign(new Error('官网备用响应无效'), { code: 'INVALID_RESPONSE' }); }
    if ([200, 400].includes(response.status) && data?.error === 'public_fallback_unavailable') return null;
    if (response.status !== 200 || Number(data?.base_resp?.StatusCode ?? data?.code ?? 0) !== 0)
      throw Object.assign(new Error('官网公开备用接口不可用'), { code: 'PUBLIC_FALLBACK_FAILED', status: response.status });
    const mediaUrl = String(data.main_url || '').replace(/\\u002F/gi, '/').replace(/\\u0026/gi, '&')
      .replace(/&amp;/g, '&').replace(/([?&])Range=[^&]*/gi, '$1').replace('?&', '?').replace(/[?&]$/, '');
    const url = checkedPlaybackUrl(mediaUrl);
    const expiry = Number(data.url_expire);
    if (Number.isFinite(expiry) && expiry > 0 && expiry * 1000 <= Date.now() + 5000)
      throw Object.assign(new Error('官网备用地址已过期'), { code: 'INVALID_RESPONSE' });
    return { url, contentKey: null, spadeA: null, codec: 'h264', source: 'web', vid: String(vid),
      quality: '360p', width: 360, height: 640, userAgent: USER_AGENT, referer: `${ORIGIN}/` };
  };
  const direct = await read(String(vid));
  if (direct) return direct;
  const sid = String(seriesId || ''), index = Number(episodeIndex);
  if (!/^\d{1,30}$/.test(sid) || !Number.isSafeInteger(index) || index < 1 || index > 10) return null;
  const page = await request({ url: `${ORIGIN}/player/${sid}`, method: 'GET', signal, timeout: 4000,
    withCredentials: false, maxRedirects: 0, maxContentLength: 4 * 1024 * 1024,
    responseType: 'text', transformResponse: [value => value], validateStatus: () => true,
    headers: { 'User-Agent': USER_AGENT, Referer: `${ORIGIN}/` } });
  throwIfAborted(signal);
  if (page.status !== 200 || typeof page.data !== 'string' || Buffer.byteLength(page.data, 'utf8') > 4 * 1024 * 1024) return null;
  const router = readRouterData(page.data);
  const loader = router.loaderData?.['player_(series_id)/page'] ?? router.loaderData?.['player_(series_id)/(vid)/page'] ?? router.loaderData?.detail_page;
  const detail = loader?.seriesDetail;
  if (!loader || loader.isSuccess === false || String(detail?.series_id || '') !== sid || !Array.isArray(detail.vid_list)) return null;
  const token = String(detail.vid_list[index - 1] || '');
  if (!/^v\d+_[A-Za-z0-9_-]{8,128}$/.test(token)) return null;
  return read(token);
}

async function fetchMobilePlaybackSource(vid, options = {}) {
  try { return await fetchAppPlayUrl(vid, options); }
  catch (error) {
    throwIfAborted(options.signal);
    // Explicit upstream refusals are terminal. Only transport failures and
    // temporary registration failures can try the independent website route.
    const transient = ['EMPTY_RESPONSE', 'ETIMEDOUT', 'ECONNABORTED', 'ERR_NETWORK'].includes(error?.code)
      || ['DNS', 'CONNECTION', 'TLS'].includes(error?.networkFailure)
      || (error?.code === 'DEVICE_REGISTRATION_FAILED'
        && /^(?:TIMEOUT|NETWORK_ERROR|EMPTY_RESPONSE|HTTP_(?:408|5\d\d))$/.test(error.registrationFailure || ''))
      || (Number(error?.status) >= 500 && Number(error?.status) <= 599);
    const refused = [403, 429].includes(Number(error?.status)) || error?.code === 'BUSINESS_REJECTED'
      || ['HTTP_403', 'HTTP_429', 'BUSINESS_REJECTED'].includes(error?.registrationFailure);
    if (refused || !transient || String(options.contentType || '1004') !== '1004'
        || options.quality && options.quality !== 'auto') throw error;
    const fallback = await publicFallback(vid, options);
    if (fallback) return verifyPublicEpisode(fallback, options.expectedDuration, { signal: options.signal });
    throw error;
  }
}
module.exports = { fetchMobilePlaybackSource, publicFallback, verifyPublicEpisode, movieDuration };
