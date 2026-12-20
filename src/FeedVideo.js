import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import Video from './CodecVideo';
import media from '../packages/hongguo-media/react-native';
import { store } from './state/storage';
import { Icon } from './ui';
import { DEFAULT_VIDEO_RESIZE_MODE } from './player-settings';
import { createPlaybackPreloadGate } from './feed-preload';
import { prepareWithFileFallback } from './playback-source-fallback';

import { resumeEpisodeIndex } from './state/navigation';
import { requestMessage as errorText } from './request-state';

/** Only the visible feed card owns a decrypted media session. */
export default function FeedVideo({ series, height, active, scrolling = false, onOpenFull, onPlaybackReady, onManualRetry, openingError = '' }) {
  const [detail, setDetail] = useState(null);
  const [episodeIndex, setEpisodeIndex] = useState(0);
  const [file, setFile] = useState(null);
  const [stage, setStage] = useState('准备片源');
  const [percent, setPercent] = useState(0);
  const [ready, setReady] = useState(false);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(true);
  const [buffering, setBuffering] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [wholeFile, setWholeFile] = useState(false);
  const videoRef = useRef(null);
  const onPlaybackReadyRef = useRef(onPlaybackReady);
  onPlaybackReadyRef.current = onPlaybackReady;
  const preloadGate = useRef(null);
  if (!preloadGate.current) preloadGate.current = createPlaybackPreloadGate(
    value => onPlaybackReadyRef.current?.(value));
  const cacheRetrying = useRef(false);
  const lastSaved = useRef(0);
  const lastPosition = useRef(0);
  const lastDuration = useRef(0);
  const resumePosition = useRef(0);
  const fallbackSource = useRef(null);
  const playbackMetric = useRef({ startedAt: 0, preparedAt: 0, mode: '', logged: false });
  const currentEpisode = detail?.episodes?.[episodeIndex];
  // Keep the native player source stable while loading, buffering and pause state change.
  const videoUri = file?.uri;
  const videoSource = useMemo(() => videoUri ? { uri: videoUri } : undefined, [videoUri]);

  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    let prepared;
    let playingEpisode;
    let playingIndex = 0;
    const controller = new AbortController();
    playbackMetric.current = { startedAt: Date.now(), preparedAt: 0, loadStartAt: 0, loadedAt: 0, mode: '', logged: false };
    cacheRetrying.current = false;
    preloadGate.current.reset();
    setDetail(null); setFile(null); setReady(false); setPaused(false);
    setBuffering(false); setError(''); setStage('准备片源'); setPercent(0);
    lastPosition.current = 0; lastDuration.current = 0; lastSaved.current = 0;
    const progress = value => {
      if (!live) return;
      setStage(value.stage === 'source-retry' ? `重试获取片源 ${value.attempt}/${value.total}`
        : value.stage === 'source' ? '准备片源'
        : value.stage === 'metadata' ? '读取视频索引'
          : value.stage === 'download' ? '下载整集'
            : value.stage === 'cache' ? '打开本地缓存' : '解密视频');
      setPercent(value.total ? Math.min(100, Math.round(value.done * 100 / value.total)) : 0);
    };
    const prepare = async () => {
      const result = await media.fetchEpisodeList(series.series_id, { signal: controller.signal, contentType: series.content_type });
      const episodes = result?.episodes || [];
      if (!episodes.length) throw new Error('暂无可播放剧集');
      const saved = store.getProgress(series.series_id);
      const index = resumeEpisodeIndex(episodes, saved);
      playingEpisode = episodes[index];
      playingIndex = index;
      resumePosition.current = saved?.vid === episodes[index].vid ? Number(saved.position_sec) || 0 : 0;
      if (!live) return;
      setDetail(result); setEpisodeIndex(index);
      const options = { signal: controller.signal, onProgress: progress, contentType: episodes[index].content_type, seriesId: series.series_id, episodeIndex: episodes[index].vid_index, expectedDuration: episodes[index].duration,
        label: `${series.series_title} · 第 ${index + 1} 集` };
      if (wholeFile) return media.prepareEpisode(episodes[index].vid,
        { ...options, playbackSource: fallbackSource.current });
      return prepareWithFileFallback(media, episodes[index].vid, options,
        () => progress({ stage: 'download', done: 0, total: 0 }));
    };
    prepare().then(result => {
      if (!result) return;
      prepared = result;
      if (live) {
        playbackMetric.current.preparedAt = Date.now();
        playbackMetric.current.mode = result.mode || 'file';
        setFile(result); setStage('正在加载视频');
      }
      else result.dispose().catch(() => {});
    }).catch(cause => { if (live) setError(errorText(cause)); });
    return () => {
      live = false;
      controller.abort();
      if (prepared) prepared.dispose().catch(() => {});
      if (playingEpisode && lastPosition.current > 0) {
        store.updateProgress({ series_id: series.series_id, series_title: series.series_title,
          cover: series.cover, content_type: series.content_type, episode_index: playingIndex + 1, vid: playingEpisode.vid,
          position_sec: lastPosition.current, duration_sec: lastDuration.current });
      }
    };
  }, [active, series.series_id, attempt, wholeFile]);

  useEffect(() => () => preloadGate.current?.dispose(), []);

  useEffect(() => {
    if (!active) return undefined;
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') setPaused(true);
    });
    return () => subscription.remove();
  }, [active]);

  const save = seconds => {
    if (!currentEpisode || seconds <= 0 || Date.now() - lastSaved.current < 5000) return;
    lastSaved.current = Date.now();
    store.updateProgress({ series_id: series.series_id, series_title: series.series_title,
      cover: series.cover, content_type: series.content_type, episode_index: episodeIndex + 1, vid: currentEpisode.vid,
      position_sec: seconds, duration_sec: lastDuration.current });
  };
  const retry = () => { onManualRetry?.(); fallbackSource.current = null; setWholeFile(false); setAttempt(value => value + 1); };
  const openFull = () => {
    if (scrolling) return;
    if (detail?.episodes?.length) onOpenFull({ ...series, ...detail }, detail.episodes, episodeIndex);
  };
  return <View style={[StyleSheet.absoluteFill, { height, width: '100%' }]}>
    {active && file && !error && <Video ref={videoRef} source={videoSource} codec={file.codec} style={StyleSheet.absoluteFill}
      resizeMode={DEFAULT_VIDEO_RESIZE_MODE} muted={muted} paused={!active || paused || scrolling} repeat
      progressUpdateInterval={1000}
      onLoadStart={() => { playbackMetric.current.loadStartAt = Date.now(); }}
      onLoad={value => {
        playbackMetric.current.loadedAt = Date.now();
        lastDuration.current = Number(value.duration) || 0;
        const resume = resumePosition.current;
        if (resume > 3 && resume < lastDuration.current - 3) videoRef.current?.seek(resume);
        resumePosition.current = 0;
      }}
      onProgress={value => {
        const seconds = Number(value.currentTime) || 0;
        lastPosition.current = seconds;
        save(seconds);
      }}
      onReadyForDisplay={() => {
        const metric = playbackMetric.current;
        if (!metric.logged && metric.startedAt > 0 && metric.preparedAt >= metric.startedAt) {
          metric.logged = true;
          const now = Date.now();
          const startDelay = metric.loadStartAt ? metric.loadStartAt - metric.preparedAt : -1;
          const loadDelay = metric.loadedAt ? metric.loadedAt - (metric.loadStartAt || metric.preparedAt) : -1;
          const frameDelay = metric.loadedAt ? now - metric.loadedAt : -1;
          console.info(`[hongguo-perf] feed mode=${metric.mode} prepare=${metric.preparedAt - metric.startedAt}ms start=${startDelay}ms load=${loadDelay}ms frame=${frameDelay}ms total=${now - metric.startedAt}ms`);
        }
        setReady(true); setBuffering(false); preloadGate.current.frameReady();
      }}
      onBuffer={value => {
        const waiting = Boolean(value.isBuffering);
        setBuffering(waiting);
        preloadGate.current.buffer(waiting);
      }}
      onError={() => {
        preloadGate.current.reset();
        if (file.mode === 'cache') {
          if (cacheRetrying.current) return;
          cacheRetrying.current = true;
          setFile(null); setReady(false); setStage('重试片源');
          media.invalidateCachedVideo(file.vid).then(() => setAttempt(value => value + 1))
            .catch(() => { setError('缓存视频播放失败，请在缓存管理中清理后重试'); });
        } else if (file.mode === 'stream' && !wholeFile) {
          file.discardSource?.();
          fallbackSource.current = file.playbackSource;
          setWholeFile(true); setStage('切换整集播放');
        } else { setError('本地视频播放失败，请重试'); setPaused(true); }
      }} />}
    {(!ready || !active) && series.cover ? <Image source={{ uri: series.cover }} resizeMode="cover" style={StyleSheet.absoluteFill} /> : null}
    <Pressable accessibilityRole="button" accessibilityLabel={paused ? '继续播放' : '暂停播放'}
      onPress={() => { if (!scrolling && file && ready && !error) setPaused(value => !value); }}
      style={StyleSheet.absoluteFill} />
    {active && paused && ready && !error && <View pointerEvents="none" style={styles.centerIcon}>
      <Icon name="play" size={34} color="#fff" />
    </View>}
    {active && !openingError && !error && (!ready || buffering) && <View pointerEvents="none" style={[styles.loading, { height }]}>
      <View style={styles.loadingBox}>
        <ActivityIndicator size="large" color="#fff" />
        <Text style={styles.loadingText}>{!ready ? `${stage}${percent ? ` ${percent}%` : ''}` : '正在缓冲…'}</Text>
      </View>
    </View>}
    {active && (openingError || error) ? <View style={[styles.loading, { height }]}>
      <View style={styles.errorBox}>
        <Text style={styles.errorText} numberOfLines={3}>{openingError || error}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="重试播放" onPress={retry} style={styles.retry}>
          <Text style={styles.retryText}>重试播放</Text>
        </Pressable>
      </View>
    </View> : null}
    {active && ready && !error && <Pressable accessibilityRole="button" accessibilityLabel={muted ? '开启声音' : '静音'}
      accessibilityState={{ selected: !muted }} onPress={() => setMuted(value => !value)} style={styles.soundButton}>
      <Text style={styles.fullText}>{muted ? '开启声音' : '静音'}</Text>
    </Pressable>}
    {active && ready && !error && <Pressable accessibilityRole="button" accessibilityLabel="进入完整播放器"
      onPress={openFull} style={styles.fullButton}><Text style={styles.fullText}>第 {episodeIndex + 1} 集 · 完整播放 ›</Text></Pressable>}
  </View>;
}

const styles = StyleSheet.create({
  centerIcon: { position: 'absolute', alignSelf: 'center', top: '43%', width: 68, height: 68,
    borderRadius: 34, backgroundColor: '#0009', justifyContent: 'center', alignItems: 'center' },
  loading: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 30 },
  loadingBox: { minWidth: 150, maxWidth: '86%', backgroundColor: '#000b', alignItems: 'center',
    borderRadius: 16, paddingHorizontal: 20, paddingVertical: 18 },
  loadingText: { color: '#fff', fontWeight: '700', fontSize: 13, marginTop: 10, textAlign: 'center' },
  errorBox: { maxWidth: '92%', backgroundColor: '#1f1515ee', borderRadius: 14, padding: 18, alignItems: 'center' },
  errorText: { color: '#fff', fontSize: 13, textAlign: 'center', marginBottom: 12 },
  retry: { backgroundColor: '#cf4925', borderRadius: 22, minHeight: 42, justifyContent: 'center', paddingHorizontal: 18 },
  retryText: { color: '#fff', fontWeight: '800' },
  soundButton: { position: 'absolute', top: 10, right: 14, minHeight: 44, borderRadius: 22, paddingHorizontal: 14, backgroundColor: '#0009', justifyContent: 'center' },
  fullButton: { position: 'absolute', top: 10, left: 16, minHeight: 44, borderRadius: 18,
    paddingHorizontal: 12, backgroundColor: '#0009', justifyContent: 'center' },
  fullText: { color: '#fff', fontSize: 12, fontWeight: '700' },
});
