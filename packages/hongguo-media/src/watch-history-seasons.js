// SPDX-License-Identifier: GPL-3.0-only
// Season matching adapted from hongguo-drama 8.9.
function seasonTitle(title) {
  const text = String(title || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  const match = text.match(/^(.*?)(?:(?:第)?([一二三四五六七八九十百零两\d]+)[季部]|[（(](?:第)?([一二三四五六七八九十百零两\d]+)(?:[季部])?[）)]|season(\d+))$/i);
  if (!match) return { base: text, season: 1, explicit: false };
  const value = match[2] || match[3] || match[4];
  let season = Number(value);
  if (!Number.isFinite(season)) {
    const digits = {零:0,一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9};
    let n = 0, digit = 0;
    for (const char of value) {
      if (char === '十' || char === '百') { n += (digit || 1) * (char === '十' ? 10 : 100); digit = 0; }
      else digit = digits[char] || 0;
    }
    season = /[十百]/.test(value) ? n + digit : Number([...value].map(char => digits[char]).join(''));
  }
  // Bare bracket numbers can be years or other title metadata; accept only modest season numbers.
  if (match[3] && season > 99) return { base: text, season: 1, explicit: false };
  if (!Number.isSafeInteger(season) || season < 1) return { base: text, season: 1, explicit: false, invalid: true };
  return { base: match[1], season, explicit: true };
}

// HTYF currently supports the Hongguo source only.
function sourceOf(id) { return /^\d{6,30}$/.test(id) ? 'hongguo' : null; }

function familyKey(series) {
  const parsed = seasonTitle(series?.series_title);
  const source = sourceOf(String(series?.series_id || ''));
  if (!source || !parsed.base || parsed.invalid) return '';
  return `${source}\u0000${parsed.base}`;
}

function seasonOf(series) {
  const parsed = seasonTitle(series?.series_title);
  return parsed.invalid ? 0 : parsed.season;
}

// shortcut: independent sequels have no authoritative relation; only exact base titles with higher explicit seasons qualify.
function findSequels(series, candidates, afterSeason = 0) {
  const current = seasonTitle(series.series_title);
  const source = sourceOf(String(series.series_id));
  if (!current.base || current.invalid || !source) return [];
  const seen = new Set([String(series.series_id)]);
  return candidates.filter(candidate => {
    const id = String(candidate.series_id || '');
    const next = seasonTitle(candidate.series_title);
    if (seen.has(id) || sourceOf(id) !== source || !next.explicit || next.invalid || next.base !== current.base || next.season <= Math.max(current.season, afterSeason)) return false;
    seen.add(id);
    return true;
  }).sort((a, b) => seasonTitle(a.series_title).season - seasonTitle(b.series_title).season)
    .slice(0, 10).map(candidate => ({ series_id: String(candidate.series_id), series_title: String(candidate.series_title) }));
}

function findPrequels(series, candidates, beforeSeason = Infinity) {
  const current = seasonTitle(series?.series_title);
  const source = sourceOf(String(series?.series_id || ''));
  const upper = Math.min(current.season, Number.isFinite(beforeSeason) ? beforeSeason : Infinity);
  if (!current.base || current.invalid || !source || upper <= 1) return [];
  const seen = new Set([String(series.series_id)]);
  return (candidates || []).filter(candidate => {
    const id = String(candidate?.series_id || '');
    const prev = seasonTitle(candidate?.series_title);
    if (seen.has(id) || sourceOf(id) !== source || prev.invalid || prev.base !== current.base || prev.season >= upper) return false;
    seen.add(id);
    return true;
  }).sort((a, b) => seasonTitle(b.series_title).season - seasonTitle(a.series_title).season)
    .slice(0, 10).map(candidate => ({ series_id: String(candidate.series_id), series_title: String(candidate.series_title) }));
}


module.exports = { seasonTitle, sourceOf, familyKey, seasonOf, findSequels, findPrequels };
