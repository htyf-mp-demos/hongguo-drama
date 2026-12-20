const { selectStream } = require('./stream-candidates');
const { episodeKey } = require('./download-quality');
const { Buffer } = require('buffer');
const axios = require('axios');
const { HttpServer } = require('react-native-nitro-http-server');
const { crypto } = require('./runtime');
const { fetchMobilePlaybackSource } = require('./mobile-playback-source');
const { prepareEpisode } = require('./rn-file');
const { MAX_RESPONSE_BYTES, parsePlayerRange, prepareRangePlan, readPlannedRange,
  readPlannedRangeWithPrefix, exactArrayBuffer } = require('./range-stream');
const { getCachedVideo, isVideoCached, storeCachedVideoBytes, storeCachedVideoRange, cancelPendingVideoCacheWrite,
  discardIncompleteVideoCache } = require('./rn-cache');

const sessions = new Map();
const warmed = new Map();
const incompleteCleanupTimers = new Map();
const WARM_PREFIX_BYTES = 256 * 1024;
// AVPlayer often requests the entire episode before onLoad. A typical cached
// episode is about 15 MiB, so fully warm one nearest episode up to 16 MiB.
// All other neighbors retain only a small prefix to bound JS memory use.
const WARM_FULL_LIMIT_BYTES = 16 * 1024 * 1024;
// Larger nearest neighbors use the native whole-file downloader and the
// bounded persistent cache. Keep a cap so a background job cannot monopolize
// the connection or disk for a very large episode.
const WARM_FULL_FILE_LIMIT_BYTES = 64 * 1024 * 1024;
const WARM_FILE_TAIL_BYTES = 2 * 1024 * 1024;
const WARM_TTL_MS = 45 * 1000;
// A near-end check must leave enough time for autoplay to use the source.
const WARM_VALIDITY_RESERVE_MS = 35 * 1000;
// Four nearby episodes plus the just-closed player during a swipe handoff.
const WARM_LIMIT = 5;
const PROBE_BYTES = 4096;
const MIN_RANGE_RESPONSE_LIMIT = 64 * 1024;
const SERVER_IDLE_MS = 2500;
let warmStamp = 0;
let server = null;
let port = 0;
let lifecycle = Promise.resolve();
let idleStopTimer = null;
let pendingOpens = 0;
let rangeRequestSequence = 0;

function serial(operation) {
  const result = lifecycle.then(operation, operation);
  lifecycle = result.catch(() => {});
  return result;
}

function cancelIdleStop() {
  if (idleStopTimer !== null) clearTimeout(idleStopTimer);
  idleStopTimer = null;
}

function cancelIncompleteCleanup(vid) {
  const timer = incompleteCleanupTimers.get(vid);
  if (timer != null) clearTimeout(timer);
  incompleteCleanupTimers.delete(vid);
}

function scheduleIncompleteCleanup(vid) {
  cancelIncompleteCleanup(vid);
  const timer = setTimeout(() => {
    incompleteCleanupTimers.delete(vid);
    if (![...sessions.values()].some(session => session.vid === vid)) discardIncompleteVideoCache(vid);
  }, SERVER_IDLE_MS);
  incompleteCleanupTimers.set(vid, timer);
}

function scheduleIdleStop() {
  cancelIdleStop();
  if (sessions.size || !server) return;
  idleStopTimer = setTimeout(() => {
    idleStopTimer = null;
    serial(async () => {
      if (sessions.size || pendingOpens || !server) return;
      // Keep the loopback listener across quick episode changes, then release it.
      await server.stop();
      server = null;
      port = 0;
    }).catch(() => { if (!sessions.size) scheduleIdleStop(); });
  }, SERVER_IDLE_MS);
}

function rangeFailure(message) {
  return Object.assign(new Error(message), { code: 'RANGE_UNSUPPORTED' });
}

async function readCdnRange(variant, start, end, signal) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) controller.abort();
  let exceeded = false;
  try {
    const expected = end - start + 1;
    // A CDN that ignores a tiny Range must not download megabytes before
    // the whole-file fallback can start. Allow ample overhead above a valid 206.
    const responseLimit = Math.max(MIN_RANGE_RESPONSE_LIMIT, expected * 2);
    const response = await axios.get(variant.url, {
      responseType: 'arraybuffer', timeout: 15000, maxRedirects: 0,
      maxContentLength: responseLimit,
      withCredentials: false, signal: controller.signal, validateStatus: () => true,
      headers: {
        Range: `bytes=${start}-${end}`, 'Accept-Encoding': 'identity',
        ...(variant.userAgent ? { 'User-Agent': variant.userAgent } : {}),
        ...(variant.referer ? { Referer: variant.referer } : {}),
      },
      onDownloadProgress: event => {
        if (event.loaded > responseLimit ||
            (Number.isFinite(event.total) && event.total > responseLimit)) {
          exceeded = true;
          controller.abort();
        }
      },
    });
    if (response.status === 200) throw rangeFailure('CDN 不支持视频 Range');
    const contentRange = response.headers?.get?.('content-range') || response.headers?.['content-range'] || '';
    const match = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(String(contentRange));
    const data = Buffer.from(response.data);
    const returnedEnd = match ? Number(match[2]) : -1;
    const total = match ? Number(match[3]) : 0;
    if (response.status !== 206 || !match || Number(match[1]) !== start ||
        returnedEnd < start || returnedEnd > end || !Number.isSafeInteger(total) ||
        total <= returnedEnd || (returnedEnd !== end && returnedEnd !== total - 1) ||
        data.length !== returnedEnd - start + 1) {
      throw new Error('CDN 视频 Range 响应无效');
    }
    const etag = response.headers?.get?.('etag') || response.headers?.etag || '';
    const lastModified = response.headers?.get?.('last-modified') ||
      response.headers?.['last-modified'] || '';
    const strongTag = etag && !/^W\//i.test(String(etag)) ? String(etag) : '';
    const candidate = strongTag || String(lastModified);
    const validator = candidate.length <= 256 && !/[\r\n]/.test(candidate) ? candidate : '';
    const validatorHeader = validator ? (strongTag ? 'etag' : 'last-modified') : '';
    return { data, total, validator, validatorHeader };
  } catch (error) {
    if (exceeded) throw rangeFailure('CDN 未按 Range 返回视频');
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

function responseHeaders(total, length, start, end) {
  return {
    'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store', 'Content-Length': String(length),
    ...(start == null ? {} : { 'Content-Range': `bytes ${start}-${end}/${total}` }),
  };
}

function linkedRequestSignal(requestSignal, sessionSignal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (requestSignal?.aborted || sessionSignal.aborted) abort();
  else {
    requestSignal?.addEventListener?.('abort', abort, { once: true });
    sessionSignal.addEventListener('abort', abort, { once: true });
  }
  return {
    signal: controller.signal,
    dispose() {
      requestSignal?.removeEventListener?.('abort', abort);
      sessionSignal.removeEventListener('abort', abort);
    },
  };
}

async function handleRequest(request) {
  const token = /^\/__hongguo_media__\/([a-f0-9]{32})\.mp4$/.exec(request.path || '')?.[1];
  const session = token && sessions.get(token);
  if (!session) return { statusCode: 404, body: '' };
  const total = session.plan.size;
  if (request.method === 'HEAD') return { statusCode: 200, headers: responseHeaders(total, total), body: '' };
  if (request.method !== 'GET') return { statusCode: 405, headers: { Allow: 'GET, HEAD' }, body: '' };
  const header = request.headers?.range || request.headers?.Range;
  const range = parsePlayerRange(header, total);
  if (!range) return { statusCode: 416, headers: { 'Content-Range': `bytes */${total}`, 'Content-Length': '0' }, body: '' };
  const linked = linkedRequestSignal(request.signal, session.abortController.signal);
  const requestId = ++rangeRequestSequence;
  const startedAt = Date.now();
  try {
    const bytes = await readPlannedRangeWithPrefix(session.plan, range.start, range.end,
      session.readAt, linked.signal, session.prefix);
    const readAt = Date.now();
    if (linked.signal.aborted || sessions.get(token) !== session) return { statusCode: 499, body: '' };
    storeCachedVideoRange(session.vid, range.start, bytes, total,
      session.label, session.codec).catch(() => {});
    // The HTTP module's string write path corrupts MP4 bytes. Its ArrayBuffer
    // response path copies the exact binary body on the native side.
    const body = exactArrayBuffer(bytes);
    console.info(`[hongguo-perf] local-range request=${requestId} bytes=${bytes.length} read=${readAt - startedAt}ms encode=${Date.now() - readAt}ms`);
    return { statusCode: 206, headers: responseHeaders(total, bytes.length, range.start, range.end), body };
  } catch (error) {
    return { statusCode: linked.signal.aborted ? 499 : 502, body: error?.message || '视频分片读取失败' };
  } finally { linked.dispose(); }
}

function sourceFields(value) {
  return { plan: value.plan, readAt: value.readAt, prefix: value.prefix,
    codec: value.codec, quality: value.quality, playbackSource: value.playbackSource,
    fallbackOnly: Boolean(value.fallbackOnly), preloadTotal: value.preloadTotal,
    fullWarmAttempted: Boolean(value.fullWarmAttempted) };
}

function partialSource(source) {
  if (!source.plan || !source.prefix || source.prefix.length <= WARM_PREFIX_BYTES) return source;
  return { ...source, prefix: Buffer.from(source.prefix.subarray(0, WARM_PREFIX_BYTES)) };
}

function rememberSource(vid, source, keepComplete = false) {
  const key = String(vid);
  warmed.delete(key);
  if (keepComplete && source.plan && source.prefix?.length === source.plan.size &&
      source.prefix.length > WARM_PREFIX_BYTES) {
    // Moving focus to a new nearest video releases the previous large buffer.
    // Copy the short prefix so it no longer retains the original ArrayBuffer.
    for (const [otherKey, other] of warmed) {
      if (other.plan && other.prefix?.length === other.plan.size &&
          other.prefix.length > WARM_PREFIX_BYTES) {
        warmed.set(otherKey, { ...partialSource(other), expires: Date.now() + WARM_TTL_MS });
      }
    }
  }
  const retained = keepComplete ? source : partialSource(source);
  const stamp = ++warmStamp;
  // A complete local cleartext copy no longer depends on the CDN URL's
  // validity. The nearby scheduler releases it when the episode leaves view.
  const complete = retained.plan && retained.prefix?.length === retained.plan.size;
  warmed.set(key, { ...sourceFields(retained), stamp,
    expires: complete ? Infinity : Date.now() + WARM_TTL_MS });
  while (warmed.size > WARM_LIMIT) warmed.delete(warmed.keys().next().value);
}

function activeSource(vid) {
  for (const session of sessions.values()) {
    if (session.vid === String(vid) && session.reusable) return sourceFields(session);
  }
  return null;
}

async function openSession(token, vid, source, label) {
  pendingOpens++;
  cancelIdleStop();
  cancelIncompleteCleanup(vid);
  try {
    return await serial(async () => {
      cancelIdleStop();
      if (!server) {
        const instance = new HttpServer();
        const actualPort = await instance.start(0, handleRequest, { host: '127.0.0.1', autoRestart: true });
        if (!Number.isInteger(actualPort) || actualPort < 1) throw new Error('本地视频服务启动失败');
        server = instance;
        port = actualPort;
      }
      sessions.set(token, { vid, ...sourceFields(source), label, reusable: true,
        abortController: new AbortController() });
      return port;
    });
  } finally {
    pendingOpens--;
    if (![...sessions.values()].some(session => session.vid === vid)) scheduleIncompleteCleanup(vid);
    if (!sessions.size) scheduleIdleStop();
  }
}

async function closeSession(token) {
  // Stop old CDN reads as soon as a swipe disposes the player, even if the
  // listener lifecycle is currently busy starting another session.
  sessions.get(token)?.abortController.abort();
  await serial(async () => {
    const session = sessions.get(token);
    sessions.delete(token);
    if (session?.reusable && ![...sessions.values()].some(other => other.vid === session.vid)) {
      rememberSource(session.vid, session);
    }
    if (session && ![...sessions.values()].some(other => other.vid === session.vid)) {
      scheduleIncompleteCleanup(session.vid);
    }
    if (!sessions.size) scheduleIdleStop();
  });
}

function discardSessionSource(token) {
  const session = sessions.get(token);
  if (!session) return;
  session.abortController.abort();
  for (const other of sessions.values()) {
    if (other.vid === session.vid && other.plan === session.plan) other.reusable = false;
  }
  if (warmed.get(session.vid)?.plan === session.plan) warmed.delete(session.vid);
}

function takeWarm(vid) {
  const key = String(vid);
  const result = warmed.get(key);
  warmed.delete(key);
  return result?.expires > Date.now() ? result : null;
}

function dropPrefetchedStreamingEpisode(value) {
  const key = String(value?.vid ?? value);
  if (value?.stamp == null || warmed.get(key)?.stamp === value.stamp) warmed.delete(key);
}

async function prepareSource(vid, { signal, quality, onProgress, contentType, seriesId, episodeIndex, expectedDuration } = {}) {
  onProgress?.({ stage: 'source', done: 0, total: 0 });
  const source = await fetchMobilePlaybackSource(vid, { signal, quality, contentType, seriesId, episodeIndex, expectedDuration,
    onRecovery: retry => onProgress?.({ stage: 'source-retry', ...retry }) });
  return selectStream(source, async (variant, probeSignal) => {
    onProgress?.({ stage: 'metadata', done: 0, total: 0 });
    const probe = await readCdnRange(variant, 0, PROBE_BYTES - 1, probeSignal);
    const total = probe.total;
    if (total < 8 || total > MAX_RESPONSE_BYTES) {
      const failure = rangeFailure('视频超过独立服务单次响应上限');
      if (total > MAX_RESPONSE_BYTES) {
        failure.preloadVariant = variant;
        failure.preloadTotal = total;
      }
      throw failure;
    }
    const readAt = async (offset, length, requestSignal) => {
      if (requestSignal?.aborted) throw requestSignal.reason || new Error('视频读取已取消');
      if (offset >= 0 && length > 0 && offset + length <= probe.data.length) {
        // MP4 planning may patch metadata, so never expose the probe's own bytes.
        return Buffer.from(probe.data.subarray(offset, offset + length));
      }
      const response = await readCdnRange(variant, offset, offset + length - 1, requestSignal);
      if (response.total !== total || response.data.length !== length) throw new Error('视频文件大小发生变化');
      return response.data;
    };
    const plan = await prepareRangePlan(total, (offset, length) => readAt(offset, length, probeSignal),
      variant.contentKey || source.contentKey);
    if (plan.size > MAX_RESPONSE_BYTES) throw rangeFailure('解密视频超过独立服务单次响应上限');
    return { plan, readAt, codec: variant.codec, quality: variant.quality };
  }, { signal, foreground: Boolean(onProgress) });
}

async function cacheWholeNeighbor(vid, playbackSource, estimatedBytes, { signal, label, quality, contentType, seriesId, episodeIndex, expectedDuration }) {
  const prepared = await prepareEpisode(vid, { signal, label, playbackSource, quality, contentType, seriesId, episodeIndex, expectedDuration });
  const cached = prepared.mode === 'cache';
  const bytes = prepared.size || estimatedBytes;
  // A cache lease protects the file during handoff, then can be released. A
  // transient file that did not fit the cache is removed by its dispose().
  await prepared.dispose().catch(() => {});
  if (signal?.aborted) throw signal.reason || new Error('已取消视频预加载');
  return cached ? { vid: episodeKey(vid, quality), bytes, size: bytes, full: true, fullAttempted: true,
    cached: true, stamp: 0, expiresAt: Infinity } : null;
}

/** Warm the nearest playable file or a bounded prefix; never create a player. */
async function prefetchStreamingEpisode(vid, options = {}) {
  const { signal, quality, full = false, label = '', contentType, seriesId, episodeIndex, expectedDuration } = options;
  const key = episodeKey(vid, quality);
  // A partial range file cannot play yet; only skip warming a complete cache
  // entry or a whole-video cache write that is already in progress.
  if (await isVideoCached(key, { includePending: true, includeStaged: false })) {
    warmed.delete(key);
    return { vid: key, bytes: 0, size: 0, full: true, fullAttempted: true,
      stamp: 0, expiresAt: Infinity };
  }
  const active = activeSource(key);
  const existing = active ? null : warmed.get(key);
  const reusable = existing?.expires > Date.now() + WARM_VALIDITY_RESERVE_MS ? existing : null;
  if (reusable?.fallbackOnly) {
    const fileEligible = reusable.preloadTotal > MAX_RESPONSE_BYTES &&
      reusable.preloadTotal <= WARM_FULL_FILE_LIMIT_BYTES;
    if (full && fileEligible && !reusable.fullWarmAttempted) {
      try {
        const ready = await cacheWholeNeighbor(vid, reusable.playbackSource,
          reusable.preloadTotal, options);
        if (ready) {
          warmed.delete(key);
          return ready;
        }
      } catch (fileError) {
        if (signal?.aborted) throw fileError;
      }
      rememberSource(key, { ...reusable, fullWarmAttempted: true });
    }
    const retained = warmed.get(key);
    return { vid: key, bytes: reusable.playbackSource?.prefetchedTail?.bytes.length || 0,
      size: reusable.preloadTotal,
      full: false, fullAttempted: full || !fileEligible || reusable.fullWarmAttempted,
      stamp: retained?.stamp, expiresAt: retained?.expires };
  }
  const needsFilePromotion = full && reusable?.plan?.size > WARM_FULL_LIMIT_BYTES &&
    reusable.plan.size <= WARM_FULL_FILE_LIMIT_BYTES && !reusable.fullWarmAttempted;
  const targetLength = reusable?.plan
    ? (full && reusable.plan.size <= WARM_FULL_LIMIT_BYTES ? reusable.plan.size
      : Math.min(WARM_PREFIX_BYTES, reusable.plan.size)) : 0;
  if (reusable?.prefix?.length >= targetLength && targetLength > 0 && !needsFilePromotion) {
    return { vid: key, bytes: reusable.prefix.length, size: reusable.plan.size,
      stamp: reusable.stamp,
      full: reusable.prefix.length === reusable.plan.size,
      fullAttempted: full || reusable.prefix.length === reusable.plan.size,
      expiresAt: reusable.expires };
  }
  let source;
  try {
    source = active || reusable || await prepareSource(vid, { signal, quality, contentType, seriesId, episodeIndex, expectedDuration });
  } catch (error) {
    if (signal?.aborted || error?.code !== 'RANGE_UNSUPPORTED' || !error.playbackSource) throw error;
    const fileEligible = error.preloadTotal > MAX_RESPONSE_BYTES &&
      error.preloadTotal <= WARM_FULL_FILE_LIMIT_BYTES;
    if (full && fileEligible) {
      // AVPlayer may ask for the whole video on startup. For a nearby episode
      // above the loopback response limit, finish a cancellable native file
      // download in advance so the next player opens file:// immediately.
      try {
        const ready = await cacheWholeNeighbor(vid, error.playbackSource,
          error.preloadTotal, options);
        if (ready) {
          warmed.delete(key);
          return ready;
        }
      } catch (fileError) {
        if (signal?.aborted) throw fileError;
        // The source can still be reused if whole-file warming failed.
      }
    }
    // Large files cannot use the local Range response. Warm a small encrypted
    // tail so whole-file playback can download only the missing prefix later.
    let playbackSource = error.playbackSource;
    if (error.preloadVariant && Number.isSafeInteger(error.preloadTotal) &&
        error.preloadTotal > WARM_FILE_TAIL_BYTES) {
      const total = error.preloadTotal;
      const offset = total - WARM_FILE_TAIL_BYTES;
      try {
        const tail = await readCdnRange(error.preloadVariant, offset, total - 1, signal);
        if (tail.total === total) playbackSource = { ...playbackSource,
          prefetchedTail: { url: error.preloadVariant.url, total, offset,
            bytes: tail.data, validator: tail.validator,
            validatorHeader: tail.validatorHeader } };
      } catch (tailError) {
        if (signal?.aborted) throw tailError;
        // Source-only warming still avoids repeating the playback API lookup.
      }
    }
    signal?.throwIfAborted?.();
    rememberSource(key, { fallbackOnly: true, playbackSource,
      preloadTotal: error.preloadTotal, fullWarmAttempted: full && fileEligible });
    return { vid: key, bytes: playbackSource.prefetchedTail?.bytes.length || 0,
      size: error.preloadTotal,
      full: false, fullAttempted: full || !fileEligible,
      stamp: warmed.get(key).stamp, expiresAt: warmed.get(key).expires };
  }
  if (full && source.plan.size > WARM_FULL_LIMIT_BYTES &&
      source.plan.size <= WARM_FULL_FILE_LIMIT_BYTES && !source.fullWarmAttempted) {
    // This video is still streamable, but AVPlayer may ask for all of it at
    // once. Prewriting a nearby file avoids a long read after the swipe.
    try {
      const ready = await cacheWholeNeighbor(vid, source.playbackSource,
        source.plan.size, options);
      if (ready) {
        warmed.delete(key);
        return ready;
      }
    } catch (fileError) {
      if (signal?.aborted) throw fileError;
      // Keep a short warmed prefix for the regular streaming path.
    }
    source = { ...source, fullWarmAttempted: true };
  }
  const length = full && source.plan.size <= WARM_FULL_LIMIT_BYTES
    ? source.plan.size : Math.min(WARM_PREFIX_BYTES, source.plan.size);
  // A neighbor can first receive a 256 KiB prefix, then become the next
  // autoplay target. Extend that buffer instead of fetching its head again.
  const prefix = source.prefix?.length
    ? await readPlannedRangeWithPrefix(source.plan, 0, length - 1,
      source.readAt, signal, source.prefix)
    : await readPlannedRange(source.plan, 0, length - 1, source.readAt, signal);
  signal?.throwIfAborted?.();
  if (signal?.aborted) throw signal.reason || new Error('已取消视频预加载');
  rememberSource(key, { ...source, prefix }, true);
  const stamp = warmed.get(key).stamp;
  let cached = false;
  if (full && prefix.length === source.plan.size) {
    // Once the nearest episode is complete, persist it before warming farther
    // neighbors. The cache writer checks the same swipe cancellation signal.
    try { cached = await storeCachedVideoBytes(key, prefix, label, signal, source.codec); }
    catch (_) { /* A cache write failure must not discard playable warm bytes. */ }
    if (warmed.get(key)?.stamp === stamp) {
      if (cached) warmed.delete(key);
      else if (signal?.aborted) warmed.set(key, {
        ...partialSource(warmed.get(key)), expires: Date.now() + WARM_TTL_MS,
      });
    }
  }
  const retained = warmed.get(key);
  return { vid: key, bytes: cached ? prefix.length : retained?.prefix?.length || 0,
    size: source.plan.size,
    full: cached || Boolean(retained?.plan && retained.prefix?.length === retained.plan.size),
    fullAttempted: full || prefix.length === source.plan.size,
    cached, stamp: retained?.stamp ?? 0,
    expiresAt: cached ? Infinity : retained?.expires || 0 };
}

/** Start one phone-local HTTP Range session; caller must dispose it on episode change. */
async function prepareStreamingEpisode(vid, { signal, quality, onProgress, label, contentType, seriesId, episodeIndex, expectedDuration } = {}) {
  if (signal?.aborted) throw new Error('已取消视频处理');
  // A feed-to-detail handoff checks a completed cache file, but does not wait
  // for an in-progress cache write before reusing its live source plan.
  const key = episodeKey(vid, quality);
  let source = activeSource(key);
  const recent = warmed.get(key);
  const hasRecentSource = recent?.expires > Date.now();
  const cached = await getCachedVideo(key, { waitPending: !source && !hasRecentSource });
  if (cached) {
    warmed.delete(key);
    onProgress?.({ stage: 'cache', done: cached.size, total: cached.size });
    return cached;
  }
  if (source) warmed.delete(key);
  else source = takeWarm(key);
  if (source?.fallbackOnly) {
    const failure = rangeFailure('本集需整集下载播放');
    failure.playbackSource = source.playbackSource;
    throw failure;
  }
  if (!source) source = await prepareSource(vid, { signal, quality, onProgress, contentType, seriesId, episodeIndex, expectedDuration });
  signal?.throwIfAborted?.();
  const token = crypto.randomBytes(16).toString('hex');
  let listeningPort;
  try { listeningPort = await openSession(token, key, source, label); }
  catch (error) {
    const failure = error instanceof Error ? error : new Error(String(error));
    failure.playbackSource = source.playbackSource;
    throw failure;
  }
  if (signal?.aborted) {
    await closeSession(token);
    throw signal.reason || new Error('已取消视频处理');
  }
  return {
    uri: `http://127.0.0.1:${listeningPort}/__hongguo_media__/${token}.mp4`,
    mode: 'stream', codec: source.codec, quality: source.quality,
    playbackSource: source.playbackSource,
    discardSource() {
      discardSessionSource(token);
      // A failed player response must not be promoted by the async cache writer.
      cancelPendingVideoCacheWrite(key);
    },
    async dispose() { await closeSession(token); },
  };
}

module.exports = { prepareStreamingEpisode, prefetchStreamingEpisode, dropPrefetchedStreamingEpisode };
