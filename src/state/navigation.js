function detailRoute(series) {
  if (!/^\d{1,30}$/.test(String(series?.series_id || ''))) throw new Error('剧集编号无效');
  return { name: 'Detail', params: { series } };
}

function resumeEpisodeIndex(episodes, saved) {
  if (!episodes.length || !saved) return 0;
  if (saved.vid) {
    const match = episodes.findIndex(item => String(item.vid) === String(saved.vid));
    if (match !== -1) return match;
  }
  const index = Number(saved.episode_index) - 1;
  return Number.isSafeInteger(index) ? Math.max(0, Math.min(index, episodes.length - 1)) : 0;
}

function theaterRoute(series, episodes, startIndex) {
  if (!Array.isArray(episodes) || !episodes.length || !Number.isInteger(startIndex) ||
      startIndex < 0 || startIndex >= episodes.length) throw new Error('播放集数无效');
  return { name: 'Theater', params: { series, episodes, startIndex } };
}

function goBack(navigation) {
  if (navigation.canGoBack()) navigation.goBack();
}

const MAIN_TABS = ['Home', 'Catalog', 'Actors', 'My'];
const initialTabState = { active: 'Home', mounted: ['Home'] };

function selectMainTab(state, tab) {
  if (!MAIN_TABS.includes(tab) || state.active === tab) return state;
  return {
    active: tab,
    mounted: state.mounted.includes(tab) ? state.mounted : [...state.mounted, tab],
  };
}

module.exports = { resumeEpisodeIndex, detailRoute, theaterRoute, goBack, MAIN_TABS, initialTabState, selectMainTab };
