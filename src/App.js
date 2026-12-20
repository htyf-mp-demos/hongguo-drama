import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Animated, AppState, BackHandler, FlatList, Image, Keyboard, Linking, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { NavigationContainer, useFocusEffect, useIsFocused } from '@react-navigation/native';
import { createStackNavigator } from '@react-navigation/stack';
import Slider from '@react-native-community/slider';
import Video from './CodecVideo';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import jssdk from '@htyf-mp/js-sdk';
import media from '../packages/hongguo-media/react-native';
import { mmkv, store } from './state/storage';
import { createSearchHistory, filterSearchHistory } from './state/search-history';
import { createDanmakuPreferences } from './state/danmaku';
import DanmakuOverlay from './DanmakuOverlay';
import { resumeEpisodeIndex, detailRoute, initialTabState, selectMainTab, theaterRoute } from './state/navigation';
import { normalizeCapsule } from './state/capsule';
import { Action, colors, DramaCard, Icon, Page, SkeletonActorDetail, SkeletonActorRows, SkeletonDramaDetail, SkeletonFeed, SkeletonGrid, Status, styles, Tabs } from './ui';
import FeedVideo from './FeedVideo';
import PlayerSheet from './PlayerSheet';
import useOfficialSearch from './useOfficialSearch';
import { createRequestSlot, requestMessage as message } from './request-state';
import { DOWNLOAD_QUALITY_OPTIONS, episodeKey } from '../packages/hongguo-media/src/download-quality';
import CacheManager from './CacheManager';
import CachedEpisode from './CachedEpisode';
import { cachedEpisode, cachedRoute } from './state/cached-episode';
import { createNearbyPreloader, createPageSettleScheduler, createPlaybackPreloadGate } from './feed-preload';
import { DEFAULT_VIDEO_RESIZE_MODE } from './player-settings';
import { prepareWithFileFallback } from './playback-source-fallback';
import { customSleepMinutes, sleepTimerExpired, sleepTimerLabel } from './sleep-timer';

const Stack = createStackNavigator();
const searchHistory = createSearchHistory(mmkv);
const sourcePack = media.createSourcePackService({ storage: mmkv });
const danmakuPreferences = createDanmakuPreferences(mmkv, media.newDanmakuDeviceId);
media.setDanmakuIdentityProvider(() => danmakuPreferences.identity());
const CATEGORIES = [
  ['hot-drama', '热门榜单'], ['hot-real-drama', '真人热榜'], ['hot-comic-drama', '漫剧热榜'], ['hot-ai-drama', 'AI 热榜'], ['real-drama', '真人短剧'],
  ['comic-drama', '精品漫剧'], ['ai-drama', 'AI 短剧'],
];
const HOT_WORDS = ['离婚', '战神', '重生', '逆袭', '神医', '千金', '豪门', '甜宠'];
const THEATER_FOCUS_IDLE_MS = 8000;
function useRequestSlot() {
  const slot = useMemo(createRequestSlot, []);
  useEffect(() => slot.cancel, [slot]);
  return slot;
}
const reviewDate = value => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('zh-CN');
};
const feedKeyExtractor = item => String(item.series_id);
const episodeKeyExtractor = item => String(item.vid);
const openDrama = (navigation, series) => {
  const route = detailRoute(series);
  navigation.push(route.name, route.params);
};
const playbackRouteForSeries = async (series, signal) => {
  const detail = await media.fetchEpisodeList(series.series_id, { signal, contentType: series.content_type });
  const episodes = detail?.episodes || [];
  if (!episodes.length) throw new Error('暂无可播放剧集');
  const saved = store.getProgress(series.series_id);
  const index = resumeEpisodeIndex(episodes, saved);
  return theaterRoute({ ...series, ...detail }, episodes, index);
};

function SearchTrigger({ navigation }) {
  return <Pressable accessibilityRole="button" accessibilityLabel="搜索短剧" onPress={() => navigation.navigate('Search')} style={appStyles.headerIcon}>
    <Icon name="search" />
  </Pressable>;
}

function Home({ navigation, mode = 'Home', onTabPress, isActive = true }) {
  const [category, setCategory] = useState('hot-drama');
  const [catalogChannel, setCatalogChannel] = useState(() => {
    try { return mmkv.getString(mode === 'Catalog' ? 'catalog-channel-v1' : 'feed-channel-v1') === 'web' ? 'web' : 'app'; } catch (_) { return 'app'; }
  });
  const [genre, setGenre] = useState('');
  const [items, setItems] = useState([]);
  const [genres, setGenres] = useState([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [failedPage, setFailedPage] = useState(null);
  const failedBatch = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const [feedHeight, setFeedHeight] = useState(0);
  const [feedIndex, setFeedIndex] = useState(0);
  const [feedScrolling, setFeedScrolling] = useState(false);
  const [feedReady, setFeedReady] = useState(false);
  const [appActive, setAppActive] = useState(true);
  const [appStateEpoch, setAppStateEpoch] = useState(0);
  const [startingSeriesId, setStartingSeriesId] = useState('');
  const [playError, setPlayError] = useState(null);
  const [favoriteTick, setFavoriteTick] = useState(0);
  const requestId = useRef(0);
  const catalogRequest = useRequestSlot();
  const opening = useRequestSlot();
  const playbackRequestId = useRef(0);
  const playbackOpening = useRef(false);
  const loadingPage = useRef(false);
  const loadedPage = useRef(0);
  const loadedItems = useRef([]);
  const hasNextPage = useRef(false);
  const catalogList = useRef(null);
  const feedIndexRef = useRef(0);
  const feedDirection = useRef(1);
  const feedScrollSettler = useRef(null);
  if (!feedScrollSettler.current) feedScrollSettler.current = createPageSettleScheduler();
  const feedPreloader = useRef(null);
  if (!feedPreloader.current) feedPreloader.current = createNearbyPreloader({
    keyOf: item => String(item.series_id),
    warm: async (item, { signal, priority }) => {
      const detail = await media.fetchEpisodeList(item.series_id, { signal, contentType: item.content_type });
      const episodes = detail?.episodes || [];
      if (!episodes.length) return null;
      const saved = store.getProgress(item.series_id);
      const episodeIndex = resumeEpisodeIndex(episodes, saved);
      return media.prefetchStreamingEpisode(episodes[episodeIndex].vid,
        { signal, full: priority === 0, contentType: episodes[episodeIndex].content_type, seriesId: item.series_id, episodeIndex: episodes[episodeIndex].vid_index, expectedDuration: episodes[episodeIndex].duration,
          label: `${item.series_title} · 第 ${episodeIndex + 1} 集` });
    },
    release: value => media.dropPrefetchedStreamingEpisode(value),
  });
  const isFocused = useIsFocused();
  const { width } = useWindowDimensions();
  const capsule = normalizeCapsule(jssdk.getMenuButtonBoundingClientRect?.());
  const topInset = capsule ? Math.max(16, width - capsule.left + 8) : 16;
  const load = useCallback(async (nextPage = 1, refresh = false, batch = false) => {
    if (nextPage > 1 && (loadingPage.current || nextPage !== loadedPage.current + 1 || (!refresh && !hasNextPage.current))) return;
    const request = catalogRequest.start([catalogChannel, category, genre, nextPage].join('/'));
    if (!request) return;
    const id = ++requestId.current;
    loadingPage.current = true; setRefreshing(refresh && nextPage === 1);
    setLoading(true); setError('');
    try {
      const response = await media.browseDrama({ signal: request.signal, category, genre, page: nextPage, forceRefresh: refresh,
        catalogChannel, catalogScope: mode === 'Catalog' ? 'browse' : 'default' });
      if (!response.success) {
        const cause = new Error(response.code === 'APP_CURSOR' && nextPage > 1
          ? '分页已过期，请重试以刷新剧场' : response.error || '目录加载失败');
        cause.retryPage = response.code === 'APP_CURSOR' ? 1 : nextPage;
        throw cause;
      }
      if (id !== requestId.current) return;
      if (!Array.isArray(response.results)) throw new Error('目录数据格式异常');
      const previous = nextPage === 1 || batch ? [] : loadedItems.current;
      const seen = new Set(previous.map(item => String(item.series_id)));
      const additions = response.results.filter(item => {
        const key = String(item.series_id);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (batch && !additions.length) {
        hasNextPage.current = false; setMore(false); return;
      }
      if (nextPage === 1 && mode === 'Home') {
        feedIndexRef.current = 0; setFeedIndex(0); setFeedReady(false);
        catalogList.current?.scrollToOffset({ offset: 0, animated: false });
      }
      loadedItems.current = [...previous, ...additions];
      loadedPage.current = nextPage;
      hasNextPage.current = Boolean(response.hasMore) && additions.length > 0;
      setItems(loadedItems.current);
      setGenres(response.genres || []); setMore(hasNextPage.current); setFailedPage(null);
    } catch (cause) { if (id === requestId.current) { hasNextPage.current = false; failedBatch.current = batch; setError(message(cause)); setFailedPage(cause.retryPage || nextPage); } }
    finally { request.finish(); if (id === requestId.current) { loadingPage.current = false; setRefreshing(false); setLoading(false); } }
  }, [category, genre, catalogChannel, mode, catalogRequest]);
  useEffect(() => {
    loadedItems.current = []; loadedPage.current = 0; hasNextPage.current = false;
    feedIndexRef.current = 0; setFeedReady(false); setFeedScrolling(false);
    setItems([]); setMore(false); setError(''); setFailedPage(null); setFeedIndex(0);
    load(1);
    return () => { requestId.current++; catalogRequest.cancel(); loadingPage.current = false; };
  }, [load]);
  useEffect(() => {
    if (!isActive || !isFocused) { playbackRequestId.current++; playbackOpening.current = false; setStartingSeriesId(''); setPlayError(null); }
    return () => { opening.cancel(); playbackRequestId.current++; playbackOpening.current = false; };
  }, [isActive, isFocused, opening]);
  useEffect(() => {
    if (!isActive || !isFocused) { setFeedReady(false); setFeedScrolling(false); }
  }, [isActive, isFocused]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', next => {
      if (next !== 'active') feedPreloader.current.setFocus([], -1, { enabled: false, ready: false });
      setAppActive(next === 'active');
      setAppStateEpoch(value => value + 1);
    });
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    feedPreloader.current.setFocus(items, feedIndex, {
      enabled: mode === 'Home' && isActive && isFocused && appActive,
      ready: feedReady,
      direction: feedDirection.current,
    });
  }, [items, feedIndex, feedReady, mode, isActive, isFocused, appActive, appStateEpoch]);
  useEffect(() => () => {
    feedScrollSettler.current?.dispose();
    feedPreloader.current?.dispose();
  }, []);
  const isCatalog = mode === 'Catalog';
  const cards = items;
  const resetCatalog = () => { catalogList.current?.scrollToOffset({ offset: 0, animated: false }); };
  const nextBatch = () => {
    if (loadingPage.current) return;
    resetCatalog();
    if (hasNextPage.current) load(loadedPage.current + 1, false, true);
    else load(1, true);
  };
  const changeCatalogFilter = (nextCategory, nextGenre) => {
    if (category === nextCategory && genre === nextGenre) {
      if (!category.startsWith('hot-')) nextBatch();
      return;
    }
    resetCatalog();
    requestId.current++;
    setItems([]); setGenres([]); setMore(false); setLoading(true); setError('');
    setCategory(nextCategory); setGenre(nextGenre);
  };
  const changeCatalogChannel = next => {
    if (catalogChannel === next) return;
    resetCatalog(); requestId.current++; setItems([]); setGenres([]); setMore(false); setLoading(true); setError('');
    setGenre(''); setCatalogChannel(next);
    try { mmkv.set(mode === 'Catalog' ? 'catalog-channel-v1' : 'feed-channel-v1', next); } catch (_) { /* The selection still applies in this session. */ }
  };
  const retryCatalog = () => {
    const retryPage = failedPage || 1;
    if (retryPage === 1) resetCatalog();
    load(retryPage, true, retryPage > 1 && failedBatch.current);
  };
  const toggleFeedFavorite = useCallback(item => {
    store.toggleFavorite(item);
    setFavoriteTick(value => value + 1);
  }, []);
  const startWatching = useCallback(async item => {
    if (playbackOpening.current) return;
    const request = opening.start(item.series_id);
    if (!request) return;
    playbackOpening.current = true;
    const id = ++playbackRequestId.current;
    setStartingSeriesId(item.series_id); setPlayError(null);
    try {
      const route = await playbackRouteForSeries(item, request.signal);
      if (id !== playbackRequestId.current) return;
      navigation.push(route.name, route.params);
    } catch (cause) {
      if (id === playbackRequestId.current) setPlayError({ seriesId: item.series_id, message: message(cause) });
    } finally {
      request.finish();
      if (id === playbackRequestId.current) { playbackOpening.current = false; setStartingSeriesId(''); }
    }
  }, [navigation, opening]);
  const openFeedEpisode = useCallback((series, episodes, index) => {
    const route = theaterRoute(series, episodes, index);
    navigation.push(route.name, route.params);
  }, [navigation]);
  const settleFeedScroll = useCallback(offset => {
    feedScrollSettler.current.cancel();
    const next = Math.max(0, Math.min(loadedItems.current.length - 1,
      Math.round(offset / feedHeight)));
    if (next !== feedIndexRef.current) {
      opening.cancel(); playbackRequestId.current++; playbackOpening.current = false;
      setStartingSeriesId(''); setPlayError(null);
      feedDirection.current = next > feedIndexRef.current ? 1 : -1;
      feedIndexRef.current = next;
      setFeedReady(false); setFeedIndex(next);
    }
    setFeedScrolling(false);
    feedPreloader.current.setScrolling(false);
  }, [feedHeight, opening]);
  const renderFeedItem = useCallback(({ item, index }) => {
    const isFavorite = store.isFavorite(item.series_id);
    const progress = store.getProgress(item.series_id);
    return <View style={[appStyles.feedSlide, { height: feedHeight }]}>
      <FeedVideo series={item} height={feedHeight} active={isActive && isFocused && index === feedIndex}
        scrolling={feedScrolling} onOpenFull={openFeedEpisode}
        openingError={playError?.seriesId === item.series_id ? playError.message : ''}
        onManualRetry={() => { setPlayError(null); feedPreloader.current.resetRejection(); }}
        onPlaybackReady={ready => { if (index === feedIndexRef.current) setFeedReady(ready); }} />
      <Svg pointerEvents="none" style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Defs><LinearGradient id="feedShade" x1="0%" y1="0%" x2="0%" y2="100%">
          <Stop offset="0%" stopColor="#000" stopOpacity="0.07" />
          <Stop offset="48%" stopColor="#000" stopOpacity="0.13" />
          <Stop offset="72%" stopColor="#000" stopOpacity="0.82" />
          <Stop offset="100%" stopColor="#000" stopOpacity="0.98" />
        </LinearGradient></Defs>
        <Rect width="100%" height="100%" fill="url(#feedShade)" />
      </Svg>
      <View style={appStyles.feedRail}>
        <Pressable accessibilityRole="button" accessibilityLabel={isFavorite ? '取消收藏' : '加入收藏'}
          onPress={() => toggleFeedFavorite(item)} style={appStyles.feedRailButton}>
          <Icon name="star" size={28} color={isFavorite ? colors.accent : '#fff'}
            fill={isFavorite ? colors.accent : 'none'} />
          <Text style={appStyles.feedRailText}>{isFavorite ? '已收藏' : '收藏'}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="查看短剧详情"
          onPress={() => openDrama(navigation, item)} style={appStyles.feedRailButton}>
          <Icon name="list" size={27} color="#fff" /><Text style={appStyles.feedRailText}>详情</Text>
        </Pressable>
      </View>
      <View style={appStyles.feedCopy}>
        <Text style={appStyles.feedKicker}>{progress ? `上次看到第 ${progress.episode_index} 集 · ${formatTime(progress.position_sec)}` : item.tags?.slice(0, 3).join('  /  ') || '今日热播'}</Text>
        <Text numberOfLines={2} style={appStyles.feedTitle}>{item.series_title}</Text>
        <Text numberOfLines={2} style={appStyles.feedDescription}>{item.description || ''}</Text>
        <View style={appStyles.feedMeta}><Text style={appStyles.feedCount}>{item.episode_count ? `全 ${item.episode_count} 集` : '短剧'}</Text><Text style={appStyles.feedPosition}>{index + 1} / {items.length}</Text></View>
        <Pressable accessibilityRole="button" accessibilityLabel={`播放${item.series_title}`}
          disabled={Boolean(startingSeriesId)} onPress={() => startWatching(item)}
          style={[appStyles.feedWatch, startingSeriesId ? appStyles.disabled : null]}>
          <Icon name="play" size={17} color="#fff"/><Text style={appStyles.feedWatchText}>{startingSeriesId === item.series_id ? '正在打开…' : progress ? `继续第 ${progress.episode_index} 集` : '立即播放'}</Text>
        </Pressable>
      </View>
    </View>;
  }, [feedHeight, isActive, isFocused, feedIndex, feedScrolling, openFeedEpisode,
    toggleFeedFavorite, navigation, items.length, startingSeriesId, startWatching, playError, favoriteTick]);
  const getFeedItemLayout = useCallback((_, index) => ({
    length: feedHeight, offset: feedHeight * index, index,
  }), [feedHeight]);
  const onFeedScrollBeginDrag = useCallback(() => {
    feedScrollSettler.current.cancel(); setFeedScrolling(true);
    feedPreloader.current.setScrolling(true);
  }, []);
  const onFeedMomentumScrollBegin = useCallback(() => {
    feedScrollSettler.current.cancel();
    setFeedScrolling(true);
    feedPreloader.current.setScrolling(true);
  }, []);
  const onFeedScrollEndDrag = useCallback(event => {
    feedScrollSettler.current.schedule(event.nativeEvent.contentOffset.y, settleFeedScroll);
  }, [settleFeedScroll]);
  const onFeedMomentumScrollEnd = useCallback(event => {
    feedScrollSettler.current.finish(event.nativeEvent.contentOffset.y, settleFeedScroll);
  }, [settleFeedScroll]);
  const onFeedEndReached = useCallback(() => {
    if (hasNextPage.current && !loadingPage.current) load(loadedPage.current + 1);
  }, [load]);
  if (!isCatalog) return <SafeAreaView style={appStyles.feedPage}>
    <View style={[appStyles.feedHeader, { paddingRight: topInset }]}>
      <View style={appStyles.feedNav}><Text style={appStyles.feedNavActive}>推荐</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="进入剧场" onPress={() => onTabPress('Catalog')} style={appStyles.feedNavButton}><Text style={appStyles.feedNavInactive}>剧场</Text></Pressable></View>
      <Pressable accessibilityRole="button" accessibilityLabel="搜索短剧" onPress={() => navigation.navigate('Search')} style={appStyles.feedSearch}><Icon name="search" color="#fff" /></Pressable>
    </View>
    <View style={appStyles.feedViewport} onLayout={event => { if (event.nativeEvent.layout.height > 0) setFeedHeight(event.nativeEvent.layout.height); }}>
      {feedHeight > 0 && items.length > 0 ? <FlatList ref={catalogList} data={items}
        keyExtractor={feedKeyExtractor} renderItem={renderFeedItem}
        pagingEnabled snapToInterval={feedHeight} snapToAlignment="start" decelerationRate="fast" disableIntervalMomentum
        showsVerticalScrollIndicator={false}
        onScrollBeginDrag={onFeedScrollBeginDrag}
        onMomentumScrollBegin={onFeedMomentumScrollBegin}
        onScrollEndDrag={onFeedScrollEndDrag} onMomentumScrollEnd={onFeedMomentumScrollEnd}
        getItemLayout={getFeedItemLayout}
        initialNumToRender={2} maxToRenderPerBatch={2} windowSize={3} removeClippedSubviews
        onEndReached={onFeedEndReached} onEndReachedThreshold={0.5} /> : loading ? <SkeletonFeed /> : <View style={appStyles.feedStatus}>
          {error ? <><Text style={appStyles.feedStatusText}>{error}</Text><Action label="重试" active onPress={() => load(1, true)} />
            <Action label={catalogChannel === 'app' ? '切换官网目录' : '切换 App 目录'} dark onPress={() => changeCatalogChannel(catalogChannel === 'app' ? 'web' : 'app')} /></> : <Text style={appStyles.feedStatusText}>暂无推荐短剧</Text>}
        </View>}
      {items.length > 1 && feedIndex === 0 && !feedReady && !error && <Text style={appStyles.feedSwipeHint}>上滑发现更多 ↑</Text>}
      {!!error && items.length > 0 && <View style={appStyles.feedLoadError}>
        <Text numberOfLines={2} style={appStyles.feedLoadErrorText}>内容加载失败：{error}</Text>
        <Action label="重试" active onPress={() => load(failedPage || 1, true)} />
      </View>}
    </View>
    <Tabs active="Home" onTabPress={onTabPress} dark />
  </SafeAreaView>;
  return <Page navigation={navigation} title="剧场" active="Catalog" onTabPress={onTabPress} large scroll={false}>
    <FlatList ref={catalogList} refreshing={refreshing && items.length > 0}
      onRefresh={() => load(1, true)} data={cards} keyExtractor={item => String(item.series_id)} numColumns={3}
      style={styles.content} contentContainerStyle={styles.contentPad} columnWrapperStyle={appStyles.catalogRow}
      renderItem={({ item, index }) => <DramaCard item={item} rank={category.startsWith('hot-') ? item.rank || index + 1 : null} compact onPress={() => openDrama(navigation, item)} />}
      ListHeaderComponent={<>
        <Pressable accessibilityRole="button" accessibilityLabel="搜索剧名或题材" onPress={() => navigation.navigate('Search')}
          style={({ pressed }) => [appStyles.discoverBar, pressed && appStyles.pressed]}>
          <Icon name="search" size={19} color={colors.muted} /><Text style={appStyles.discoverText}>搜索剧名或题材</Text>
        </Pressable>
        <View style={appStyles.catalogTabs}>{[['app', 'App 目录'], ['web', '官网目录']].map(([source, label]) =>
          <Pressable key={source} accessibilityRole="tab" accessibilityState={{ selected: catalogChannel === source }}
            onPress={() => changeCatalogChannel(source)}
            style={[appStyles.catalogTab, catalogChannel === source && appStyles.catalogTabActive]}>
            <Text style={[appStyles.catalogLabel, catalogChannel === source && appStyles.link]}>{label}</Text>
          </Pressable>)}</View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={appStyles.chipScroll}>
          {CATEGORIES.map(([key, label]) => <Action key={key} label={label} active={category === key}
            onPress={() => changeCatalogFilter(key, '')} />)}
        </ScrollView>
        {genres.length > 0 && !category.startsWith('hot-') && <ScrollView horizontal showsHorizontalScrollIndicator={false} style={appStyles.chipScroll}>
          <Action label="全部题材" active={!genre} onPress={() => changeCatalogFilter(category, '')} />
          {genres.map(item => <Action key={item.slug} label={item.label} active={genre === item.slug} onPress={() => changeCatalogFilter(category, item.slug)} />)}
        </ScrollView>}
        <View style={appStyles.sectionHeading}>
          <Text style={appStyles.sectionTitle}>{genres.find(item => item.slug === genre)?.label || CATEGORIES.find(([key]) => key === category)?.[1]}</Text>
          <Pressable accessibilityRole="button" disabled={loading} onPress={category.startsWith('hot-') ? () => { resetCatalog(); load(1, true); } : nextBatch}
            style={({ pressed }) => [appStyles.textAction, pressed && appStyles.pressed]}>
            <Text style={appStyles.link}>{loading ? '加载中…' : category.startsWith('hot-') ? '刷新榜单' : more ? '换一批 ›' : '回到首批'}</Text>
          </Pressable>
        </View>
      </>}
      ListEmptyComponent={loading ? <SkeletonGrid compact /> : <Status error={error} empty="暂无短剧" retry={retryCatalog} />}
      ListFooterComponent={items.length > 0 ? <>
        {loading && <SkeletonGrid compact count={3} />}
        {!!error && <Status error={error} retry={retryCatalog} />}
        {more && !loading && !error && <Action label="加载更多" onPress={() => load(loadedPage.current + 1)} style={appStyles.centerAction} />}
        {!loading && !error && !more && <Text style={appStyles.catalogFooter}>已经到底了</Text>}
        {!loading && <Action label="刷新内容" subtle onPress={() => { resetCatalog(); load(1, true); }} style={appStyles.centerAction} />}
      </> : null}
      onEndReached={() => { if (more && !loading && !error) load(loadedPage.current + 1); }}
      onEndReachedThreshold={0.6} initialNumToRender={12} maxToRenderPerBatch={12} windowSize={7}
      showsVerticalScrollIndicator={false} />
  </Page>;
}

function Search({ navigation, route }) {
  const { webRequest, view } = useOfficialSearch();
  const searchRequest = useRequestSlot();
  const [keyword, setKeyword] = useState(route.params?.keyword || '');
  const [submitted, setSubmitted] = useState('');
  const [history, setHistory] = useState(() => searchHistory.read());
  const [historyError, setHistoryError] = useState('');
  const [editing, setEditing] = useState(false);
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(1);
  const [cursor, setCursor] = useState(null);
  const [channel, setChannel] = useState(null);
  const [preferApp, setPreferApp] = useState(true);
  const previousSearch = useRef(null);
  const [searchNotice, setSearchNotice] = useState('');
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [failedRequest, setFailedRequest] = useState(null);
  const requestId = useRef(0);
  const run = useCallback(async (word, nextPage = 1, nextCursor = null, nextChannel = null, appFirst = true) => {
    const clean = word.trim();
    const request = searchRequest.start(JSON.stringify([clean, nextPage, appFirst]));
    if (!request) return;
    const id = ++requestId.current;
    if (!clean) {
      previousSearch.current = null;
      setSubmitted(''); setItems([]); setError(''); setLoading(false);
      setPage(1); setCursor(null); setChannel(null); setSearchNotice(''); setMore(false); setFailedRequest(null);
      request.finish(); return;
    }
    if (nextPage === 1) {
      if (previousSearch.current?.keyword !== clean) previousSearch.current = null;
      if (!previousSearch.current) {
        setItems([]); setPage(1); setCursor(null); setChannel(null); setSearchNotice(''); setMore(false);
      } else {
        setSearchNotice('正在更新搜索结果…');
      }
      setPreferApp(appFirst);
    }
    setSubmitted(clean); setLoading(true); setError('');
    try {
      const result = await media.searchDrama(clean, { appFirst, signal: request.signal, webRequest, page: nextPage, cursor: nextCursor, channel: nextChannel });
      if (id !== requestId.current) return;
      const merged = new Map((nextPage === 1 ? [] : previousSearch.current?.items || []).map(item => [String(item.series_id), item]));
      result.results.forEach(item => { if (!merged.has(String(item.series_id))) merged.set(String(item.series_id), item); });
      const rows = [...merged.values()];
      previousSearch.current = { keyword: clean, items: rows, page: nextPage, result, appFirst };
      setItems(rows);
      setPage(nextPage); setCursor(result.cursor); setChannel(result.channel); setSearchNotice(result.notice || ''); setMore(result.hasMore); setFailedRequest(null);
    } catch (cause) {
      if (id !== requestId.current) return;
      const previous = previousSearch.current;
      if (nextPage === 1 && previous?.items.length) {
        setItems(previous.items); setPreferApp(previous.appFirst);
        setPage(previous.page); setCursor(previous.result.cursor); setChannel(previous.result.channel);
        setMore(previous.result.hasMore); setSearchNotice('本次搜索未完成，已保留上次结果');
      } else {
        setError(message(cause));
        setFailedRequest(cause.code === 'APP_CURSOR' ? { word: clean, page: 1 }
          : { word: clean, page: nextPage, cursor: nextCursor, channel: nextChannel });
      }
    }
    finally { request.finish(); if (id === requestId.current) setLoading(false); }
  }, [searchRequest, webRequest]);
  const submitSearch = useCallback(word => {
    const clean = word.trim().replace(/\s+/g, ' ');
    Keyboard.dismiss(); setEditing(false); setKeyword(clean);
    if (clean) {
      try { setHistory(searchHistory.add(clean)); setHistoryError(''); }
      catch (_) { setHistoryError('搜索记录保存失败，请检查设备存储'); }
    }
    run(clean);
  }, [run]);
  const removeHistory = word => {
    try { setHistory(searchHistory.remove(word)); setHistoryError(''); }
    catch (_) { setHistoryError('删除失败，请重试'); }
  };
  const clearHistory = () => Alert.alert('清空搜索历史？', '将删除本机保存的全部搜索记录。', [
    { text: '取消', style: 'cancel' },
    { text: '清空', style: 'destructive', onPress: () => {
      try { setHistory(searchHistory.clear()); setHistoryError(''); }
      catch (_) { setHistoryError('清空失败，请重试'); }
    } },
  ]);
  const showDiscovery = !submitted || (editing && keyword.trim() !== submitted);
  const matches = filterSearchHistory(history, keyword);
  useEffect(() => {
    if (route.params?.keyword) submitSearch(route.params.keyword);
    return () => { requestId.current++; searchRequest.cancel(); };
  }, [route.params?.keyword, submitSearch, searchRequest]);
  return <Page navigation={navigation} title="搜索短剧" back>
    {view}
    <View style={appStyles.searchRow}>
      <View style={appStyles.searchField}>
        <Icon name="search" size={20} color={colors.muted} />
        <TextInput maxLength={80} autoFocus={!route.params?.keyword} value={keyword} onChangeText={value => {
          if (loading && value.trim() !== submitted) run('');
          setKeyword(value); setEditing(true);
        }} onFocus={() => setEditing(true)}
          onSubmitEditing={() => submitSearch(keyword)} returnKeyType="search" placeholder="搜索短剧名称"
          placeholderTextColor={colors.muted} style={appStyles.searchInput} accessibilityLabel="搜索短剧名称或搜索历史" />
        {!!keyword && <Pressable accessibilityRole="button" accessibilityLabel="清空搜索内容"
          onPress={() => { setKeyword(''); setEditing(true); run(''); }} style={appStyles.searchClear}>
          <Text style={appStyles.searchClearText}>×</Text></Pressable>}
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="搜索" disabled={!keyword.trim() || (loading && keyword.trim() === submitted)} onPress={() => submitSearch(keyword)}
        style={({ pressed }) => [appStyles.searchSubmit, !keyword.trim() && appStyles.disabled, pressed && { opacity: 0.7 }]}><Text style={appStyles.searchSubmitText}>搜索</Text></Pressable>
    </View>
    {!!historyError && <Text accessibilityRole="alert" style={appStyles.searchError}>{historyError}</Text>}
    {showDiscovery && <>
      <View style={appStyles.searchSectionHeading}>
        <View><Text style={appStyles.searchSectionTitle}>{keyword.trim() ? '匹配的搜索历史' : '最近搜索'}</Text>
          <Text style={appStyles.searchSectionNote}>仅保存在本机</Text></View>
        {!!history.length && <Pressable accessibilityRole="button" accessibilityLabel="清空全部搜索历史" onPress={clearHistory}
          style={({ pressed }) => [appStyles.searchClearHistory, pressed && { opacity: 0.6 }]}><Text style={appStyles.searchClearHistoryText}>清空历史</Text></Pressable>}
      </View>
      {matches.length ? <View style={appStyles.searchHistoryList}>{matches.map(word => <View key={word} style={appStyles.searchHistoryRow}>
        <Pressable accessibilityRole="button" accessibilityLabel={`搜索 ${word}`} onPress={() => submitSearch(word)}
          style={({ pressed }) => [appStyles.searchHistoryAction, pressed && { opacity: 0.6 }]}>
          <Icon name="clock" size={18} color={colors.muted} /><Text numberOfLines={1} style={appStyles.searchHistoryText}>{word}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`删除搜索历史 ${word}`} onPress={() => removeHistory(word)}
          style={appStyles.searchHistoryRemove}><Text style={appStyles.searchHistoryRemoveText}>×</Text></Pressable>
      </View>)}</View> : <Text style={appStyles.searchEmpty}>{history.length && keyword.trim() ? '没有匹配的搜索历史' : '搜索过的内容会显示在这里'}</Text>}
      <View style={appStyles.searchSectionHeading}><View><Text style={appStyles.searchSectionTitle}>试试这些</Text>
        <Text style={appStyles.searchSectionNote}>从热门题材开始发现</Text></View></View>
      <View style={appStyles.searchSuggestions}>{HOT_WORDS.map(word => <Pressable key={word} accessibilityRole="button"
        accessibilityLabel={`搜索 ${word}`} onPress={() => submitSearch(word)} style={({ pressed }) => [appStyles.searchChip, pressed && { opacity: 0.6 }]}>
        <Text style={appStyles.searchChipText}>{word}</Text></Pressable>)}</View>
    </>}
    {!showDiscovery && <>
    <View style={appStyles.sectionHeading}>
      <Text numberOfLines={1} style={appStyles.sectionTitle}>{loading && !items.length ? '正在搜索…' : error && !items.length ? '搜索未完成' : `搜索结果 · ${items.length}`}</Text>
      {loading ? <Action label="取消" subtle onPress={() => {
        searchRequest.cancel(); requestId.current++; setLoading(false);
        if (!items.length) setSubmitted('');
        if (previousSearch.current) {
          setPreferApp(previousSearch.current.appFirst);
          setSearchNotice(previousSearch.current.result.notice || '');
        }
      }} /> : <Pressable accessibilityRole="button" style={appStyles.textAction} onPress={() => run(submitted, 1, null, null, !preferApp)}>
        <Text style={appStyles.link}>{preferApp ? '试试官网搜索' : '试试 App 搜索'}</Text>
      </Pressable>}
    </View>
    {searchNotice ? <Text accessibilityLiveRegion="polite" style={appStyles.hint}>{searchNotice}</Text> : null}
    {loading && !items.length ? <SkeletonGrid /> : <View style={styles.grid}>{items.map(item => <DramaCard key={item.series_id} item={item} onPress={() => openDrama(navigation, item)} />)}</View>}
    <Status error={error} empty={submitted && !loading && !items.length && !error ? (more ? '本页暂无匹配结果，可加载更多' : '没有找到相关短剧') : ''}
      retry={() => failedRequest ? run(failedRequest.word, failedRequest.page, failedRequest.cursor, failedRequest.channel, preferApp) : run(submitted)} />
    {loading && items.length > 0 && <SkeletonGrid count={2} />}
    {more && !loading && !error && <Action label="加载更多" onPress={() => run(submitted, page + 1, cursor, channel, preferApp)} style={appStyles.centerAction} />}
    </>}
  </Page>;
}

function Actors({ navigation, onTabPress }) {
  const rankings = useRequestSlot();
  const [gender, setGender] = useState('all');
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [date, setDate] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [failedPage, setFailedPage] = useState(null);
  const requestId = useRef(0);
  const load = useCallback(async (nextPage = 1) => {
    const request = rankings.start(gender + nextPage);
    if (!request) return;
    const id = ++requestId.current;
    setLoading(true); setError('');
    try {
      const result = await media.fetchActorRankings({ page: nextPage, limit: 20, gender, signal: request.signal });
      if (id !== requestId.current) return;
      setItems(previous => [...new Map([...(nextPage === 1 ? [] : previous), ...result.actors].map(item => [item.actor_id, item])).values()]);
      setMore(result.has_more); setDate(result.rank_date || ''); setPage(nextPage); setFailedPage(null);
    } catch (cause) { if (id === requestId.current) { setError(message(cause)); setFailedPage(nextPage); } }
    finally { request.finish(); if (id === requestId.current) setLoading(false); }
  }, [gender, rankings]);
  useEffect(() => { setItems([]); setPage(1); setMore(false); setDate(''); load(1); return () => { requestId.current++; rankings.cancel(); }; }, [load, rankings]);
  return <Page navigation={navigation} title="剧星榜" active="Actors" onTabPress={onTabPress} right={<SearchTrigger navigation={navigation} />}>
    <View style={styles.rowWrap}>{[['all', '全部'], ['female', '女演员'], ['male', '男演员']].map(([key, label]) =>
      <Action key={key} label={label} active={gender === key} onPress={() => {
        if (gender === key) return;
        requestId.current++;
        setItems([]); setPage(1); setMore(false); setDate(''); setLoading(true); setError('');
        setGender(key);
      }} />)}</View>
    {date ? <Text style={appStyles.hint}>榜单日期：{date}</Text> : null}
    {loading && !items.length ? <SkeletonActorRows /> : items.map(item => <Pressable key={item.actor_id} accessibilityRole="button" accessibilityLabel={`查看演员${item.name}`}
      style={({ pressed }) => [appStyles.actorRow, pressed && appStyles.pressed]}
      onPress={() => navigation.push('ActorDetail', { actorId: item.actor_id, name: item.name })}>
      <Text style={appStyles.rank}>{item.rank}</Text>
      {item.avatar ? <Image source={{ uri: item.avatar }} style={appStyles.avatar} /> : <View style={appStyles.avatar} />}
      <View style={{ flex: 1 }}><Text style={appStyles.actorName}>{item.name}</Text>
        <Text numberOfLines={1} style={appStyles.hint}>{item.intro || item.sub_titles?.join(' · ')}</Text></View>
      <Text style={appStyles.score}>{item.score || ''}</Text>
    </Pressable>)}
    <Status error={error} empty={!loading && !items.length && !error ? '暂无剧星' : ''} retry={() => load(failedPage || 1)} />
    {loading && items.length > 0 && <SkeletonActorRows count={2} />}
    {more && !loading && !error && <Action label="加载更多" onPress={() => load(page + 1)} style={appStyles.centerAction} />}
  </Page>;
}

function ActorDetail({ navigation, route }) {
  const [detail, setDetail] = useState(null);
  const [works, setWorks] = useState([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [moreError, setMoreError] = useState('');
  const profile = useRequestSlot(), credits = useRequestSlot();
  const actorId = route.params.actorId;
  const nextOffset = useRef(0);
  const load = useCallback(async () => {
    const request = profile.start(actorId);
    if (!request) return;
    setLoading(true); setError('');
    try {
      const result = await media.fetchActorDetail(actorId, { signal: request.signal });
      if (request.isCurrent()) setDetail(result.actor);
    } catch (cause) { if (request.isCurrent()) setError(message(cause)); }
    finally { if (request.isCurrent()) setLoading(false); request.finish(); }
  }, [actorId, profile]);
  const loadWorks = useCallback(async (offset = 0) => {
    const request = credits.start(`${actorId}/${offset}`);
    if (!request) return;
    setLoadingMore(true); setMoreError('');
    try {
      const result = await media.fetchActorWorks(actorId, { count: 20, offset, signal: request.signal });
      if (!request.isCurrent()) return;
      setWorks(previous => [...new Map([...(offset ? previous : []), ...result.works]
        .map(item => [item.series_id, item])).values()]);
      nextOffset.current = offset + (result.count || 20);
      setMore(result.has_more && nextOffset.current < 300);
    } catch (cause) { if (request.isCurrent()) setMoreError(message(cause)); }
    finally { if (request.isCurrent()) setLoadingMore(false); request.finish(); }
  }, [actorId, credits]);
  useEffect(() => {
    nextOffset.current = 0; setDetail(null); setWorks([]); setMore(false);
    load(); loadWorks();
    return () => { profile.cancel(); credits.cancel(); };
  }, [load, loadWorks, profile, credits]);
  const loadMore = () => loadWorks(nextOffset.current);
  return <Page navigation={navigation} title={detail?.name || route.params.name || '演员详情'} back>
    {loading && !detail ? <SkeletonActorDetail /> : <Status error={error} retry={load} />}
    {detail && <><View style={appStyles.profile}>
      {detail.avatar ? <Image source={{ uri: detail.avatar }} style={appStyles.profileAvatar} /> : null}
      <View style={{ flex: 1 }}><Text style={styles.title}>{detail.name}</Text><Text style={styles.paragraph}>{detail.intro}</Text></View>
    </View>
    {detail.related_celebrities?.length > 0 && <><Text style={styles.title}>合作演员</Text>
      <ScrollView horizontal style={{ marginBottom: 20 }}>{detail.related_celebrities.map(actor =>
        <Action key={actor.actor_id} label={actor.name} onPress={() => navigation.push('ActorDetail', { actorId: actor.actor_id, name: actor.name })} />)}</ScrollView></>}
    </>}
    <Text style={styles.title}>参演作品{works.length ? ` · ${works.length}` : ''}</Text>
    <View style={styles.grid}>{works.map(work => <DramaCard key={work.series_id} item={work} onPress={() => openDrama(navigation, work)} />)}</View>
    {!works.length && !loadingMore && !moreError && <Status empty="暂无参演作品" />}
    {loadingMore && <SkeletonGrid count={2} />}
    {!!moreError && <View style={appStyles.inlineError}><Text style={styles.error}>{moreError}</Text>
      <Action label="重试加载作品" onPress={loadMore} /></View>}
    {more && !loadingMore && !moreError && <Action label="加载更多" onPress={loadMore} style={appStyles.centerAction} />}
  </Page>;
}

function Detail({ navigation, route }) {
  const series = route.params.series;
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [favorite, setFavorite] = useState(store.isFavorite(series.series_id));
  const [progress, setProgress] = useState(() => store.getProgress(series.series_id));
  const [group, setGroup] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const details = useRequestSlot();
  const load = useCallback(async (force = false) => {
    const request = details.start(series.series_id);
    if (!request) return;
    setLoading(true); setError('');
    try {
      const result = await media.fetchEpisodeList(series.series_id, { contentType: series.content_type, signal: request.signal, force });
      if (request.isCurrent()) setDetail(result);
    } catch (cause) { if (request.isCurrent()) setError(message(cause)); }
    finally { if (request.isCurrent()) setLoading(false); request.finish(); }
  }, [series.series_id, series.content_type, details]);
  useEffect(() => { load(); return details.cancel; }, [load, details]);
  useFocusEffect(useCallback(() => {
    setFavorite(store.isFavorite(series.series_id));
    setProgress(store.getProgress(series.series_id));
  }, [series.series_id]));
  const episodes = detail?.episodes || [];
  const groups = Math.ceil(episodes.length / 30);
  const resumeIndex = resumeEpisodeIndex(episodes, progress);
  const intro = detail?.intro || detail?.description || series.description;
  useEffect(() => { setGroup(Math.floor(resumeIndex / 30)); }, [resumeIndex]);
  const play = index => {
    const route = theaterRoute({ ...series, ...detail }, episodes, index);
    navigation.push(route.name, route.params);
  };
  return <Page navigation={navigation} title={detail?.series_title || series.series_title} back>
    <View style={appStyles.hero}>
      {(detail?.cover || series.cover) ? <Image source={{ uri: detail?.cover || series.cover }} style={appStyles.heroPoster} /> : null}
      <View style={{ flex: 1 }}><Text style={styles.title}>{detail?.series_title || series.series_title}</Text>
        <Text style={appStyles.hint}>{detail?.episode_label || (episodes.length || series.episode_count ? `共 ${episodes.length || series.episode_count} 集` : '正在读取分集')}</Text>
        {!!progress && <Text style={appStyles.continueHint}>上次看到第 {progress.episode_index} 集 · {formatTime(progress.position_sec)}</Text>}
        <Action label={favorite ? '★ 已收藏' : '☆ 收藏'} active={favorite} onPress={() => {
          const next = store.toggleFavorite({ ...series, ...detail }); setFavorite(next);
          jssdk.showToast?.({ type: 'success', title: next ? '已收藏' : '已取消收藏' });
        }} />
      </View>
    </View>
    {episodes.length > 0 && <Action label={progress ? `继续播放第 ${resumeIndex + 1} 集` : '从第 1 集开始播放'}
      active onPress={() => play(resumeIndex)} style={appStyles.primary} />}
    <View style={styles.rowWrap}>
      <Action label="查找上一季" subtle onPress={() => navigation.push('SeasonFinder', { series: { ...series, ...detail }, direction: 'prev' })} />
      <Action label="查找下一季" subtle onPress={() => navigation.push('SeasonFinder', { series: { ...series, ...detail }, direction: 'next' })} />
    </View>
    {detail?.tags?.length > 0 && <View style={styles.rowWrap}>{detail.tags.map(tag => <Text key={tag} style={appStyles.tag}>{tag}</Text>)}</View>}
    {!!intro && <View style={{ marginBottom: 14 }}><Text style={styles.title}>剧情简介</Text>
      <Text numberOfLines={expanded ? undefined : 3} style={styles.paragraph}>{intro}</Text>
      {intro.length > 48 && <Pressable accessibilityRole="button" accessibilityState={{ expanded }} style={appStyles.textAction} onPress={() => setExpanded(!expanded)}>
        <Text style={appStyles.link}>{expanded ? '收起简介' : '展开简介'}</Text></Pressable>}
    </View>}
    {detail?.social_info && <Text style={appStyles.hint}>评分 {detail.social_info.rating || '—'} {detail.social_info.rating_count ? `(${detail.social_info.rating_count})` : ''} · {detail.social_info.hot_text || ''} {detail.social_info.favorite_count ? `· ${detail.social_info.favorite_count} 收藏` : ''}</Text>}
    {detail?.celebrities?.length > 0 && <><Text style={styles.title}>演职员</Text><ScrollView horizontal>
      {detail.celebrities.map(actor => <Action key={actor.actor_id || actor.name} label={`${actor.name}${actor.role ? ` · ${actor.role}` : ''}`}
        onPress={() => actor.actor_id && navigation.push('ActorDetail', { actorId: actor.actor_id, name: actor.name })} />)}</ScrollView></>}
    {loading && !detail ? <SkeletonDramaDetail /> : <Status error={error} retry={() => load(true)} />}
    {episodes.length > 0 && <>
      <View style={appStyles.sectionHeading}><Text style={appStyles.sectionTitle}>选集 · {episodes.length}</Text>
        {progress && <Pressable accessibilityRole="button" style={appStyles.textAction} onPress={() => setGroup(Math.floor(resumeIndex / 30))}>
          <Text style={appStyles.link}>定位第 {resumeIndex + 1} 集</Text></Pressable>}</View>
      <ScrollView horizontal style={{ marginBottom: 12 }}>
        {Array.from({ length: groups }, (_, i) => <Action key={i} label={`${i * 30 + 1}-${Math.min((i + 1) * 30, episodes.length)}`}
          active={group === i} onPress={() => setGroup(i)} />)}
      </ScrollView>
      <View style={styles.rowWrap}>{episodes.slice(group * 30, group * 30 + 30).map((ep, index) => {
        const episodeIndex = group * 30 + index;
        const watched = progress?.watched_indexes?.includes(episodeIndex + 1);
        return <Pressable key={ep.vid} accessibilityRole="button" accessibilityLabel={`播放第${episodeIndex + 1}集${watched ? '，已看' : ''}`}
          accessibilityState={{ selected: Boolean(progress && episodeIndex === resumeIndex) }}
          style={({ pressed }) => [appStyles.detailEpisode, progress && episodeIndex === resumeIndex && appStyles.detailCurrent, pressed && appStyles.pressed]}
          onPress={() => play(episodeIndex)}>
          <Text style={[appStyles.episodeText, watched && { color: colors.accentText }]}>{episodeIndex + 1}{watched ? ' ✓' : ''}</Text>
        </Pressable>;
      })}</View>
    </>}
  </Page>;
}

const TheaterSlide = React.memo(function TheaterSlide({ height, slideIndex, active, showVideo,
  showPoster, fileUri, codec, posterUri, shadeOpacity, fit, paused, scrolling, rate, volume,
  focusMode, videoRef, handlers }) {
  // A pause, resize or buffer rerender must not resend an unchanged native video source.
  const videoSource = useMemo(() => fileUri ? { uri: fileUri } : undefined, [fileUri]);
  return <View style={{ height, width: '100%', backgroundColor: '#000' }}>
    {showVideo && <Video ref={videoRef} source={videoSource} codec={codec} style={StyleSheet.absoluteFill}
      resizeMode={fit} paused={paused || scrolling} rate={rate} volume={volume}
      progressUpdateInterval={500}
      onLoadStart={() => handlers.current.onLoadStart(slideIndex, fileUri)}
      onLoad={value => handlers.current.onLoad(slideIndex, fileUri, value)}
      onProgress={value => handlers.current.onProgress(slideIndex, fileUri, value)}
      onEnd={() => handlers.current.onEnd(slideIndex, fileUri)}
      onReadyForDisplay={() => handlers.current.onReady(slideIndex, fileUri)}
      onFullscreenPlayerDidDismiss={() => handlers.current.onFullscreenDismiss()}
      onBuffer={value => handlers.current.onBuffer(slideIndex, fileUri, value)}
      onError={() => handlers.current.onError(slideIndex, fileUri)} />}
    {showPoster && posterUri ? <Image source={{ uri: posterUri }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: shadeOpacity }]}><Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
      <Defs><LinearGradient id="playShade" x1="0%" y1="0%" x2="0%" y2="100%">
        <Stop offset="0%" stopColor="#000" stopOpacity="0.58" />
        <Stop offset="28%" stopColor="#000" stopOpacity="0" />
        <Stop offset="58%" stopColor="#000" stopOpacity="0" />
        <Stop offset="100%" stopColor="#000" stopOpacity="0.88" />
      </LinearGradient></Defs>
      <Rect width="100%" height="100%" fill="url(#playShade)" />
    </Svg></Animated.View>
    {active && <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button"
      accessibilityLabel={focusMode ? '显示播放控件' : paused ? '播放画面，上下滑动切换剧集' : '暂停画面，上下滑动切换剧集'}
      onPress={() => handlers.current.onPress(slideIndex)} />}
  </View>;
});

function Theater({ navigation, route }) {
  const { GestureHandlerRootView } = require('react-native-gesture-handler');
  const { series, episodes, startIndex } = route.params;
  const [index, setIndex] = useState(startIndex || 0);
  const [theaterHeight, setTheaterHeight] = useState(0);
  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [stage, setStage] = useState('准备片源');
  const [percent, setPercent] = useState(0);
  const [paused, setPaused] = useState(false);
  const [quality, setQuality] = useState('auto');
  const [timedOut, setTimedOut] = useState(false);
  const qualityRef = useRef(quality);
  const qualityResume = useRef(null);
  const [sleepTimer, setSleepTimer] = useState({ mode: 'off' });
  const sleepTimerRef = useRef(sleepTimer);
  const [sleepClock, setSleepClock] = useState(Date.now());
  const [customSleep, setCustomSleep] = useState(false);
  const [sleepHours, setSleepHours] = useState('0');
  const [sleepMinutes, setSleepMinutes] = useState('1');
  const [sleepError, setSleepError] = useState('');
  const updateSleepTimer = useCallback(timer => { sleepTimerRef.current = timer; setSleepTimer(timer); }, []);
  const checkSleepTimer = useCallback(() => {
    const timer = sleepTimerRef.current;
    if (!sleepTimerExpired(timer)) return false;
    if (timer.mode !== 'expired') {
      updateSleepTimer({ mode: 'expired' });
      setPaused(true);
    }
    return true;
  }, [updateSleepTimer]);
  const selectSleepTimer = (mode, minutes) => {
    setSleepError(''); setCustomSleep(false);
    updateSleepTimer(mode === 'deadline' ? { mode, deadline: Date.now() + minutes * 60000 } : { mode });
    setSleepClock(Date.now());
  };
  const resumeAfterSleep = () => {
    if (checkSleepTimer()) updateSleepTimer({ mode: 'off' });
    revealControls(); setPaused(false);
  };
  const [buffering, setBuffering] = useState(false);
  const [preloadReady, setPreloadReady] = useState(false);
  const preloadGate = useRef(null);
  if (!preloadGate.current) preloadGate.current = createPlaybackPreloadGate(setPreloadReady);
  const [episodeScrolling, setEpisodeScrolling] = useState(false);
  const [appActive, setAppActive] = useState(true);
  const [appStateEpoch, setAppStateEpoch] = useState(0);
  const [duration, setDuration] = useState(0);
  const [position, setPosition] = useState(0);
  const [rate, setRate] = useState(1);
  const [volume, setVolume] = useState(1);
  const [fit, setFit] = useState(DEFAULT_VIDEO_RESIZE_MODE);
  const [fullscreen, setFullscreen] = useState(false);
  const [group, setGroup] = useState(Math.floor((startIndex || 0) / 30));
  const [attempt, setAttempt] = useState(0);
  const [wholeFileFallback, setWholeFileFallback] = useState(null);
  const [showEpisodes, setShowEpisodes] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  useEffect(() => {
    if (sleepTimer.mode !== 'deadline') return undefined;
    const tick = () => { if (showSettings) setSleepClock(Date.now()); checkSleepTimer(); };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [sleepTimer, checkSleepTimer, showSettings]);
  const [showComments, setShowComments] = useState(false);
  const [comments, setComments] = useState(null);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsError, setCommentsError] = useState('');
  const [commentsRetry, setCommentsRetry] = useState(0);
  const [danmakuEnabled, setDanmakuEnabled] = useState(() => {
    try { return danmakuPreferences.enabled(); } catch (_) { return false; }
  });
  const [danmakuResult, setDanmakuResult] = useState(null);
  const [danmakuLoading, setDanmakuLoading] = useState(false);
  const [danmakuRetry, setDanmakuRetry] = useState(0);
  const [danmakuSaveError, setDanmakuSaveError] = useState('');
  const [swipeHint, setSwipeHint] = useState(true);
  const [edgeNotice, setEdgeNotice] = useState('');
  const [seekPreview, setSeekPreview] = useState(null);
  const [favorite, setFavorite] = useState(() => store.isFavorite(series.series_id));
  const [episodeLiked, setEpisodeLiked] = useState(() => store.isEpisodeLiked(series.series_id, episodes[startIndex || 0]?.vid));
  const [focusMode, setFocusMode] = useState(false);
  const [interactionTick, setInteractionTick] = useState(0);
  const focusAnimation = useRef(new Animated.Value(0)).current;
  const revealControls = useCallback(() => {
    setFocusMode(false);
    setInteractionTick(value => value + 1);
  }, []);
  useFocusEffect(useCallback(() => { StatusBar.setBarStyle('light-content', true); }, []));
  const theaterFocused = useIsFocused();
  const { width, height: windowHeight } = useWindowDimensions();
  const capsule = normalizeCapsule(jssdk.getMenuButtonBoundingClientRect?.());
  const topInset = capsule ? Math.max(12, width - capsule.left + 8) : 12;
  const video = useRef(null);
  const slideHandlers = useRef({});
  const cacheRetrying = useRef(false);
  const pager = useRef(null);
  const visibleIndex = useRef(startIndex || 0);
  const episodeDirection = useRef(1);
  const episodeScrollSettler = useRef(null);
  if (!episodeScrollSettler.current) episodeScrollSettler.current = createPageSettleScheduler();
  const episodePreloader = useRef(null);
  if (!episodePreloader.current) episodePreloader.current = createNearbyPreloader({
    keyOf: item => episodeKey(item.vid, qualityRef.current),
    warm: (item, { signal, priority, index: row }) => media.prefetchStreamingEpisode(item.vid,
      { signal, quality: qualityRef.current, full: priority === 0, contentType: item.content_type, seriesId: series.series_id, episodeIndex: item.vid_index, expectedDuration: item.duration,
        label: `${series.series_title} · 第 ${row + 1} 集` }),
    release: value => media.dropPrefetchedStreamingEpisode(value),
  });
  const lastPosition = useRef(0);
  const displayedSecond = useRef(-1);
  const lastDuration = useRef(0);
  const nearEndRefresh = useRef(null);
  const playbackMetric = useRef({ startedAt: 0, preparedAt: 0, mode: '', logged: false });
  const lastSaved = useRef(0);
  const scrubbing = useRef(false);
  const pendingSeek = useRef(null);
  const endedEpisode = useRef(false);
  const episode = episodes[index];
  useEffect(() => {
    setDanmakuResult(null);
    if (!danmakuEnabled || !theaterFocused || !appActive || !episode?.vid) { setDanmakuLoading(false); return undefined; }
    const controller = new AbortController();
    setDanmakuLoading(true);
    media.fetchDanmaku({ seriesId: String(series.series_id), vid: String(episode.vid), signal: controller.signal, fresh: danmakuRetry > 0 })
      .then(result => { if (!controller.signal.aborted) setDanmakuResult(result); })
      .catch(() => { if (!controller.signal.aborted) setDanmakuResult({ success: false, items: [], notice: '弹幕加载失败，请重试' }); })
      .finally(() => { if (!controller.signal.aborted) setDanmakuLoading(false); });
    return () => controller.abort();
  }, [danmakuEnabled, theaterFocused, appActive, series.series_id, episode?.vid, danmakuRetry]);
  const toggleDanmaku = () => {
    const next = !danmakuEnabled;
    setDanmakuEnabled(next);
    try { danmakuPreferences.setEnabled(next); setDanmakuSaveError(''); }
    catch (_) { setDanmakuSaveError('弹幕设置已生效，但本机保存失败'); }
  };
  useEffect(() => {
    setEpisodeLiked(store.isEpisodeLiked(series.series_id, episode?.vid));
  }, [series.series_id, episode?.vid]);
  useEffect(() => {
    if (!showComments || !episode?.vid) return undefined;
    const controller = new AbortController();
    setComments(null); setCommentsError(''); setCommentsLoading(true);
    media.fetchPublicDetails(series.series_id, episode.vid, { signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return;
        if (result.success) setComments(result);
        else if (result.source_limited) setComments({ notice: result.error });
        else setCommentsError(result.error || '当前集评论暂不可用');
      })
      .catch(error => { if (!controller.signal.aborted) setCommentsError(message(error)); })
      .finally(() => { if (!controller.signal.aborted) setCommentsLoading(false); });
    return () => controller.abort();
  }, [showComments, series.series_id, episode?.vid, commentsRetry]);
  const progressRatio = duration > 0 ? Math.min(1, Math.max(0, position / duration)) : 0;
  const controlsOpacity = useMemo(() => focusAnimation.interpolate({ inputRange: [0, 1], outputRange: [1, 0.06] }), [focusAnimation]);
  const shadeOpacity = useMemo(() => focusAnimation.interpolate({ inputRange: [0, 1], outputRange: [1, 0.25] }), [focusAnimation]);
  useEffect(() => {
    Animated.timing(focusAnimation, {
      toValue: focusMode ? 1 : 0,
      duration: focusMode ? 450 : 220,
      useNativeDriver: true,
    }).start();
  }, [focusAnimation, focusMode]);
  useEffect(() => {
    if (!theaterFocused || !file || loading || paused || episodeScrolling || buffering || error || fullscreen ||
      showEpisodes || showSettings || showComments || scrubbing.current || seekPreview !== null) {
      setFocusMode(false);
      return undefined;
    }
    const timer = setTimeout(() => setFocusMode(true), THEATER_FOCUS_IDLE_MS);
    return () => clearTimeout(timer);
  }, [theaterFocused, file, loading, paused, episodeScrolling, buffering, error, fullscreen,
    showEpisodes, showSettings, showComments, seekPreview, index, interactionTick]);
  useEffect(() => {
    episodePreloader.current.setFocus(episodes, index, {
      enabled: theaterFocused && appActive,
      ready: preloadReady,
      direction: episodeDirection.current,
    });
  }, [episodes, index, preloadReady, theaterFocused, appActive, appStateEpoch]);
  useEffect(() => () => {
    episodeScrollSettler.current?.dispose();
    episodePreloader.current?.dispose();
    preloadGate.current?.dispose();
  }, []);
  const settleEpisodeScroll = useCallback(offset => {
    episodeScrollSettler.current.cancel();
    const next = Math.max(0, Math.min(episodes.length - 1,
      Math.round(offset / theaterHeight)));
    if (next !== visibleIndex.current) {
      episodeDirection.current = next > visibleIndex.current ? 1 : -1;
      visibleIndex.current = next;
      preloadGate.current.reset(); setIndex(next);
      setGroup(Math.floor(next / 30)); setSwipeHint(false);
    }
    setEpisodeScrolling(false);
    episodePreloader.current.setScrolling(false);
  }, [episodes.length, theaterHeight]);
  const save = useCallback((seconds, length, epIndex) => {
    store.updateProgress({ series_id: series.series_id, series_title: series.series_title,
      cover: series.cover, content_type: series.content_type, episode_index: epIndex + 1, vid: episodes[epIndex].vid,
      position_sec: seconds, duration_sec: length });
  }, [episodes, series]);
  useEffect(() => {
    let active = true;
    let prepared;
    const controller = new AbortController();
    playbackMetric.current = { startedAt: Date.now(), preparedAt: 0, loadStartAt: 0, loadedAt: 0, mode: '', logged: false };
    cacheRetrying.current = false;
    lastPosition.current = 0; lastDuration.current = 0; displayedSecond.current = -1;
    nearEndRefresh.current = null;
    scrubbing.current = false; pendingSeek.current = null; endedEpisode.current = false;
    preloadGate.current.reset();
    setFile(null); setError(''); setTimedOut(false); setLoading(true); setPercent(0); setStage('准备片源');
    setPaused(checkSleepTimer() || Boolean(qualityResume.current?.vid === episode.vid && qualityResume.current.paused)); setPosition(0); setDuration(0); setSeekPreview(null); setBuffering(false);
    const options = {
      signal: controller.signal, quality, contentType: episode.content_type, seriesId: series.series_id, episodeIndex: episode.vid_index, expectedDuration: episode.duration,
      label: `${series.series_title} · 第 ${index + 1} 集`,
      onProgress: value => {
        if (!active) return;
        setStage(value.stage === 'source-retry' ? `重试获取片源 ${value.attempt}/${value.total}`
          : value.stage === 'source' ? '准备片源'
          : value.stage === 'metadata' ? '读取视频索引'
            : value.stage === 'download' ? '下载整集'
              : value.stage === 'cache' ? '打开本地缓存' : '解密视频');
        setPercent(value.total ? Math.min(100, Math.round(value.done * 100 / value.total)) : 0);
      },
    };
    const prepare = async () => {
      if (wholeFileFallback?.vid === episode.vid && wholeFileFallback?.attempt === attempt) {
        return media.prepareEpisode(episode.vid,
          { ...options, playbackSource: wholeFileFallback.playbackSource });
      }
      return prepareWithFileFallback(media, episode.vid, options, () => {
        if (active) { setStage('切换整集播放'); setPercent(0); }
      });
    };
    prepare().then(result => {
      prepared = result;
      if (active) {
        playbackMetric.current.preparedAt = Date.now();
        playbackMetric.current.mode = result.mode || 'file';
        setFile({ ...result, vid: episode.vid }); setPercent(0); setStage('正在加载视频');
      }
      else result.dispose().catch(() => {});
    }).catch(cause => {
      if (!active) return;
      setTimedOut(['ETIMEDOUT', 'ECONNABORTED'].includes(cause?.code) || cause?.kind === 'timeout');
      setError(message(cause)); setLoading(false);
    });
    return () => {
      active = false; controller.abort();
      if (lastPosition.current > 0) save(lastPosition.current, lastDuration.current, index);
      if (prepared) prepared.dispose().catch(() => {});
    };
  }, [episode.vid, index, attempt, save, wholeFileFallback, quality]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', next => {
      if (next !== 'active') episodePreloader.current.setFocus([], -1, { enabled: false, ready: false });
      if (next === 'active') checkSleepTimer();
      setAppActive(next === 'active');
      setAppStateEpoch(value => value + 1);
      if (next !== 'active') setPaused(true);
    });
    return () => subscription.remove();
  }, [checkSleepTimer]);
  useEffect(() => {
    if (!file || !swipeHint) return undefined;
    const timer = setTimeout(() => setSwipeHint(false), 5000);
    return () => clearTimeout(timer);
  }, [file, swipeHint]);
  useEffect(() => {
    if (!edgeNotice) return undefined;
    const timer = setTimeout(() => setEdgeNotice(''), 1600);
    return () => clearTimeout(timer);
  }, [edgeNotice]);
  const changeQuality = value => {
    if (value === quality) return;
    if (file || qualityResume.current?.vid !== episode.vid) {
      qualityResume.current = { vid: episode.vid, paused, position: lastPosition.current };
    }
    episodePreloader.current.setFocus([], -1, { enabled: false, ready: false });
    episodePreloader.current.resetRejection();
    preloadGate.current.reset();
    qualityRef.current = value;
    setWholeFileFallback(null);
    setQuality(value);
    revealControls();
  };
  const change = next => {
    if (next < 0 || next >= episodes.length) {
      setEdgeNotice(next < 0 ? '已经是第一集' : '已经是最后一集');
      return;
    }
    revealControls();
    setEpisodeScrolling(false);
    episodePreloader.current.setScrolling(false);
    visibleIndex.current = next;
    episodeDirection.current = next > index ? 1 : -1;
    preloadGate.current.reset();
    setGroup(Math.floor(next / 30)); setIndex(next); setSwipeHint(false);
    pager.current?.scrollToIndex({ index: next, animated: false });
  };
  const seek = (seconds, videoDuration = duration) => {
    scrubbing.current = false;
    revealControls();
    setSeekPreview(null);
    if (!file || !videoDuration) return;
    const target = Math.max(0, Math.min(videoDuration, Number(seconds) || 0));
    pendingSeek.current = { target, until: Date.now() + 2500 };
    video.current?.seek(target);
    setPosition(target); lastPosition.current = target; displayedSecond.current = Math.floor(target);
    save(target, videoDuration, index);
  };
  const onProgress = value => {
    const seconds = Number(value.currentTime) || 0;
    if (scrubbing.current) return;
    if (pendingSeek.current) {
      if (Math.abs(seconds - pendingSeek.current.target) > 2 && Date.now() < pendingSeek.current.until) return;
      pendingSeek.current = null;
    }
    lastPosition.current = seconds;
    // Recheck only the next episode near autoplay. The source must remain
    // valid through the remaining playback time, including after a long pause.
    const now = Date.now();
    const lastCheck = nearEndRefresh.current;
    if (episodes[index + 1] && lastDuration.current > 0 &&
        seconds >= lastDuration.current - 30 &&
        (lastCheck?.vid !== episode.vid || now - lastCheck.checkedAt >= 5000)) {
      nearEndRefresh.current = { vid: episode.vid, checkedAt: now };
      const requiredValidityMs = Math.max(0, Math.ceil((lastDuration.current - seconds) * 1000)) + 5000;
      const nextVid = episodeKey(episodes[index + 1].vid, quality);
      // Autoplay always moves forward, even after the user jumped backward.
      // Upgrade its short prefix to the one full-warm slot before the end.
      episodePreloader.current.prioritizeKey(nextVid);
      episodePreloader.current.refreshKey(nextVid, requiredValidityMs);
    }
    // The visible clock is second-granular; keep frequent native progress events out of the page tree.
    const second = Math.floor(seconds);
    if (second !== displayedSecond.current) {
      displayedSecond.current = second;
      setPosition(seconds);
    }
    if (now - lastSaved.current > 5000) {
      save(seconds, lastDuration.current, index); lastSaved.current = now;
    }
  };
  const onLoad = value => {
    const seconds = Number(value.duration) || 0;
    setDuration(seconds); lastDuration.current = seconds;
    setStage('正在加载视频');
    const saved = store.getProgress(series.series_id);
    const pending = qualityResume.current;
    qualityResume.current = null;
    if (pending?.vid === episode.vid && pending.position > 0 && pending.position < seconds) seek(pending.position, seconds);
    else if (saved?.vid === episode.vid && saved.position_sec > 3 && saved.position_sec < seconds - 3) seek(saved.position_sec, seconds);
  };
  const onEnd = () => {
    if (endedEpisode.current) return;
    endedEpisode.current = true;
    lastPosition.current = duration;
    save(duration, duration, index);
    if (checkSleepTimer() || sleepTimerRef.current.mode === 'episode') {
      updateSleepTimer({ mode: 'expired' }); setPaused(true); revealControls();
    } else if (index + 1 < episodes.length) change(index + 1);
    else setPaused(true);
  };
  const isCurrentSlide = (slideIndex, uri) => slideIndex === visibleIndex.current &&
    file?.vid === episodes[slideIndex]?.vid && file?.uri === uri;
  // Stable slide props keep native video and poster nodes out of progress-only page updates.
  slideHandlers.current = {
    onLoadStart: (slideIndex, uri) => { if (isCurrentSlide(slideIndex, uri)) playbackMetric.current.loadStartAt = Date.now(); },
    onLoad: (slideIndex, uri, value) => { if (isCurrentSlide(slideIndex, uri)) { playbackMetric.current.loadedAt = Date.now(); onLoad(value); } },
    onProgress: (slideIndex, uri, value) => { if (isCurrentSlide(slideIndex, uri)) onProgress(value); },
    onEnd: (slideIndex, uri) => { if (isCurrentSlide(slideIndex, uri)) onEnd(); },
    onReady: (slideIndex, uri) => {
      if (!isCurrentSlide(slideIndex, uri)) return;
      const metric = playbackMetric.current;
      if (!metric.logged && metric.startedAt > 0 && metric.preparedAt >= metric.startedAt) {
        metric.logged = true;
        const now = Date.now();
        const startDelay = metric.loadStartAt ? metric.loadStartAt - metric.preparedAt : -1;
        const loadDelay = metric.loadedAt ? metric.loadedAt - (metric.loadStartAt || metric.preparedAt) : -1;
        const frameDelay = metric.loadedAt ? now - metric.loadedAt : -1;
        console.info(`[hongguo-perf] theater episode=${index + 1} mode=${metric.mode} prepare=${metric.preparedAt - metric.startedAt}ms start=${startDelay}ms load=${loadDelay}ms frame=${frameDelay}ms total=${now - metric.startedAt}ms`);
      }
      setLoading(false); setBuffering(false); preloadGate.current.frameReady();
    },
    onFullscreenDismiss: () => setFullscreen(false),
    onBuffer: (slideIndex, uri, value) => {
      if (!isCurrentSlide(slideIndex, uri)) return;
      const waiting = Boolean(value.isBuffering);
      setBuffering(waiting);
      preloadGate.current.buffer(waiting);
    },
    onError: (slideIndex, uri) => {
      if (!isCurrentSlide(slideIndex, uri)) return;
      preloadGate.current.reset();
      if (file.mode === 'cache') {
        if (cacheRetrying.current) return;
        cacheRetrying.current = true;
        setFile(null); setLoading(true); setStage('重试片源');
        media.invalidateCachedVideo(episodeKey(file.vid, quality)).then(() => setAttempt(value => value + 1))
          .catch(() => { setError('缓存视频播放失败，请在缓存管理中清理后重试'); setLoading(false); });
      } else if (file.mode === 'stream') {
        file.discardSource?.();
        setPaused(true);
        setWholeFileFallback({ vid: episode.vid, attempt, playbackSource: file.playbackSource });
      } else {
        setError('本地视频播放失败，请重试或切换片源'); setPaused(true); setLoading(false);
      }
    },
    onPress: slideIndex => {
      if (slideIndex !== visibleIndex.current || !file || error || episodeScrolling) return;
      revealControls();
      if (!focusMode) {
        if (paused) resumeAfterSleep();
        else setPaused(true);
      }
    },
  };
  const toggleFavorite = () => {
    revealControls();
    const next = store.toggleFavorite(series);
    setFavorite(next);
    jssdk.showToast?.({ type: 'success', title: next ? '已加入收藏' : '已取消收藏' });
  };
  const toggleEpisodeLike = () => {
    revealControls();
    if (!episode?.vid) return;
    const next = store.toggleEpisodeLike(series.series_id, episode.vid);
    setEpisodeLiked(next);
    jssdk.showToast?.({ type: 'success', title: next ? '本集小红心已保存在本机' : '已取消本集小红心' });
  };
  const speeds = [1, 1.25, 1.5, 2];
  const openEpisodes = () => {
    revealControls(); setGroup(Math.floor(index / 30)); setShowEpisodes(true);
  };
  const openSettings = () => {
    setSleepClock(Date.now()); checkSleepTimer();
    revealControls(); setShowSettings(true);
  };
  const openComments = () => {
    revealControls(); setShowComments(true);
  };
  const fileUri = file?.uri || '';
  const fileVid = file?.vid;
  const renderEpisodeSlide = useCallback(({ item, index: slideIndex }) => {
    const active = slideIndex === index;
    const showVideo = active && fileVid === item.vid && !error;
    return <TheaterSlide height={theaterHeight} slideIndex={slideIndex} active={active}
      showVideo={showVideo} showPoster={!showVideo || loading}
      fileUri={showVideo ? fileUri : null} codec={showVideo ? file?.codec : null} posterUri={series.cover}
      shadeOpacity={shadeOpacity} fit={showVideo ? fit : DEFAULT_VIDEO_RESIZE_MODE}
      paused={showVideo ? paused || sleepTimer.mode === 'expired' : false} scrolling={showVideo ? episodeScrolling : false}
      rate={showVideo ? rate : 1} volume={showVideo ? volume : 1}
      focusMode={active && focusMode} videoRef={video} handlers={slideHandlers} />;
  }, [index, fileVid, fileUri, file?.codec, error, theaterHeight, loading, series.cover, shadeOpacity,
    fit, paused, sleepTimer.mode, episodeScrolling, rate, volume, focusMode]);
  const getEpisodeItemLayout = useCallback((_, row) => ({
    length: theaterHeight, offset: theaterHeight * row, index: row,
  }), [theaterHeight]);
  const onEpisodeScrollBeginDrag = useCallback(() => {
    episodeScrollSettler.current.cancel(); revealControls(); setEpisodeScrolling(true);
    episodePreloader.current.setScrolling(true);
  }, [revealControls]);
  const onEpisodeMomentumScrollBegin = useCallback(() => {
    episodeScrollSettler.current.cancel();
    setEpisodeScrolling(true);
    episodePreloader.current.setScrolling(true);
  }, []);
  const onEpisodeMomentumScrollEnd = useCallback(event => {
    episodeScrollSettler.current.finish(event.nativeEvent.contentOffset.y, settleEpisodeScroll);
  }, [settleEpisodeScroll]);
  const onEpisodeScrollEndDrag = useCallback(event => {
    const offset = event.nativeEvent.contentOffset.y;
    if (offset < -15) setEdgeNotice('已经是第一集');
    if (offset > (episodes.length - 1) * theaterHeight + 15) setEdgeNotice('已经是最后一集');
    episodeScrollSettler.current.schedule(offset, settleEpisodeScroll);
  }, [episodes.length, theaterHeight, settleEpisodeScroll]);
  return <GestureHandlerRootView style={{ flex: 1 }}><View style={appStyles.theaterPage} onLayout={event => {
    const height = event.nativeEvent.layout.height;
    if (height > 0 && height !== theaterHeight) setTheaterHeight(height);
  }}>
    {theaterHeight > 0 && <FlatList ref={pager} style={StyleSheet.absoluteFill} data={episodes}
      keyExtractor={episodeKeyExtractor} initialScrollIndex={startIndex || 0}
      renderItem={renderEpisodeSlide}
      pagingEnabled snapToInterval={theaterHeight} snapToAlignment="start" decelerationRate="fast" disableIntervalMomentum
      showsVerticalScrollIndicator={false}
      onScrollBeginDrag={onEpisodeScrollBeginDrag}
      onMomentumScrollBegin={onEpisodeMomentumScrollBegin}
      onMomentumScrollEnd={onEpisodeMomentumScrollEnd}
      getItemLayout={getEpisodeItemLayout}
      initialNumToRender={2} maxToRenderPerBatch={2} windowSize={3} removeClippedSubviews
      onScrollEndDrag={onEpisodeScrollEndDrag} />}
    {danmakuEnabled && !fullscreen && <DanmakuOverlay key={episode?.vid} items={danmakuResult?.episode_id === String(episode?.vid) ? danmakuResult.items : []}
      position={position} width={width} rate={rate} playing={theaterFocused && appActive && !!file && !paused && !buffering && !loading && !episodeScrolling && !error} />}
    <SafeAreaView style={appStyles.theaterSafe} pointerEvents="box-none">
      <Animated.View pointerEvents={focusMode ? 'none' : 'auto'} style={[appStyles.theaterHeader, { paddingRight: topInset, opacity: controlsOpacity }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="退出播放" onPress={() => navigation.goBack()} style={appStyles.theaterBack}><Icon name="back" color="#fff" /></Pressable>
        <Text numberOfLines={1} style={appStyles.theaterEpisode}>第 {index + 1} 集 <Text style={appStyles.theaterEpisodeTotal}>/ {episodes.length}</Text></Text>
      </Animated.View>
      <View style={appStyles.theaterContent} pointerEvents="box-none">
        {paused && file && !showEpisodes && !showSettings && <Pressable accessibilityRole="button" accessibilityLabel="继续播放" onPress={resumeAfterSleep} style={appStyles.centerPlay}><Icon name="play" size={30} color="#fff" /></Pressable>}
        {sleepTimer.mode === 'expired' && !showSettings && <View pointerEvents="none" style={appStyles.sleepNotice}><Text style={appStyles.sleepNoticeText}>定时时间到了，播放已暂停</Text><Text style={appStyles.sleepNoticeText}>点击播放可继续观看</Text></View>}
        {buffering && !loading && <View pointerEvents="none" style={appStyles.bufferBadge}><Text style={appStyles.bufferText}>缓冲中…</Text></View>}
        {!!edgeNotice && <View pointerEvents="none" style={appStyles.edgeNotice}><Text style={appStyles.edgeNoticeText}>{edgeNotice}</Text></View>}
        {swipeHint && file && !showEpisodes && !showSettings && <Text pointerEvents="none" style={appStyles.theaterSwipeHint}>上滑下一集 · 下滑上一集</Text>}
        {error && <View style={appStyles.playerOverlay}>
          <Text accessibilityRole="alert" style={appStyles.playerText}>{error}</Text>
          <Action label="重试播放" active onPress={() => {
            episodePreloader.current.resetRejection(); setAttempt(value => value + 1);
          }} style={{ marginTop: 16 }} />
          {timedOut && quality !== '360p' && <Action label="尝试 360p 起播" dark onPress={() => changeQuality('360p')} />}
          {quality !== 'auto' && <Action label="切换自动画质" dark onPress={() => changeQuality('auto')} />}
        </View>}
        <Animated.View pointerEvents={focusMode ? 'none' : 'auto'} style={[appStyles.theaterSide, { opacity: controlsOpacity }]}>
          <Pressable accessibilityRole="button" accessibilityLabel={episodeLiked ? '取消本集小红心（本机）' : '本集小红心（本机）'}
            accessibilityState={{ selected: episodeLiked }} onPress={toggleEpisodeLike} style={appStyles.theaterSideButton}>
            <Icon name="heart" size={29} color={episodeLiked ? colors.accent : '#fff'} fill={episodeLiked ? colors.accent : 'none'} />
            <Text style={appStyles.theaterSideText}>本机{episodeLiked ? '已赞' : '小红心'}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="查看当前集公开评论" onPress={openComments} style={appStyles.theaterSideButton}>
            <Icon name="comment" size={29} color="#fff" /><Text style={appStyles.theaterSideText}>评论</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={favorite ? '取消收藏' : '加入收藏'} accessibilityState={{ selected: favorite }} onPress={toggleFavorite} style={appStyles.theaterSideButton}>
            <Icon name="star" size={29} color={favorite ? colors.accent : '#fff'} fill={favorite ? colors.accent : 'none'} /><Text style={appStyles.theaterSideText}>{favorite ? '已收藏' : '收藏'}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="查看选集" onPress={openEpisodes} style={appStyles.theaterSideButton}>
            <Icon name="list" size={29} color="#fff" /><Text style={appStyles.theaterSideText}>选集</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="播放设置" onPress={openSettings} style={appStyles.theaterSideButton}>
            <Icon name="more" size={29} color="#fff" /><Text style={appStyles.theaterSideText}>更多</Text>
          </Pressable>
        </Animated.View>
        <Animated.View pointerEvents={focusMode ? 'none' : 'auto'} style={[appStyles.theaterBottom, { opacity: controlsOpacity }]}>
          <Text numberOfLines={1} style={appStyles.theaterTitle}>{series.series_title}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={`查看选集，当前第${index + 1}集，共${episodes.length}集`}
            onPress={openEpisodes} style={appStyles.theaterEpisodeLink}>
            <Text style={appStyles.theaterEpisodeLinkText}>第 {index + 1} 集 · 共 {episodes.length} 集  ›</Text>
          </Pressable>
          {!!series.description && <Text numberOfLines={2} style={appStyles.theaterDescription}>{series.description}</Text>}
          <View style={appStyles.theaterSeek}><Text style={appStyles.theaterTime}>{formatTime(seekPreview ?? position)}</Text>
            <Slider style={appStyles.theaterSlider} accessibilityLabel="播放进度" minimumValue={0} maximumValue={Math.max(1, duration)} value={seekPreview ?? position}
              minimumTrackTintColor={colors.accent} maximumTrackTintColor="#ffffff80" thumbTintColor="#fff"
              onSlidingStart={() => { scrubbing.current = true; revealControls(); }} onValueChange={setSeekPreview}
              onSlidingComplete={seek} disabled={!file || !duration} />
            <Text style={appStyles.theaterTime}>{formatTime(duration)}</Text></View>
        </Animated.View>
        {file && duration > 0 && !loading && !error && <Animated.View pointerEvents="none" style={[appStyles.theaterMiniProgress, { opacity: focusAnimation }]}>
          <View style={[appStyles.theaterMiniProgressFill, { width: `${progressRatio * 100}%` }]} />
        </Animated.View>}
      </View>
    </SafeAreaView>
    {loading && <View pointerEvents="none" style={[appStyles.playerLoadingOverlay, { height: theaterHeight || windowHeight }]}>
      <View style={appStyles.playerLoadingBox}>
        <ActivityIndicator color={colors.accent} size="large" />
        <Text style={appStyles.playerText}>{stage}{percent ? ` ${percent}%` : '…'}</Text>
      </View>
    </View>}
    <PlayerSheet visible={showEpisodes} height="65%" onClose={() => setShowEpisodes(false)}>
      <View style={appStyles.sheetHeading}><View><Text style={appStyles.sheetTitle}>选集</Text><Text style={appStyles.sheetSubtitle}>全 {episodes.length} 集 · 当前第 {index + 1} 集</Text></View>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭选集" onPress={() => setShowEpisodes(false)} style={appStyles.sheetCloseButton}><Text style={appStyles.sheetClose}>完成</Text></Pressable></View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={appStyles.sheetGroups} contentContainerStyle={{ paddingHorizontal: 16 }}>
        {Array.from({ length: Math.ceil(episodes.length / 30) }, (_, i) => <Pressable key={i}
          accessibilityRole="button" accessibilityState={{ selected: group === i }}
          onPress={() => setGroup(i)} style={[appStyles.sheetGroup, group === i && appStyles.sheetGroupActive]}>
          <Text style={appStyles.sheetGroupText}>{i * 30 + 1}-{Math.min((i + 1) * 30, episodes.length)}</Text>
        </Pressable>)}
      </ScrollView>
      <ScrollView contentContainerStyle={appStyles.sheetGrid}>{episodes.slice(group * 30, group * 30 + 30).map((item, i) => {
        const value = group * 30 + i;
        return <Pressable key={item.vid} accessibilityRole="button" accessibilityLabel={`播放第${value + 1}集`}
          style={[appStyles.sheetEpisode, index === value && appStyles.sheetEpisodeActive]}
          onPress={() => { change(value); setShowEpisodes(false); }}><Text style={[appStyles.sheetEpisodeText, index === value && appStyles.sheetEpisodeTextActive]}>{value + 1}</Text></Pressable>;
      })}</ScrollView>
    </PlayerSheet>
    <PlayerSheet visible={showSettings} height="74%" onClose={() => setShowSettings(false)}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={appStyles.settingsContent}>
      <View style={appStyles.sheetHeading}><Text style={appStyles.sheetTitle}>播放设置</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭播放设置" onPress={() => setShowSettings(false)} style={appStyles.sheetCloseButton}><Text style={appStyles.sheetClose}>完成</Text></Pressable></View>
      <Text style={appStyles.settingsLabel}>清晰度 · {quality === 'auto' ? '自动' : `至少 ${quality}`}</Text>
      <View style={styles.rowWrap}>{DOWNLOAD_QUALITY_OPTIONS.map(value =>
        <Action key={value} label={value === 'auto' ? '自动' : value} active={value === quality} dark onPress={() => changeQuality(value)} />)}</View>
      <Text style={appStyles.sheetSubtitle}>手动选择为最低清晰度，本次播放生效。切换时保留进度。</Text>
      <Text style={appStyles.settingsLabel}>定时关闭 · {sleepTimerLabel(sleepTimer, sleepClock)}</Text>
      <View style={styles.rowWrap}>
        <Action label="不开启" dark active={sleepTimer.mode === 'off'} onPress={() => selectSleepTimer('off')} />
        <Action label="播完当前" dark active={sleepTimer.mode === 'episode'} onPress={() => selectSleepTimer('episode')} />
        {[15, 30, 60].map(value => <Action key={value} label={`${value} 分钟`} dark onPress={() => selectSleepTimer('deadline', value)} />)}
        <Action label="自定义" dark active={customSleep} onPress={() => { setCustomSleep(true); setSleepError(''); }} />
      </View>
      {customSleep && <View>
        <View style={styles.rowWrap}>
          <TextInput accessibilityLabel="定时小时" keyboardType="number-pad" maxLength={2} value={sleepHours} onChangeText={setSleepHours} style={appStyles.sleepInput} />
          <Text style={appStyles.sheetSubtitle}>小时</Text>
          <TextInput accessibilityLabel="定时分钟" keyboardType="number-pad" maxLength={2} value={sleepMinutes} onChangeText={setSleepMinutes} style={appStyles.sleepInput} />
          <Text style={appStyles.sheetSubtitle}>分钟</Text>
          <Action label="确定" dark onPress={() => { const minutes = customSleepMinutes(sleepHours, sleepMinutes); if (!minutes) setSleepError('请输入 1 分钟至 23 小时 59 分钟'); else selectSleepTimer('deadline', minutes); }} />
        </View>
        {!!sleepError && <Text style={appStyles.sheetSubtitle}>{sleepError}</Text>}
      </View>}
      <Text style={appStyles.sheetSubtitle}>按实际时间计时；到时暂停，点击播放可继续观看</Text>
      <Text style={appStyles.settingsLabel}>播放速度</Text>
      <View style={styles.rowWrap}>{speeds.map(value => <Action key={value} label={`${value}×`} active={rate === value} dark onPress={() => setRate(value)} />)}</View>
      <Text style={appStyles.settingsLabel}>画面比例</Text>
      <View style={styles.rowWrap}><Action label="完整画面（默认）" active={fit === 'contain'} dark onPress={() => setFit('contain')} />
        <Action label="铺满屏幕" active={fit === 'cover'} dark onPress={() => setFit('cover')} /></View>
      <Text style={appStyles.settingsLabel}>播放操作</Text>
      <View style={styles.rowWrap}>
        <Action label={volume ? '静音' : '取消静音'} dark onPress={() => setVolume(value => value ? 0 : 1)} />
        <Action label="快退 10 秒" dark disabled={!file || !duration} onPress={() => seek(position - 10)} />
        <Action label="快进 10 秒" dark disabled={!file || !duration} onPress={() => seek(position + 10)} />
        <Action label="上一集" dark disabled={index === 0} onPress={() => { change(index - 1); setShowSettings(false); }} />
        <Action label="下一集" dark disabled={index + 1 >= episodes.length} onPress={() => { change(index + 1); setShowSettings(false); }} />
        <Action label="全屏播放" dark disabled={!file || file?.codec === 'bytevc2'} onPress={() => { video.current?.setFullScreen(!fullscreen); setFullscreen(value => !value); setShowSettings(false); }} />
      </View>
      <Text style={appStyles.settingsLabel}>时间轴弹幕</Text>
      <View style={styles.rowWrap}><Action label={danmakuEnabled ? '关闭弹幕' : '开启弹幕'} active={danmakuEnabled} dark onPress={toggleDanmaku} />
        {danmakuEnabled && danmakuResult && !danmakuResult.success && <Action label="重试弹幕" dark onPress={() => setDanmakuRetry(value => value + 1)} />}</View>
      <Text style={appStyles.sheetSubtitle}>{danmakuSaveError || (!danmakuEnabled ? '开启后按视频时间显示本集官方弹幕' : danmakuLoading ? '正在加载弹幕…' : danmakuResult?.notice || (danmakuResult ? `已载入 ${danmakuResult.items.length} 条弹幕` : '正在准备弹幕…'))}</Text>
      </ScrollView>
    </PlayerSheet>
    <PlayerSheet visible={showComments} height="68%" onClose={() => setShowComments(false)}>
      <ScrollView contentContainerStyle={appStyles.commentsContent}>
        <View style={appStyles.sheetHeading}><View><Text style={appStyles.sheetTitle}>第 {index + 1} 集 · 公开评论</Text>
          <Text style={appStyles.sheetSubtitle}>仅展示来源公开内容，小红心只保存在本机</Text></View>
          <Pressable accessibilityRole="button" accessibilityLabel="关闭评论" onPress={() => setShowComments(false)} style={appStyles.sheetCloseButton}>
            <Text style={appStyles.sheetClose}>完成</Text></Pressable></View>
        <View style={styles.rowWrap}>
          <Action label="查找上一季" dark onPress={() => { setShowComments(false); navigation.push('SeasonFinder', { series, direction: 'prev' }); }} />
          <Action label="查找下一季" dark onPress={() => { setShowComments(false); navigation.push('SeasonFinder', { series, direction: 'next' }); }} />
        </View>
        {commentsLoading && <ActivityIndicator color={colors.accent} style={appStyles.commentsLoading} />}
        {!!commentsError && <View style={appStyles.commentsStatus}><Text style={appStyles.commentsStatusText}>{commentsError}</Text>
          <Action label="重试" dark onPress={() => setCommentsRetry(value => value + 1)} /></View>}
        {!commentsLoading && !commentsError && comments && <>
          {(comments.episode_reviews?.items || []).length ? comments.episode_reviews.items.map((review, row) =>
            <View key={`${review.author}-${review.created_at}-${row}`} style={appStyles.commentCard}>
              <Text style={appStyles.commentAuthor}>{review.author || '公开用户'} <Text style={appStyles.commentDate}>{reviewDate(review.created_at)}</Text></Text>
              <Text style={appStyles.commentBody}>{review.content}</Text>
              {review.likes != null && <Text style={appStyles.commentFoot}>公开点赞 {review.likes}</Text>}
            </View>) : <Text style={appStyles.commentsStatusText}>{comments.notice || (comments.episode_reviews
              ? '本次未返回公开评论' : '当前来源暂未提供本集评论')}</Text>}
          {!!comments.episode_reviews?.items?.length && <Text style={appStyles.commentNotice}>本次展示 {comments.episode_reviews.items.length} 条
            {comments.episode_reviews.total != null ? `，公开总数 ${comments.episode_reviews.total} 条` : ''}；更多评论请到红果 App 查看。</Text>}
        </>}
      </ScrollView>
    </PlayerSheet>
  </View></GestureHandlerRootView>;
}

function formatTime(value) {
  const seconds = Math.max(0, Math.floor(Number(value) || 0));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function My({ navigation, onTabPress, isActive }) {
  const [section, setSection] = useState('History');
  const [history, setHistory] = useState([]);
  const [favorites, setFavorites] = useState([]);
  const [openingId, setOpeningId] = useState('');
  const [openError, setOpenError] = useState('');
  const openRequestId = useRef(0);
  const opening = useRequestSlot();
  const focused = useIsFocused();
  const refresh = useCallback(() => {
    setHistory(store.getHistory());
    setFavorites(store.getFavorites());
  }, []);
  useFocusEffect(refresh);
  useEffect(() => { if (isActive) refresh(); }, [isActive, refresh]);
  useEffect(() => {
    setOpeningId(''); setOpenError('');
    return () => { opening.cancel(); openRequestId.current++; };
  }, [isActive, focused, opening, section]);
  const resume = async item => {
    if (openingId) return;
    const request = opening.start(item.series_id);
    if (!request) return;
    const id = ++openRequestId.current;
    setOpeningId(item.series_id); setOpenError('');
    try {
      const route = await playbackRouteForSeries(item, request.signal);
      if (id === openRequestId.current) navigation.push(route.name, route.params);
    } catch (cause) {
      if (!request.isCurrent()) return;
      const saved = store.getProgress(item.series_id);
      const cache = saved?.vid ? await media.getVideoCacheInfo().catch(() => null) : null;
      if (!request.isCurrent()) return;
      const entry = cachedEpisode(cache?.entries || [], saved);
      if (entry) {
        const route = cachedRoute(entry, true);
        navigation.push(route.name, route.params);
      } else setOpenError(message(cause));
    } finally {
      request.finish();
      if (id === openRequestId.current) setOpeningId('');
    }
  };
  const items = section === 'History' ? history : favorites;
  return <Page navigation={navigation} title="我的" active="My" onTabPress={onTabPress} right={<SearchTrigger navigation={navigation} />} large>
    <View style={appStyles.myHero}>
      <Image source={require('./assets/app-icon.png')} style={appStyles.myIcon} />
      <View style={{ flex: 1 }}><Text style={appStyles.myTitle}>我的片单</Text><Text style={appStyles.mySubtitle}>喜欢的故事，随时接着看</Text></View>
      <Pressable accessibilityRole="button" accessibilityLabel="关于应用" onPress={() => navigation.navigate('About')} style={appStyles.myAbout}><Text style={appStyles.myAboutText}>关于 ›</Text></Pressable>
    </View>
    {history.length > 0 && <Pressable accessibilityRole="button" disabled={Boolean(openingId)} onPress={() => resume(history[0])}
      style={({ pressed }) => [appStyles.resumeCard, pressed && appStyles.pressed]}>
      {!!history[0].cover && <Image style={appStyles.resumeCover} source={{ uri: history[0].cover }} />}
      <View style={{ flex: 1 }}><Text style={appStyles.continueHint}>{openingId === history[0].series_id ? '正在打开…' : '继续观看'}</Text>
        <Text numberOfLines={1} style={appStyles.actorName}>{history[0].series_title}</Text>
        <Text style={appStyles.hint}>第 {history[0].episode_index} 集 · {formatTime(history[0].position_sec)}</Text></View>
      <Icon name="play" color={colors.accentAction} /></Pressable>}
    <View style={appStyles.myStats}>
      <Pressable onPress={() => setSection('History')} style={appStyles.myStat}><Icon name="clock" size={22} color={colors.accent}/><Text style={appStyles.myStatNumber}>{history.length}</Text><Text style={appStyles.myStatLabel}>观看历史</Text></Pressable>
      <View style={appStyles.myStatsDivider}/>
      <Pressable onPress={() => setSection('Favorites')} style={appStyles.myStat}><Icon name="star" size={22} color={colors.accent}/><Text style={appStyles.myStatNumber}>{favorites.length}</Text><Text style={appStyles.myStatLabel}>我的收藏</Text></Pressable>
    </View>
    <Pressable accessibilityRole="button" accessibilityLabel="缓存管理"
      onPress={() => navigation.navigate('CacheManager')} style={appStyles.cacheEntry}>
      <View><Text style={appStyles.cacheEntryTitle}>缓存管理</Text>
        <Text style={appStyles.cacheEntryCaption}>查看已下载视频和占用空间</Text></View>
      <Text style={appStyles.cacheEntryArrow}>›</Text>
    </Pressable>
    <View style={appStyles.mySections}>{[['History', '历史'], ['Favorites', '收藏']].map(([key, label]) =>
      <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: section === key }} onPress={() => setSection(key)} style={[appStyles.mySection, section === key && appStyles.mySectionActive]}>
        <Text style={[appStyles.mySectionText, section === key && appStyles.mySectionTextActive]}>{label}</Text>
      </Pressable>)}</View>
    {openError && <Text style={appStyles.myOpenError}>打开失败：{openError}，点按剧集可重试</Text>}
    <View style={styles.grid}>{items.map(item => <View key={item.series_id} style={{ width: '48%', marginBottom: 10 }}>
      <DramaCard style={{ width: '100%', marginBottom: 6 }}
        item={{ ...item, description: section === 'History' ? `看到第${item.episode_index}集 · ${formatTime(item.position_sec)}` : '' }}
        progress={section === 'History' ? item : null} busy={openingId === item.series_id} disabled={Boolean(openingId)}
        onPress={() => section === 'History' ? resume(item) : openDrama(navigation, item)} />
      <View style={styles.rowWrap}>
        <Action label="上一季" subtle disabled={Boolean(openingId)} onPress={() => navigation.push('SeasonFinder', { series: item, direction: 'prev' })} />
        <Action label="下一季" subtle disabled={Boolean(openingId)} onPress={() => navigation.push('SeasonFinder', { series: item, direction: 'next' })} />
      </View>
    </View>)}</View>
    <Status empty={!items.length ? section === 'History' ? '还没有观看记录，去剧场发现好剧吧' : '还没有收藏的短剧' : ''} />
    {!items.length && <Action label="去剧场看看" active onPress={() => onTabPress('Catalog')} style={appStyles.centerAction} />}
  </Page>;
}

function SeasonFinder({ navigation, route }) {
  const { webRequest, view } = useOfficialSearch();
  const series = route.params.series;
  const [direction, setDirection] = useState(route.params.direction === 'prev' ? 'prev' : 'next');
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setLoading(true); setResult(null);
    const local = [...store.getHistory(), ...store.getFavorites()];
    media.findRelatedSeasons(series, local, { direction, webRequest, appFirst: true, signal: controller.signal }).then(value => {
      if (active) setResult(value);
    }).catch(error => { if (active) setResult({ success: false, results: [], error: message(error) }); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [series.series_id, series.series_title, direction, retry, webRequest]);
  const items = result?.results || [];
  const empty = result?.atFirstSeason ? '当前已是第一季' : `未找到${direction === 'prev' ? '上一季' : '下一季'}`;
  return <Page navigation={navigation} title="查找相关季" back>
    {view}
    <Text style={styles.title}>{series.series_title}</Text>
    <Text style={styles.paragraph}>根据同来源和剧名查找，结果请自行确认。</Text>
    <View style={styles.rowWrap}>
      <Action label="上一季" active={direction === 'prev'} onPress={() => setDirection('prev')} />
      <Action label="下一季" active={direction === 'next'} onPress={() => setDirection('next')} />
    </View>
    {loading ? <ActivityIndicator color={colors.accent} /> : <>
      {!!result?.error && <Text style={styles.paragraph}>{result.error}</Text>}
      {!result?.success && <Action label="重试" onPress={() => setRetry(value => value + 1)} />}
      {result?.success && !items.length && <Text style={styles.paragraph}>{empty}</Text>}
      <View style={styles.grid}>{items.map(item => <DramaCard key={item.series_id} item={item} onPress={() => openDrama(navigation, item)} />)}</View>
    </>}
  </Page>;
}

function About({ navigation }) {
  const [policy, setPolicy] = useState(sourcePack.status());
  const [busy, setBusy] = useState(false);
  useFocusEffect(useCallback(() => { setPolicy(sourcePack.status()); }, []));
  const updatePolicy = async action => {
    setBusy(true);
    try { setPolicy(await action()); }
    catch (_) { setPolicy({ ...sourcePack.status(), error: '操作失败，请检查本机存储后重试' }); }
    finally { setBusy(false); }
  };
  return <Page navigation={navigation} title="关于" back>
    <Image source={require('./assets/app-icon.png')} style={{ width: 64, height: 64, marginBottom: 14 }} />
    <Text style={styles.title}>红果开源播放器 · HTYF</Text>
    <Text style={styles.paragraph}>在手机上浏览短剧、查看剧星、搜索、收藏，并通过小程序本地视频服务播放；不支持的片源会切换为整集下载解密。播放数据仅保存在本机小程序的独立存储空间。</Text>
    <Text style={[styles.title, { marginTop: 24 }]}>源项目</Text>
    <Action label="打开 GitHub" onPress={() => {
      const url = 'https://github.com/zfdang/hongguo-open-player';
      if (typeof jssdk.openBrowser === 'function') Promise.resolve(jssdk.openBrowser(url)).catch(() => Linking.openURL(url));
      else Linking.openURL(url);
    }} />
    <Text style={[styles.title, { marginTop: 24 }]}>播放线路更新</Text>
    <Text style={styles.paragraph}>当前策略版本：{policy.revision || '内置线路'}。{policy.error || (policy.enabled ? '自动检查已开启。' : '自动检查已关闭。')}</Text>
    <View style={styles.rowWrap}>
      <Action label={policy.enabled ? '关闭自动检查' : '开启自动检查'} disabled={busy} onPress={() => updatePolicy(() => sourcePack.setEnabled(!policy.enabled))} />
      <Action label="检查更新" disabled={busy || !policy.enabled} onPress={() => updatePolicy(() => sourcePack.check({ force: true }))} />
      <Action label="恢复上一版本" disabled={busy || !policy.canRollback} onPress={() => updatePolicy(() => sourcePack.rollback())} />
    </View>
    <Text style={styles.paragraph}>自定义来源暂不可用。</Text>
    <Text style={[styles.title, { marginTop: 24 }]}>诊断</Text>
    <Text style={styles.paragraph}>目录与播放器的错误会显示在相应页面。桌面日志文件、窗口快捷键及文件夹入口在手机端没有对应操作。</Text>
  </Page>;
}

function MainTabs({ navigation }) {
  const [tabs, selectTab] = useReducer(selectMainTab, initialTabState);
  const onTabPress = useCallback(tab => selectTab(tab), []);
  useFocusEffect(useCallback(() => {
    StatusBar.setBarStyle(tabs.active === 'Home' ? 'light-content' : 'dark-content', true);
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (tabs.active === 'Home') return false;
      onTabPress('Home');
      return true;
    });
    return () => subscription.remove();
  }, [tabs.active, onTabPress]));
  return <View style={appStyles.mainTabs}>
    {tabs.mounted.map(tab => <View key={tab} style={[appStyles.mainTabPage, tab !== tabs.active && appStyles.inactiveTabPage]}>
      {tab === 'Home' || tab === 'Catalog'
        ? <Home navigation={navigation} mode={tab} onTabPress={onTabPress} isActive={tab === tabs.active} />
        : tab === 'Actors'
          ? <Actors navigation={navigation} onTabPress={onTabPress} />
          : <My navigation={navigation} onTabPress={onTabPress} isActive={tab === tabs.active} />}
    </View>)}
  </View>;
}

export default function App() {
  useEffect(() => { sourcePack.initialize().then(() => sourcePack.check()).catch(() => {}); }, []);
  return <SafeAreaProvider><NavigationContainer>
    <Stack.Navigator initialRouteName="Main" screenOptions={{ headerShown: false, cardStyle: { backgroundColor: colors.background } }}>
      <Stack.Screen name="Main" component={MainTabs} />
      <Stack.Screen name="Search" component={Search} />
      <Stack.Screen name="ActorDetail" component={ActorDetail} />
      <Stack.Screen name="Detail" component={Detail} />
      <Stack.Screen name="SeasonFinder" component={SeasonFinder} />
      <Stack.Screen name="Theater" component={Theater} options={{ gestureEnabled: false }} />
      <Stack.Screen name="About" component={About} />
      <Stack.Screen name="CachedEpisode" component={CachedEpisode} />
      <Stack.Screen name="CacheManager" component={CacheManager} />
    </Stack.Navigator>
  </NavigationContainer></SafeAreaProvider>;
}

const appStyles = StyleSheet.create({
  mainTabs: { flex: 1 },
  mainTabPage: { flex: 1 },
  inactiveTabPage: { display: 'none' },
  pressed: { opacity: 0.72 },
  feedPage: { flex: 1, backgroundColor: colors.dark },
  feedHeader: { height: 56, paddingLeft: 20, backgroundColor: colors.dark, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  feedNav: { flexDirection: 'row', alignItems: 'center', gap: 22 },
  feedNavButton: { minHeight: 44, justifyContent: 'center' },
  feedNavActive: { color: colors.onAccent, fontSize: 21, fontWeight: '900' },
  feedNavInactive: { color: colors.darkMuted, fontSize: 18, fontWeight: '700' },
  feedSearch: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  feedViewport: { flex: 1, backgroundColor: colors.dark },
  feedSlide: { width: '100%', backgroundColor: colors.darkSurface, justifyContent: 'flex-end' },
  feedRail: { position: 'absolute', right: 12, bottom: 155, gap: 20 },
  feedRailButton: { minWidth: 52, minHeight: 56, alignItems: 'center', justifyContent: 'center', gap: 3 },
  feedRailText: { color: colors.onAccent, fontSize: 11, fontWeight: '700' },
  feedCopy: { paddingLeft: 20, paddingRight: 76, paddingBottom: 30 },
  feedKicker: { color: '#ffd6c6', fontSize: 12, fontWeight: '800', marginBottom: 8 },
  feedTitle: { color: colors.onAccent, fontSize: 27, lineHeight: 34, fontWeight: '900' },
  feedDescription: { color: '#e8e5e3', fontSize: 13, lineHeight: 19, marginTop: 8 },
  feedMeta: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 10 },
  feedCount: { color: '#fff', backgroundColor: '#ffffff33', overflow: 'hidden', borderRadius: 5, paddingHorizontal: 8, paddingVertical: 4, fontSize: 11, fontWeight: '700' },
  feedPosition: { color: colors.darkMuted, fontSize: 11 },
  feedWatch: { minWidth: 150, alignSelf: 'flex-start', minHeight: 44, marginTop: 17, borderRadius: 24, paddingHorizontal: 18, backgroundColor: colors.accentAction, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  feedWatchText: { color: colors.onAccent, fontSize: 14, fontWeight: '800' },
  feedStatus: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  feedStatusText: { color: colors.darkMuted, fontSize: 14, textAlign: 'center', marginBottom: 14 },
  feedSwipeHint: { position: 'absolute', top: 14, alignSelf: 'center', color: '#fff', backgroundColor: '#0007', overflow: 'hidden', borderRadius: 12, paddingHorizontal: 11, paddingVertical: 5, fontSize: 11 },
  feedLoadError: { position: 'absolute', top: 14, left: 16, right: 16, padding: 12, backgroundColor: '#251714ee', borderRadius: 12, alignItems: 'center' },
  feedLoadErrorText: { color: '#fff', fontSize: 13, textAlign: 'center', marginBottom: 8 },
  hint: { color: colors.muted, fontSize: 12, marginVertical: 9 },
  centerAction: { alignSelf: 'center', marginTop: 8 },
  catalogTabs: { flexDirection: 'row', backgroundColor: colors.chip, borderRadius: 14, padding: 3, marginBottom: 14 },
  catalogTab: { flex: 1, minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 11 },
  catalogTabActive: { backgroundColor: colors.surface },
  catalogLabel: { color: colors.muted, fontSize: 14, fontWeight: '600' },
  catalogRow: { justifyContent: 'space-between' },
  catalogFooter: { color: colors.muted, fontSize: 12, textAlign: 'center', marginVertical: 14 },
  inlineError: { alignItems: 'center', padding: 12, borderRadius: 10, backgroundColor: colors.errorSoft },
  headerIcon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  chipScroll: { marginBottom: 0 },
  sectionTitle: { color: colors.text, fontSize: 19, fontWeight: '800', flexShrink: 1 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48, marginBottom: 6 },
  textAction: { minHeight: 44, paddingHorizontal: 8, justifyContent: 'center' },
  link: { color: colors.accentText, fontWeight: '700', fontSize: 14 },
  discoverBar: { borderRadius: 14, paddingHorizontal: 14, minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16, backgroundColor: colors.chip },
  discoverText: { color: colors.muted, fontSize: 15 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 22 },
  searchField: { flex: 1, minWidth: 0, minHeight: 50, flexDirection: 'row', alignItems: 'center', paddingLeft: 14, borderWidth: 1, borderColor: colors.border, borderRadius: 15, backgroundColor: colors.surface },
  searchInput: { flex: 1, minWidth: 0, minHeight: 48, paddingHorizontal: 10, color: colors.text, fontSize: 16 },
  searchClear: { width: 44, height: 48, alignItems: 'center', justifyContent: 'center' },
  searchClearText: { color: colors.muted, fontSize: 24 },
  searchSubmit: { minHeight: 50, minWidth: 62, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: colors.accentAction },
  searchSubmitText: { color: colors.onAccent, fontSize: 15, fontWeight: '700' },
  searchSectionHeading: { marginTop: 8, marginBottom: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  searchSectionTitle: { color: colors.text, fontSize: 18, fontWeight: '800' },
  searchSectionNote: { color: colors.muted, fontSize: 12, marginTop: 4 },
  searchClearHistory: { minHeight: 44, justifyContent: 'center', paddingLeft: 16 },
  searchClearHistoryText: { color: colors.textSecondary, fontSize: 13 },
  searchHistoryList: { backgroundColor: colors.surface, borderRadius: 15, borderWidth: 1, borderColor: colors.border, marginBottom: 20, overflow: 'hidden' },
  searchHistoryRow: { minHeight: 50, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  searchHistoryAction: { flex: 1, minWidth: 0, minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 14 },
  searchHistoryText: { flex: 1, color: colors.text, fontSize: 15 },
  searchHistoryRemove: { width: 48, height: 50, alignItems: 'center', justifyContent: 'center' },
  searchHistoryRemoveText: { color: colors.muted, fontSize: 22 },
  searchEmpty: { color: colors.textSecondary, fontSize: 14, paddingVertical: 16, marginBottom: 20 },
  searchSuggestions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 24 },
  searchChip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, backgroundColor: colors.chip, borderRadius: 22 },
  searchChipText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  searchError: { color: colors.error, fontSize: 13, marginBottom: 10 },
  input: { flex: 1, minHeight: 44, marginRight: 8, borderWidth: 1, borderColor: colors.border,
    borderRadius: 11, color: colors.text, paddingHorizontal: 12, backgroundColor: colors.surface },
  actorRow: { minHeight: 84, flexDirection: 'row', alignItems: 'center', marginBottom: 10,
    paddingHorizontal: 12, borderRadius: 12, backgroundColor: colors.surface, gap: 10 },
  rank: { color: colors.accentText, width: 28, fontWeight: '900', fontSize: 18 },
  avatar: { width: 54, height: 54, borderRadius: 27, backgroundColor: colors.chip },
  actorName: { color: colors.text, fontWeight: '800', fontSize: 15 },
  score: { color: colors.accentText, fontSize: 12 },
  profile: { flexDirection: 'row', gap: 14, marginBottom: 20 },
  profileAvatar: { width: 96, height: 120, borderRadius: 12 },
  detailEpisode: { width: '18%', marginRight: '2%', minHeight: 46, marginBottom: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.chip, borderRadius: 10 },
  detailCurrent: { backgroundColor: colors.accentSoft, borderColor: colors.accent, borderWidth: 1 },
  episodeText: { color: colors.text, fontWeight: '700', fontSize: 14 },
  continueHint: { color: colors.accentText, marginBottom: 10, fontSize: 12, lineHeight: 18 },
  hero: { flexDirection: 'row', gap: 16, marginBottom: 18, padding: 14, borderRadius: 14, backgroundColor: colors.surface },
  heroPoster: { width: 112, height: 160, borderRadius: 9 },
  tag: { color: colors.textSecondary, backgroundColor: colors.chip, paddingHorizontal: 9, paddingVertical: 6, borderRadius: 5, marginRight: 6, marginBottom: 8, fontSize: 12 },
  primary: { alignSelf: 'stretch', marginTop: 14, marginBottom: 22, minHeight: 48, borderRadius: 10 },
  resumeCard: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 12, borderRadius: 16, backgroundColor: colors.surface, marginBottom: 12 },
  resumeCover: { width: 64, height: 88, borderRadius: 9, backgroundColor: colors.chip },
  myHero: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, backgroundColor: colors.accentSoft, borderRadius: 16, marginBottom: 16 },
  myIcon: { width: 52, height: 52, borderRadius: 12 },
  myTitle: { color: colors.text, fontSize: 19, fontWeight: '900' },
  mySubtitle: { color: colors.accentText, fontSize: 12, marginTop: 4 },
  myAbout: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 }, myAboutText: { color: colors.accentText, fontSize: 12 },
  myStats: { flexDirection: 'row', backgroundColor: colors.surface, borderRadius: 14, paddingVertical: 16, marginBottom: 12 },
  cacheEntry: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    borderRadius: 14, backgroundColor: colors.surface, paddingHorizontal: 16, paddingVertical: 14, marginBottom: 20 },
  cacheEntryTitle: { color: colors.text, fontSize: 15, fontWeight: '800' },
  cacheEntryCaption: { color: colors.muted, fontSize: 12, marginTop: 3 },
  cacheEntryArrow: { color: colors.accent, fontSize: 25 },
  myStat: { flex: 1, alignItems: 'center', gap: 4 },
  myStatNumber: { color: colors.text, fontSize: 19, fontWeight: '900' },
  myStatLabel: { color: colors.muted, fontSize: 12 },
  myStatsDivider: { width: 1, backgroundColor: colors.border },
  mySections: { flexDirection: 'row', borderBottomWidth: 1, borderColor: colors.border, marginBottom: 18 },
  mySection: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 20, marginRight: 8 },
  mySectionActive: { borderBottomWidth: 3, borderColor: colors.accent },
  mySectionText: { color: colors.muted, fontSize: 16, fontWeight: '700' },
  mySectionTextActive: { color: colors.text, fontWeight: '900' },
  myOpenError: { color: colors.error, backgroundColor: colors.errorSoft, borderRadius: 8, padding: 10, marginBottom: 14, fontSize: 12 },
  theaterPage: { flex: 1, backgroundColor: '#000' },
  theaterSafe: { flex: 1 },
  theaterHeader: { minHeight: 54, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center' },
  theaterBack: { width: 48, height: 48, justifyContent: 'center' },
  theaterEpisode: { color: '#fff', fontSize: 16, fontWeight: '800', flexShrink: 1 },
  theaterEpisodeTotal: { color: colors.darkMuted, fontWeight: '500' },
  theaterContent: { flex: 1 },
  sleepInput: { color: '#fff', backgroundColor: '#ffffff18', borderRadius: 8, minWidth: 48, paddingHorizontal: 10, paddingVertical: 6, textAlign: 'center' },
  sleepNotice: { position: 'absolute', top: '55%', alignSelf: 'center', alignItems: 'center', backgroundColor: '#000b', borderRadius: 12, paddingHorizontal: 16, paddingVertical: 10 },
  sleepNoticeText: { color: '#fff', fontSize: 13, lineHeight: 21 },
  centerPlay: { position: 'absolute', top: '43%', alignSelf: 'center', width: 64, height: 64, borderRadius: 32, backgroundColor: '#0009', alignItems: 'center', justifyContent: 'center' },
  playerOverlay: { ...StyleSheet.absoluteFill, justifyContent: 'center', alignItems: 'center', backgroundColor: '#0009', paddingHorizontal: 24 },
  playerLoadingOverlay: { position: 'absolute', top: 0, left: 0, width: '100%', justifyContent: 'center', alignItems: 'center', paddingHorizontal: 24 },
  playerLoadingBox: { minWidth: 156, maxWidth: '86%', alignItems: 'center', backgroundColor: '#000b', borderRadius: 16, paddingHorizontal: 22, paddingVertical: 20 },
  playerText: { color: '#fff', fontSize: 15, fontWeight: '700', textAlign: 'center', marginTop: 12 },
  bufferBadge: { position: 'absolute', top: '48%', alignSelf: 'center', backgroundColor: '#000b', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7 },
  bufferText: { color: '#fff', fontSize: 12 },
  edgeNotice: { position: 'absolute', top: 24, alignSelf: 'center', backgroundColor: '#000b', borderRadius: 15, paddingHorizontal: 13, paddingVertical: 7 },
  edgeNoticeText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  theaterSwipeHint: { position: 'absolute', top: 14, alignSelf: 'center', color: '#fff', backgroundColor: '#0009', overflow: 'hidden', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 6, fontSize: 12 },
  theaterSide: { position: 'absolute', right: 10, bottom: 183, gap: 12 },
  theaterSideButton: { alignItems: 'center', justifyContent: 'center', minWidth: 56, minHeight: 58, padding: 4 },
  theaterSideText: { color: '#fff', fontSize: 11, fontWeight: '700', marginTop: 3, textShadowColor: '#000a', textShadowRadius: 3 },
  theaterBottom: { position: 'absolute', bottom: 0, left: 0, right: 0, paddingHorizontal: 16, paddingTop: 24, paddingBottom: 8 },
  theaterTitle: { color: '#fff', fontSize: 20, fontWeight: '900', paddingRight: 76, textShadowColor: '#0009', textShadowRadius: 4 },
  theaterEpisodeLink: { minHeight: 40, alignSelf: 'flex-start', justifyContent: 'center', marginTop: 2, paddingRight: 18 },
  theaterEpisodeLinkText: { color: '#fff', fontSize: 13, fontWeight: '700', textShadowColor: '#0009', textShadowRadius: 4 },
  theaterDescription: { color: '#e8e8e8', fontSize: 12, lineHeight: 18, marginTop: 2, paddingRight: 76, textShadowColor: '#0009', textShadowRadius: 4 },
  theaterSeek: { flexDirection: 'row', alignItems: 'center', height: 48, marginTop: 6 },
  theaterTime: { color: '#fff', width: 42, fontSize: 11, fontWeight: '700', textShadowColor: '#0009', textShadowRadius: 4 },
  theaterSlider: { flex: 1, height: 44 },
  theaterMiniProgress: { position: 'absolute', bottom: 2, left: 16, right: 16, height: 2, borderRadius: 2, overflow: 'hidden', backgroundColor: '#ffffff55' },
  theaterMiniProgressFill: { height: 2, backgroundColor: colors.accent },
  disabled: { opacity: 0.35 },
  sheetHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14, paddingHorizontal: 16 },
  sheetTitle: { color: '#fff', fontSize: 19, fontWeight: '900' },
  sheetSubtitle: { color: colors.darkMuted, fontSize: 12, marginTop: 5 },
  sheetCloseButton: { minWidth: 48, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  sheetClose: { color: colors.accent, fontSize: 14, fontWeight: '800' },
  sheetGroups: { flexGrow: 0, maxHeight: 48, marginBottom: 8 },
  sheetGroup: { minHeight: 44, marginRight: 8, paddingHorizontal: 13, borderRadius: 22, backgroundColor: colors.darkElevated, alignItems: 'center', justifyContent: 'center' },
  sheetGroupActive: { backgroundColor: colors.accentAction },
  sheetGroupText: { color: '#fff', fontSize: 13, fontWeight: '800' },
  sheetGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', paddingHorizontal: 16, paddingBottom: 30 },
  sheetEpisode: { width: '18%', height: 48, borderRadius: 9, backgroundColor: colors.darkElevated, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  sheetEpisodeActive: { backgroundColor: colors.accentAction },
  sheetEpisodeText: { color: colors.darkMuted, fontWeight: '800', fontSize: 14 },
  sheetEpisodeTextActive: { color: '#fff' },
  settingsContent: { paddingHorizontal: 18, paddingBottom: 38 },
  commentsContent: { paddingHorizontal: 16, paddingBottom: 38 },
  commentsLoading: { marginVertical: 28 },
  commentsStatus: { alignItems: 'center', gap: 12, paddingVertical: 26 },
  commentsStatusText: { color: colors.darkMuted, fontSize: 14, textAlign: 'center', marginVertical: 12 },
  commentCard: { backgroundColor: colors.darkElevated, borderRadius: 12, padding: 14, marginBottom: 10 },
  commentAuthor: { color: '#fff', fontWeight: '800', fontSize: 13 },
  commentDate: { color: colors.darkMuted, fontWeight: '400', fontSize: 11 },
  commentBody: { color: '#f5f3f2', fontSize: 14, lineHeight: 21, marginTop: 8 },
  commentFoot: { color: colors.darkMuted, fontSize: 11, marginTop: 9 },
  commentNotice: { color: colors.darkMuted, fontSize: 12, lineHeight: 18, marginTop: 6 },
  settingsLabel: { color: colors.darkMuted, fontSize: 13, fontWeight: '700', marginTop: 14, marginBottom: 10 },
});
