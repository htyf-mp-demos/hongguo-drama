// Match upstream 9.1's quality set; compat is a player mode, not a resolution.
const DOWNLOAD_QUALITIES = Object.freeze(require('./quality-options.json').filter(value => value !== 'compat'));

function normalizeDownloadQuality(value = 'auto') {
  if (!DOWNLOAD_QUALITIES.includes(value)) throw new Error('清晰度无效，请选择自动、1080p、720p、540p 或 360p');
  return value;
}

function meetsDownloadQuality({ width, height } = {}, quality = 'auto') {
  quality = normalizeDownloadQuality(quality);
  if (quality === 'auto') return true;
  const dimensions = [Number(width), Number(height)];
  return dimensions.every(value => Number.isFinite(value) && value > 0)
    && Math.min(...dimensions) >= Number.parseInt(quality, 10);
}

// Preserve old auto cache paths. Only canonical, locally generated suffixes
// are accepted. Never send these storage IDs to an upstream endpoint.
const CACHE_ID = /^\d{1,30}(?:-(?:1080|720|540|360)p)?$/;
function episodeKey(vid, quality) {
  const id = String(vid || '');
  if (!/^\d{1,30}$/.test(id)) throw new Error('视频编号无效');
  return normalizeDownloadQuality(quality) === 'auto' ? id : `${id}-${quality}`;
}

module.exports = { CACHE_ID, episodeKey, DOWNLOAD_QUALITY_OPTIONS: DOWNLOAD_QUALITIES, normalizeDownloadQuality, meetsDownloadQuality };
