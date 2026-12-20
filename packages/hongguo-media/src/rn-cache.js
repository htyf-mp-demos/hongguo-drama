const FS = require('@dr.pogodin/react-native-fs');
const { CACHE_LIMITS, createVideoCache } = require('./video-cache');

const VIDEO_CACHE_ROOT = `${FS.CachesDirectoryPath}/hongguo-video-cache`;
const cache = createVideoCache(FS, VIDEO_CACHE_ROOT);

module.exports = {
  VIDEO_CACHE_ROOT,
  VIDEO_CACHE_LIMITS: CACHE_LIMITS,
  getCachedVideo: cache.get,
  isVideoCached: cache.has,
  adoptCachedVideoFile: cache.adoptFile,
  storeCachedVideoBytes: cache.storeBuffer,
  storeCachedVideoRange: cache.storeRange,
  cancelPendingVideoCacheWrite: cache.cancelPending,
  discardIncompleteVideoCache: cache.discardStaged,
  getVideoCacheInfo: cache.info,
  setVideoCacheLimit: cache.setLimit,
  removeCachedVideo: vid => cache.remove(vid),
  invalidateCachedVideo: vid => cache.remove(vid, true),
  clearVideoCache: cache.clear,
};
