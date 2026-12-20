// Preserve complete mobile card metadata while using upstream season matching.
const { findSeriesSequels } = require('./series-search');
const { searchDrama } = require('./discovery');
const { throwIfAborted } = require('./request-signal');

function createSeasonFinder(search = searchDrama) {
  return async function findRelatedSeasons(series, localCandidates = [], { direction = 'next', signal, deadline, webRequest, appFirst } = {}) {
    throwIfAborted(signal);
    if (!['prev', 'next'].includes(direction)) throw new Error('查找方向无效');
    const budget = Number(deadline) > 0 ? Number(deadline) : Date.now() + 18000;
    const local = Array.isArray(localCandidates) ? localCandidates : [];
    const cards = new Map(local.filter(item => item?.series_id).map(item => [String(item.series_id), item]));
    const query = async (keyword, options) => {
      throwIfAborted(signal);
      const response = await search(keyword, { deadline: options.deadline, signal, webRequest, appFirst, fuzzy: options.fuzzy });
      throwIfAborted(signal);
      if (!response || !Array.isArray(response.results)) throw new Error('来源未返回有效搜索结果');
      for (const item of response.results) if (item?.series_id) {
        const id = String(item.series_id);
        cards.set(id, { ...cards.get(id), ...item });
      }
      return { ...response, success: response?.success !== false, ...(response?.partial && response.notice ? { error: response.notice } : {}) };
    };
    const result = await findSeriesSequels(series, local, query, { direction, deadline: budget });
    throwIfAborted(signal);
    return { ...result, results: (result.results || []).map(item => ({ ...cards.get(String(item.series_id)), ...item })) };
  };
}
const findRelatedSeasons = createSeasonFinder();
module.exports = { createSeasonFinder, findRelatedSeasons };
