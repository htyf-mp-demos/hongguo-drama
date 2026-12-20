const { episodeKey, meetsDownloadQuality } = require('./download-quality');
const { Buffer } = require('buffer');
const { abortError, throwIfAborted } = require('./request-signal');
const FS = require('@dr.pogodin/react-native-fs');
const { crypto } = require('./runtime');
const { checkedPlaybackUrl } = require('./app-source');
const { fetchMobilePlaybackSource } = require('./mobile-playback-source');
const { rewriteLocalMp4 } = require('./local-mp4');
const { VIDEO_CACHE_ROOT, getCachedVideo, adoptCachedVideoFile } = require('./rn-cache');

async function remove(path) {
  if (await FS.exists(path)) await FS.unlink(path);
}

function matchingPlaybackSource(source, vid, quality) {
  if (source?.vid !== String(vid)) return false;
  const variants = source.variants || [source];
  if (!Array.isArray(variants) || !variants.length) return false;
  try { return variants.every(variant => variant?.vid === String(vid) && meetsDownloadQuality(variant, quality) &&
    checkedPlaybackUrl(variant.url) === variant.url); }
  catch (_) { return false; }
}

const MAX_PREFETCHED_TAIL_BYTES = 2 * 1024 * 1024;

function prefetchedTailFor(source, variant) {
  const tail = source?.prefetchedTail;
  if (tail?.validator && (typeof tail.validator !== 'string' ||
      tail.validator.length > 256 || /[\r\n]/.test(tail.validator) ||
      !['etag', 'last-modified'].includes(tail.validatorHeader))) return null;
  return tail?.url === variant.url && Number.isSafeInteger(tail.total) &&
    tail.total <= 1024 * 1024 * 1024 && Number.isSafeInteger(tail.offset) &&
    tail.offset > 0 && tail.offset < tail.total && Buffer.isBuffer(tail.bytes) &&
    tail.bytes.length === tail.total - tail.offset &&
    tail.bytes.length <= MAX_PREFETCHED_TAIL_BYTES ? tail : null;
}

function headerValue(headers, name) {
  const key = Object.keys(headers || {}).find(value => value.toLowerCase() === name);
  return key ? String(headers[key]) : '';
}

// RNFS does not consistently apply connectionTimeout on iOS. Bound each
// no-progress interval and the time allowed to start more candidates, while
// allowing a healthy transfer to finish even on a slow mobile connection.
async function download(options, signal, deadline) {
  throwIfAborted(signal);
  const remaining = deadline - Date.now();
  const timeout = () => Object.assign(new Error('视频下载超时，请稍后重试'), { code: 'ETIMEDOUT' });
  if (remaining <= 0) throw timeout();
  let task, timer, written = 0, ended = false, interrupted = false;
  let interrupt;
  const stopped = new Promise((_, reject) => { interrupt = reject; });
  const stop = error => {
    if (ended || interrupted) return;
    interrupted = true;
    interrupt(error);
    try { FS.stopDownload(task.jobId); } catch (_) { /* Already stopped. */ }
  };
  const abort = () => stop(abortError(signal));
  const arm = ms => {
    clearTimeout(timer);
    timer = setTimeout(() => stop(timeout()), ms);
  };
  try {
    arm(Math.min(remaining, 5500));
    task = FS.downloadFile({
      ...options, connectionTimeout: 5500, readTimeout: 15000, progressInterval: 250,
      progress(event) {
        if (ended || interrupted || !(event.bytesWritten > written)) return;
        written = event.bytesWritten;
        arm(15000);
        options.progress(event);
      },
    });
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    return await Promise.race([task.promise, stopped]);
  } finally {
    ended = true;
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    // A native task can finish writing after stopDownload. The unique temp
    // path belongs only to this attempt, never to a successful later retry.
    if (interrupted) task.promise.then(() => remove(options.toFile), () => remove(options.toFile)).catch(() => {});
  }
}

async function prepareEpisode(vid, { signal, onProgress, label, playbackSource, quality, contentType, seriesId, episodeIndex, expectedDuration } = {}) {
  if (signal?.aborted) throw new Error('已取消视频处理');
  const key = episodeKey(vid, quality);
  const cached = await getCachedVideo(key);
  if (cached) {
    onProgress?.({ stage: 'cache', done: cached.size, total: cached.size });
    return cached;
  }
  const hinted = matchingPlaybackSource(playbackSource, vid, quality) ? playbackSource : null;
  const sources = [hinted || await fetchMobilePlaybackSource(vid, { signal, quality, contentType, seriesId, episodeIndex, expectedDuration,
    onRecovery: retry => onProgress?.({ stage: 'source-retry', ...retry }) })];
  const deadline = Date.now() + 24000;
  let lastError;
  for (let sourceIndex = 0; sourceIndex < sources.length; sourceIndex++) {
    const source = sources[sourceIndex];
    for (const variant of source.variants || [source]) {
      if (signal?.aborted) throw new Error('已取消视频处理');
      const id = crypto.randomUUID();
      // Cache initialization already removed abandoned .part files before this job starts.
      const encrypted = `${VIDEO_CACHE_ROOT}/hongguo-${id}.download.part`;
      const output = `${VIDEO_CACHE_ROOT}/hongguo-${id}.mp4.part`;
      if (Date.now() >= deadline) throw Object.assign(new Error('视频下载超时'), { code: 'ETIMEDOUT' });
      try {
        onProgress?.({ stage: 'download', done: 0, total: 0 });
        // TODO(htyf-native): RNFS does not expose each redirect/DNS resolution.
        // Enforce the source player's per-hop media host and public-IP policy in
        // a host HTTP module before claiming security parity. See docs/htyf-migration-gaps.md.
        const headers = { 'Accept-Encoding': 'identity',
          ...(variant.userAgent ? { 'User-Agent': variant.userAgent } : {}),
          ...(variant.referer ? { Referer: variant.referer } : {}) };
        const tail = prefetchedTailFor(source, variant);
        let complete = false;
        let resumedRange = false;
        if (tail) {
          const result = await download({
            fromUrl: variant.url, toFile: encrypted,
            headers: { ...headers, Range: `bytes=0-${tail.offset - 1}`,
              ...(tail.validator ? { 'If-Range': tail.validator } : {}) },
            progress: progress => onProgress?.({ stage: 'download',
              done: progress.bytesWritten, total: tail.total }),
          }, signal, deadline);
          if (signal?.aborted) throw new Error('已取消视频处理');
          const expected = `bytes 0-${tail.offset - 1}/${tail.total}`;
          if (result.statusCode === 206 && Number(result.bytesWritten) === tail.offset &&
              headerValue(result.headers, 'content-range').trim().toLowerCase() === expected &&
              (!tail.validator || headerValue(result.headers, tail.validatorHeader) === tail.validator)) {
            await FS.appendFile(encrypted, tail.bytes.toString('base64'), 'base64');
            complete = true;
            resumedRange = true;
          } else if (result.statusCode === 200 && Number(result.bytesWritten) === tail.total) {
            // The CDN ignored Range but supplied the whole file, so use it once.
            complete = true;
          } else await remove(encrypted);
          if (complete) onProgress?.({ stage: 'download', done: tail.total, total: tail.total });
        }
        if (!complete) {
          if (signal?.aborted) throw new Error('已取消视频处理');
          onProgress?.({ stage: 'download', done: 0, total: 0 });
          const result = await download({
            fromUrl: variant.url, toFile: encrypted, headers,
            progress: progress => onProgress?.({ stage: 'download',
              done: progress.bytesWritten, total: progress.contentLength }),
          }, signal, deadline);
          if (signal?.aborted) throw new Error('已取消视频处理');
          if (result.statusCode !== 200 || !result.bytesWritten) throw new Error(`视频下载失败（HTTP ${result.statusCode}）`);
        }
        const stat = await FS.stat(encrypted);
        const total = Number(stat.size);
        if (signal?.aborted) throw new Error('已取消视频处理');
        if (!Number.isSafeInteger(total) || total < 8 || total > 1024 * 1024 * 1024) {
          throw new Error('视频文件大小超出支持范围');
        }
        if (resumedRange && total !== tail.total) throw new Error('预加载视频大小发生变化');
        if (!variant.contentKey) {
          await FS.moveFile(encrypted, output);
        } else {
          const space = await FS.getFSInfo();
          if (Number(space.freeSpace) < total + 8 * 1024 * 1024) throw new Error('空间不足，无法解密本集');
          await FS.writeFile(output, '', 'utf8');
          await rewriteLocalMp4({
            total, contentKey: variant.contentKey, signal,
            readAt: async (offset, length) => Buffer.from(await FS.read(encrypted, length, offset, 'base64'), 'base64'),
            writeAt: (offset, bytes) => FS.write(output, bytes.toString('base64'), offset, 'base64'),
            onProgress: (done, size) => onProgress?.({ stage: 'decrypt', done, total: size }),
          });
          await remove(encrypted);
        }
        let retained = null;
        try { retained = await adoptCachedVideoFile(key, output, label, variant.codec); }
        catch (_) { /* Playback can still use the completed temporary file. */ }
        if (retained) return { ...retained, codec: retained.codec || variant.codec, quality: variant.quality };
        return {
          uri: `file://${output}`, codec: variant.codec, quality: variant.quality,
          async dispose() { await remove(output); },
        };
      } catch (error) {
        lastError = error;
        await Promise.allSettled([remove(encrypted), remove(output)]);
        if (signal?.aborted) throw error;
        if (error?.code === 'ENOSPC' || error?.message === '空间不足，无法解密本集') throw new Error('空间不足，无法保存本集');
      }
    }
    // A reused CDN URL may have expired. Refresh only after every hinted URL failed.
    if (hinted && sourceIndex === 0 && !signal?.aborted && deadline - Date.now() >= 1000) sources.push(await fetchMobilePlaybackSource(vid, { signal, quality, contentType, seriesId, episodeIndex, expectedDuration }));
  }
  if (lastError?.code === 'ETIMEDOUT') throw lastError;
  throw new Error('本集暂时无法下载，请稍后重试或切换清晰度');
}

module.exports = { prepareEpisode };
