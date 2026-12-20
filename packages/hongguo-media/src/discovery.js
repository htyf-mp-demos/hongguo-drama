const { browseList } = require('./hongguo-app-catalog');
const { browseWebList } = require('./hongguo-web-catalog');
const { searchApp } = require('./hongguo-app-search');
const { searchHongguo } = require('./hongguo-search');
const { searchNewReleasesDetailed, normalizeTitle } = require('./hongguo-app-new');

const { throwIfAborted } = require('./request-signal');
const APP_COOLDOWN = 120000;
// Recently loaded catalog entries can still resolve an exact title while
// search indexes lag behind publication. No history or credentials are stored.
const catalog = new Map();
function retainCatalog(items) {
  for (const item of items) {
    const id = String(item.series_id);
    catalog.delete(id);
    catalog.set(id, { item, until: Date.now() + 120000 });
    if (catalog.size > 400) catalog.delete(catalog.keys().next().value);
  }
}
function exactInCatalog(title) {
  return [...catalog.values()].filter(row => row.until > Date.now() &&
    normalizeTitle(row.item.series_title) === title).map(row => row.item);
}

// A page follows the channel selected on page one. Search is read-only. A
// failed App lookup can cool down without blocking website or release results.
function createSearchDrama({ web = searchHongguo, app = searchApp, newReleases = searchNewReleasesDetailed, local = () => [] } = {}) {
  let appRetryAt = 0;
  return async function searchDrama(keyword, {
    page = 1, cursor = null, channel = null, deadline: requestedDeadline = 0, signal,
    appFirst = false, webRequest, fuzzy = true,
  } = {}) {
    throwIfAborted(signal);
    const clean = String(keyword || '').trim();
    if (!clean || clean.length > 80) throw new Error('搜索词需为 1 至 80 字');
    if (!Number.isInteger(page) || page < 1 || page > 50) throw new Error('搜索页码需为 1 至 50 的整数');
    if (page > 1 && !['web', 'app'].includes(channel)) throw new Error('搜索通道已失效，请重新搜索');
    const deadline = Math.min(Number(requestedDeadline) > 0 ? Number(requestedDeadline) : Infinity, Date.now() + 18000);
    const check = () => {
      throwIfAborted(signal);
      if (deadline <= Date.now()) throw Object.assign(new Error('搜索超时，请稍后重试'), { code: 'ETIMEDOUT' });
    };
    const context = signal ? { signal } : {};
    const webOptions = { ...context, ...(webRequest ? { request: webRequest, retries: 0 } : {}) };
    check();
    if (page > 1) {
      const budget = requestedDeadline ? { deadline } : {};
      const response = channel === 'app'
        ? await app(clean, { page, cursor, ...context, ...budget })
        : { ...await web(clean, { page, ...webOptions, deadline }), channel: 'web', cursor: null };
      check();
      return response;
    }
    const query = normalizeTitle(clean);
    const matches = item => normalizeTitle(item.series_title).includes(query);
    const exact = item => normalizeTitle(item.series_title) === query;
    let triedApp = false, appResult, result, webError;
    const lookupApp = async () => {
      if (triedApp || Date.now() < appRetryAt || deadline - Date.now() < 1000) return;
      triedApp = true;
      try {
        appResult = await app(clean, { page: 1, deadline: Math.min(deadline, Date.now() + 8000), ...context });
        throwIfAborted(signal);
        appRetryAt = 0;
      } catch (error) {
        throwIfAborted(signal);
        if (error.code !== 'APP_INPUT') appRetryAt = Date.now() + APP_COOLDOWN;
      }
    };
    if (appFirst) {
      await lookupApp();
      if (appResult?.results.some(matches)) return appResult;
    }
    const webDeadline = Math.min(deadline, Date.now() + 12000);
    try {
      check();
      const response = await web(clean, { page: 1, deadline: webDeadline, ...webOptions });
      throwIfAborted(signal);
      // Never mutate the cached first page with fuzzy or recent additions.
      result = { ...response, results: [...response.results], channel: 'web', cursor: null };
    } catch (error) {
      throwIfAborted(signal);
      webError = error;
      await lookupApp();
      if (appResult?.results.length)
        return { ...appResult, partial: true, notice: '官网搜索未完成，已显示 App 搜索结果' };
      result = appResult?.hasMore ? { ...appResult, results: [] }
        : { results: [], page: 1, hasMore: false, cursor: null, channel: 'app-new' };
    }
    const merge = (items, flags) => {
      const seen = new Set(result.results.map(item => String(item.series_id)));
      for (const item of items) {
        const id = String(item.series_id);
        if (!seen.has(id)) { seen.add(id); result.results.push({ ...item, ...flags }); }
      }
    };
    if (!webError && fuzzy && query && !result.results.some(matches)) {
      const stripped = clean.normalize('NFKC').replace(/[\s\p{P}\p{S}]+/gu, '');
      const first = clean.normalize('NFKC').split(/[\s\p{P}\p{S}]+/u).find(part => part.length >= 2);
      for (const alternative of new Set([stripped, first].filter(value => value && value !== clean))) {
        if (webDeadline - Date.now() < 1000) break;
        try {
          const extra = await web(alternative, { page: 1, deadline: webDeadline, ...webOptions });
          throwIfAborted(signal);
          merge(extra.results, { fuzzy: true });
          if (result.results.some(matches)) break;
        } catch (_) {
          throwIfAborted(signal);
          result = { ...result, partial: true, notice: '部分补充搜索未完成' };
        }
      }
      if (!result.results.some(matches) && (webRequest || appFirst)) {
        await lookupApp();
        if (appResult) merge(appResult.results.filter(matches), { app_search: true });
      }
    }
    if (query && !result.results.some(exact)) {
      const known = local(query);
      if (known.length) {
        merge(known, { catalog_match: true });
        result.notice = '已补充当前目录中同名的短剧';
      }
    }
    if (fuzzy && query.length >= 2 && !result.results.some(exact)) {
      try {
        const extra = await newReleases(clean, { ...context, deadline: result.results.length ? Math.min(deadline, Date.now() + 2500) : deadline });
        throwIfAborted(signal);
        const merged = new Map(result.results.map(item => [String(item.series_id), item]));
        for (const item of extra.results) {
          const id = String(item.series_id), existing = merged.get(id);
          merged.set(id, existing ? { ...item, ...existing, new_release: true,
            ...(item.released_today ? { released_today: true } : {}) } : item);
        }
        result.results = [...merged.values()];
        if (extra.partial) result = { ...result, partial: true, notice: '上新目录只读取到部分分类' };
      } catch (_) {
        throwIfAborted(signal);
        if (!result.results.length && !result.hasMore) throw new Error(webError ? '官网、App 搜索及上新补搜未完成，请重试' : '上新补搜未完成，请重试');
        result = { ...result, partial: true, notice: '上新补搜未完成，已显示其他搜索结果' };
      }
    }
    if (webError) {
      if (!result.results.length && !result.hasMore) throw new Error('官网和 App 搜索未完成，请重试');
      const notice = !result.results.length ? '官网搜索未完成，App 还有下一页可查'
        : result.results.some(item => item.catalog_match) ? '已从近期浏览的目录找到同名短剧' : '官网搜索未完成，已显示上新补搜结果';
      result = { ...result, partial: true, notice };
    }
    if (result.partial && !result.results.length && !result.hasMore) throw new Error('补充搜索未完成，请重试');
    return result;
  };
}

const searchDrama = createSearchDrama({ local: exactInCatalog });

function createBrowseDrama({ app = browseList, web = browseWebList, remember } = {}) {
  return async function browseDrama(options = {}) {
    const channel = options.catalogChannel || 'app';
    if (channel !== 'app' && channel !== 'web') return { success: false, error: '不支持的红果目录线路' };
    const response = await (channel === 'web' ? web : app)(options);
    if (response?.success && Array.isArray(response.results) && !options.signal?.aborted) remember?.(response.results);
    return response;
  };
}
const browseDrama = createBrowseDrama({ remember: retainCatalog });

module.exports = { searchDrama, browseDrama, createSearchDrama, createBrowseDrama };
