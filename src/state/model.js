const { normalizeCoverUrl } = require('../../packages/hongguo-media/src/cover-url');
const NAMESPACE = 'hongguo-player-htyfappd614a1a8982a58943a10f39bc057e70e-v1';
const KEY = 'user-data';

function createStore(storage) {
  const empty = () => ({ history: {}, favorites: {}, episodeLikes: {} });
  function read() {
    try {
      const raw = storage.getString(KEY);
      const data = raw ? JSON.parse(raw) : empty();
      if (data && typeof data.history === 'object' && typeof data.favorites === 'object' &&
          !Array.isArray(data.history) && !Array.isArray(data.favorites)) {
        if (!data.episodeLikes || typeof data.episodeLikes !== 'object' || Array.isArray(data.episodeLikes)) data.episodeLikes = {};
        return data;
      }
    } catch (_) {}
    return empty();
  }
  function save(data) { storage.set(KEY, JSON.stringify(data)); }
  const withCover = item => item ? { ...item, cover: normalizeCoverUrl(item.cover) } : item;
  return {
    getHistory: () => Object.values(read().history).map(withCover).sort((a, b) => b.updated_at - a.updated_at),
    getProgress: id => withCover(read().history[String(id)]) || null,
    updateProgress(item) {
      const sid = String(item.series_id || '');
      if (!/^\d{1,30}$/.test(sid)) throw new Error('剧集编号无效');
      const data = read();
      const previous = data.history[sid];
      const episode = Number(item.episode_index) || 1;
      const watched = new Set(previous?.watched_indexes || []);
      watched.add(episode);
      data.history[sid] = {
        series_id: sid, series_title: item.series_title || '', cover: normalizeCoverUrl(item.cover),
        content_type: item.content_type === '1003' ? '1003' : '1004',
        episode_index: episode, vid: String(item.vid || ''),
        position_sec: Math.max(0, Number(item.position_sec) || 0),
        duration_sec: Math.max(0, Number(item.duration_sec) || 0),
        watched_indexes: [...watched].slice(0, 10000), updated_at: Date.now(),
      };
      save(data);
      return data.history[sid];
    },
    getFavorites: () => Object.values(read().favorites).map(withCover).sort((a, b) => b.updated_at - a.updated_at),
    isFavorite: id => Boolean(read().favorites[String(id)]),
    isEpisodeLiked: (seriesId, vid) => Boolean(read().episodeLikes[String(seriesId)]?.[String(vid)]),
    toggleEpisodeLike(seriesId, vid) {
      const sid = String(seriesId || ''), episodeId = String(vid || '');
      if (!/^\d{1,30}$/.test(sid) || !/^\d{1,30}$/.test(episodeId)) throw new Error('剧集或分集编号无效');
      const data = read();
      const likes = data.episodeLikes[sid] && typeof data.episodeLikes[sid] === 'object'
        ? { ...data.episodeLikes[sid] } : {};
      if (likes[episodeId]) delete likes[episodeId];
      else likes[episodeId] = true;
      if (Object.keys(likes).length) data.episodeLikes[sid] = likes;
      else delete data.episodeLikes[sid];
      save(data);
      return Boolean(likes[episodeId]);
    },
    toggleFavorite(series) {
      const sid = String(series.series_id || '');
      if (!/^\d{1,30}$/.test(sid)) throw new Error('剧集编号无效');
      const data = read();
      if (data.favorites[sid]) delete data.favorites[sid];
      else data.favorites[sid] = {
        series_id: sid, series_title: series.series_title || '', cover: normalizeCoverUrl(series.cover),
        content_type: series.content_type === '1003' ? '1003' : '1004',
        episode_count: series.episode_count || series.total || 0, updated_at: Date.now(),
      };
      save(data);
      return Boolean(data.favorites[sid]);
    },
  };
}

module.exports = { NAMESPACE, KEY, createStore };
