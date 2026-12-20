import React, { useCallback, useMemo, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import Slider from '@react-native-community/slider';
import media from '../packages/hongguo-media/react-native';
import { CACHE_ID } from '../packages/hongguo-media/src/download-quality';
import Video from './CodecVideo';
import { store } from './state/storage';
import { Action, colors, Page, Status } from './ui';

const time = n => Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0');

export default function CachedEpisode({ navigation, route }) {
  const { cacheId, title, resume } = route.params;
  const player = useRef(null);
  const focused = useIsFocused();
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(true);
  const [duration, setDuration] = useState(0);
  const [position, setPosition] = useState(0);
  const [preview, setPreview] = useState(null);
  const last = useRef({ seconds: 0, duration: 0 });
  const saved = useMemo(() => store.getHistory().find(item => item.vid === cacheId.split('-')[0]), [cacheId]);
  const source = useMemo(() => file ? { uri: file.uri } : null, [file]);
  useFocusEffect(useCallback(() => {
    let live = true, lease;
    setError(''); setFile(null);
    const fail = () => { if (live) setError('这份缓存已不可用，请返回缓存管理检查'); };
    if (!CACHE_ID.test(cacheId)) fail();
    else media.getCachedVideo(cacheId, { waitPending: false }).then(value => {
      if (!value) return fail();
      if (!live) return value.dispose();
      lease = value;
      setFile(value);
    }).catch(fail);
    const background = AppState.addEventListener('change', state => { if (state !== 'active') setPaused(true); });
    return () => {
      live = false;
      background.remove();
      lease?.dispose().catch(() => {});
      const progress = last.current;
      if (saved && progress.seconds > 0 && store.getProgress(saved.series_id)?.vid === saved.vid) {
        try { store.updateProgress({ ...saved, position_sec: progress.seconds, duration_sec: progress.duration }); }
        catch (_) { /* A full device must still allow the user to leave the player. */ }
      }
    };
  }, [cacheId, saved]));
  const seek = seconds => {
    player.current?.seek(seconds); setPreview(null); setPosition(seconds);
    last.current.seconds = seconds;
  };
  const toggle = () => {
    if (duration && position >= duration) { seek(0); setPaused(false); }
    else setPaused(value => !value);
  };
  return <Page navigation={navigation} title="本机播放" back scroll={false}>
    <View style={css.root}>
      <Text numberOfLines={2} style={css.title}>{title}</Text>
      <Text style={css.note}>{resume ? '在线目录暂不可用，正在播放本机缓存' : '仅播放此文件，不消耗网络流量'}</Text>
      {error ? <Status error={error} /> : !source ? <Status loading /> : <>
        <Pressable accessibilityRole="button" accessibilityLabel={paused ? '继续播放' : '暂停播放'} style={css.video} onPress={toggle}>
          <Video ref={player} source={source} codec={file.codec} style={StyleSheet.absoluteFill} resizeMode="contain"
            paused={paused || !focused} muted={muted} volume={muted ? 0 : 1} progressUpdateInterval={500}
            onLoad={({ duration: length }) => {
              if (!(length > 0)) return;
              setDuration(length); last.current.duration = length;
              if (saved?.position_sec > 3 && saved.position_sec < length - 3) seek(saved.position_sec);
            }}
            onProgress={({ currentTime }) => {
              if (!Number.isFinite(currentTime)) return;
              last.current.seconds = currentTime;
              setPosition(currentTime);
            }}
            onEnd={() => { setPosition(duration); last.current.seconds = duration; setPaused(true); }}
            onError={() => setError('缓存视频无法播放，请返回检查或在线重试')} />
        </Pressable>
        <View style={css.row}>
          <Text style={css.clock}>{time(preview ?? position)}</Text>
          <Slider style={css.slider} minimumValue={0} maximumValue={duration || 1} value={preview ?? position}
            disabled={!duration} minimumTrackTintColor={colors.accent} accessibilityLabel="调整播放进度"
            onValueChange={setPreview} onSlidingComplete={seek} />
          <Text style={css.clock}>{time(duration)}</Text>
        </View>
        <View style={css.row}>
          <Action label={paused ? '继续播放' : '暂停'} active onPress={toggle} />
          <Action label={muted ? '开启声音' : '静音'} onPress={() => setMuted(value => !value)} />
          <Action label="从头播放" disabled={!duration} onPress={() => { seek(0); setPaused(false); }} />
        </View>
      </>}
    </View>
  </Page>;
}
const css = StyleSheet.create({
  root: { flex: 1, padding: 16 },
  title: { color: colors.text, fontWeight: '700', fontSize: 18 },
  note: { color: colors.muted, fontSize: 13, marginTop: 6, marginBottom: 16 },
  video: { flex: 1, backgroundColor: '#000', borderRadius: 16, overflow: 'hidden' },
  slider: { flex: 1, marginHorizontal: 12 },
  clock: { color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginTop: 12, flexWrap: 'wrap' },
});
