const { createStore, NAMESPACE } = require('../src/state/model');
const { normalizeCapsule, overlapsCapsule, titleWidthForCapsule } = require('../src/state/capsule');
const { detailRoute, theaterRoute, goBack, initialTabState, selectMainTab } = require('../src/state/navigation');

test('MMKV storage keeps history and favorites in a stable app namespace', () => {
  expect(NAMESPACE).toContain('hongguo-player-htyfappd614a1a8982a58943a10f39bc057e70e');
  const values = new Map();
  const storage = { getString: key => values.get(key), set: (key, value) => values.set(key, value) };
  const store = createStore(storage);
  store.updateProgress({ series_id: '123', series_title: '剧集', episode_index: 4, vid: '456', position_sec: 42 });
  expect(store.getProgress('123').watched_indexes).toEqual([4]);
  expect(store.getHistory()[0].position_sec).toBe(42);
  expect(store.toggleFavorite({ series_id: '123', series_title: '剧集' })).toBe(true);
  expect(createStore(storage).isFavorite('123')).toBe(true);
  expect(store.toggleFavorite({ series_id: '123' })).toBe(false);
  expect(createStore({ getString: () => undefined, set: () => {} }).getHistory()).toEqual([]);
});

test('episode hearts persist per episode without changing series favorites or history', () => {
  const values = new Map();
  const storage = { getString: key => values.get(key), set: (key, value) => values.set(key, value) };
  const store = createStore(storage);
  store.updateProgress({ series_id: '123', series_title: '剧集', episode_index: 2, vid: '456', position_sec: 7 });
  expect(store.toggleEpisodeLike('123', '456')).toBe(true);
  expect(createStore(storage).isEpisodeLiked('123', '456')).toBe(true);
  expect(store.isEpisodeLiked('123', '457')).toBe(false);
  expect(store.isFavorite('123')).toBe(false);
  expect(store.getProgress('123').position_sec).toBe(7);
  expect(store.toggleEpisodeLike('123', '456')).toBe(false);
  expect(() => store.toggleEpisodeLike('123', '../456')).toThrow('编号无效');
});

test('detail and theater routes preserve IDs, episode selection and back action', () => {
  const series = { series_id: '123', series_title: '剧集' };
  const episodes = [{ vid: '10' }, { vid: '11' }];
  expect(detailRoute(series)).toEqual({ name: 'Detail', params: { series } });
  expect(theaterRoute(series, episodes, 1).params).toEqual({ series, episodes, startIndex: 1 });
  expect(() => theaterRoute(series, episodes, 2)).toThrow('播放集数无效');
  const navigation = { canGoBack: jest.fn(() => true), goBack: jest.fn() };
  goBack(navigation);
  expect(navigation.goBack).toHaveBeenCalledTimes(1);
  navigation.canGoBack.mockReturnValue(false);
  goBack(navigation);
  expect(navigation.goBack).toHaveBeenCalledTimes(1);
});

test('main tabs switch without adding duplicate screens to navigation history', () => {
  const catalog = selectMainTab(initialTabState, 'Catalog');
  const actors = selectMainTab(catalog, 'Actors');
  const revisited = selectMainTab(actors, 'Catalog');
  expect(revisited).toEqual({ active: 'Catalog', mounted: ['Home', 'Catalog', 'Actors'] });
  expect(selectMainTab(revisited, 'Catalog')).toBe(revisited);
  expect(selectMainTab(revisited, 'Detail')).toBe(revisited);
});

test('capsule uses SDK logical points and only restricts overlapping title', () => {
  for (const scale of [1, 3]) {
    const capsule = normalizeCapsule({ left: 290, top: 12, width: 80, height: 32, scale });
    expect(capsule).toEqual({ left: 290, top: 12, right: 370, bottom: 44 });
    expect(titleWidthForCapsule({ left: 16, top: 15, right: 350, bottom: 45 }, capsule, 334)).toBe(266);
    expect(titleWidthForCapsule({ left: 16, top: 70, right: 350, bottom: 100 }, capsule, 334)).toBe(334);
    expect(overlapsCapsule({ left: 10, top: 15, right: 100, bottom: 45 }, capsule)).toBe(false);
  }
  expect(normalizeCapsule(null)).toBeNull();
  expect(normalizeCapsule({ left: 1, top: 2, width: -1, height: 20 })).toBeNull();
});


test('existing history and favorites repair expiring cover URLs on read', () => {
  const signed = 'https://p3-reading-sign.fqnovelpic.com/novel-pic/abc123~tplv-large.heic?x-expires=1';
  const expected = 'https://p3-novel.byteimg.com/novel-pic/abc123~tplv-shrink:640:0.image';
  const raw = JSON.stringify({ history: { '123': { series_id: '123', cover: signed, updated_at: 1 } }, favorites: { '123': { series_id: '123', cover: signed, updated_at: 1 } }, episodeLikes: {} });
  const storage = { getString: () => raw, set: jest.fn() };
  const store = createStore(storage);
  expect(store.getProgress('123').cover).toBe(expected);
  expect(store.getHistory()[0].cover).toBe(expected);
  expect(store.getFavorites()[0].cover).toBe(expected);
  expect(storage.set).not.toHaveBeenCalled();
});
