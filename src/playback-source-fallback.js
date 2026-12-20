// A source rejection cannot be repaired by fetching the same source again via
// the whole-file path. CDN/Range failures may still use a known source hint.
function sourceRejected(error) {
  const status = Number(error?.status ?? error?.response?.status);
  return ['QUALITY_UNAVAILABLE', 'NO_COMPATIBLE_SOURCE', 'EMPTY_RESPONSE', 'BUSINESS_REJECTED', 'DEVICE_REGISTRATION_FAILED', 'SECURITY_BLOCKED', 'HTTP_403', 'HTTP_429'].includes(error?.code)
    || (!error?.playbackSource && (status === 403 || status === 429));
}

async function prepareWithFileFallback(media, vid, options, onFallback) {
  try { return await media.prepareStreamingEpisode(vid, options); }
  catch (error) {
    if (options.signal?.aborted || sourceRejected(error)) throw error;
    onFallback?.();
    return media.prepareEpisode(vid, { ...options, playbackSource: error?.playbackSource });
  }
}

module.exports = { sourceRejected, prepareWithFileFallback };
