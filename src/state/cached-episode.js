const { CACHE_ID } = require('../../packages/hongguo-media/src/download-quality');

// Only use IDs listed by the completed-file cache. No path or remote URL is
// accepted by the screen, including when it was opened from watch history.
function cachedEpisode(entries, saved) {
  if (!saved || !/^\d{1,30}$/.test(saved.vid)) return null;
  const matches = entries.filter(entry => typeof entry.vid === 'string' && CACHE_ID.test(entry.vid)
    && entry.vid.split('-')[0] === saved.vid && entry.size > 0);
  return matches.find(entry => entry.vid === saved.vid) ||
    matches.sort((a, b) => parseInt(b.vid.split('-')[1], 10) - parseInt(a.vid.split('-')[1], 10))[0] || null;
}

function cachedRoute(entry, resume = false) {
  if (!entry || typeof entry.vid !== 'string' || !CACHE_ID.test(entry.vid)) throw new Error('无效的缓存编号');
  return { name: 'CachedEpisode', params: { cacheId: entry.vid, title: entry.label || '已缓存视频', resume } };
}
module.exports = { cachedEpisode, cachedRoute };
