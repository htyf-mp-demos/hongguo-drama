import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import media from '../packages/hongguo-media/react-native';
import { cachedRoute } from './state/cached-episode';
import { Action, colors, Icon, Page, SkeletonBlock, SkeletonPulse, Status } from './ui';

const formatSize = bytes => `${(Math.max(0, Number(bytes) || 0) / 1048576).toFixed(1)} MB`;

function SkeletonCache() {
  return <SkeletonPulse label="正在读取视频缓存">
    <View style={sheet.summary}>
      <SkeletonBlock style={sheet.skeletonTotal} />
      <SkeletonBlock style={sheet.skeletonCaption} />
      <SkeletonBlock style={sheet.skeletonDescription} />
      <SkeletonBlock style={sheet.skeletonDescriptionShort} />
    </View>
    <SkeletonBlock style={sheet.skeletonHeading} />
    <View style={sheet.row}>{[0, 1, 2].map(index => <SkeletonBlock key={index} style={sheet.skeletonCapacity} />)}</View>
    <SkeletonBlock style={sheet.skeletonHeading} />
    {[0, 1].map(index => <View key={index} style={sheet.item}>
      <View style={sheet.itemCopy}>
        <SkeletonBlock style={sheet.skeletonItemTitle} />
        <SkeletonBlock style={sheet.skeletonItemMeta} />
      </View>
    </View>)}
  </SkeletonPulse>;
}

export default function CacheManager({ navigation }) {
  const [cache, setCache] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const refresh = useCallback(async () => {
    try { setCache(await media.getVideoCacheInfo()); setError(''); }
    catch (cause) { setError(cause?.message || '读取缓存失败'); }
  }, []);
  useFocusEffect(useCallback(() => {
    setConfirmClear(false);
    refresh();
  }, [refresh]));
  useEffect(() => {
    if (!confirmClear) return undefined;
    const timer = setTimeout(() => setConfirmClear(false), 5000);
    return () => clearTimeout(timer);
  }, [confirmClear]);
  const change = async operation => {
    if (busyRef.current) return;
    busyRef.current = true;
    setConfirmClear(false);
    setBusy(true); setError('');
    try { await operation(); }
    catch (cause) { setError(cause?.message || '缓存操作失败'); }
    finally {
      try { setCache(await media.getVideoCacheInfo()); }
      catch (cause) { setError(cause?.message || '读取缓存失败'); }
      busyRef.current = false;
      setBusy(false);
    }
  };
  const clear = () => {
    if (busyRef.current) return;
    if (!confirmClear) { setConfirmClear(true); return; }
    setConfirmClear(false);
    change(async () => {
      const result = await media.clearVideoCache();
      if (result.remaining) throw new Error('播放中的视频暂不能清理，退出播放后再试');
    });
  };
  return <Page navigation={navigation} title="缓存管理" back scroll={false}>
    <FlatList style={sheet.list} data={cache?.entries || []} keyExtractor={entry => entry.vid}
      contentContainerStyle={sheet.content} initialNumToRender={10} maxToRenderPerBatch={8} windowSize={5}
      ListHeaderComponent={!cache ? error ? <Status error={error} retry={refresh} /> : <SkeletonCache /> : <><View style={sheet.summary}>
      <Text style={sheet.total}>{cache ? formatSize(cache.usedBytes) : '—'}</Text>
      <Text style={sheet.caption}>已缓存 · 上限 {cache ? formatSize(cache.limitBytes) : '—'}</Text>
      <Text style={sheet.description}>点按剧集即可离线播放。达到容量上限时自动清理较久未看的剧集。</Text>
    </View>
    <Text style={sheet.heading}>缓存容量</Text>
    <View style={sheet.row}>{media.VIDEO_CACHE_LIMITS.map(bytes =>
      <Action key={bytes} label={`${bytes / 1048576} MB`} active={cache?.limitBytes === bytes}
        disabled={busy} onPress={() => change(() => media.setVideoCacheLimit(bytes))} />)}</View>
    <View style={sheet.titleRow}>
      <Text style={sheet.heading}>已缓存视频 {cache?.entries.length || 0}</Text>
      <Pressable accessibilityRole="button" disabled={busy || !cache?.entries.length} onPress={clear}>
        <Text style={[sheet.clear, (busy || !cache?.entries.length) && sheet.disabled]}>
          {confirmClear ? '再次点击确认清空' : '清空缓存'}</Text>
      </Pressable>
    </View>
    <Status error={error} retry={refresh} />
    {cache && !cache.entries.length && <Text style={sheet.empty}>暂无缓存视频</Text>}
    </>}
      renderItem={({ item: entry }) => <View style={sheet.item}>
      <Pressable accessibilityRole="button" accessibilityLabel={`播放缓存 ${entry.label || entry.vid}`} disabled={busy}
        style={sheet.play} onPress={() => {
          const route = cachedRoute(entry);
          navigation.push(route.name, route.params);
        }}>
        <Icon name="play" size={18} color={colors.accentAction} />
        <View style={sheet.itemCopy}>
        <Text style={sheet.itemTitle} numberOfLines={1}>{entry.label || `视频 ${entry.vid.split('-')[0]}`}{entry.vid.includes('-') ? ` · ≥${entry.vid.split('-')[1]}` : ''}</Text>
        <Text style={sheet.itemMeta}>{formatSize(entry.size)}{entry.playing ? ' · 正在播放' : ''}</Text>
        </View>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={`删除${entry.label || entry.vid}缓存`}
        disabled={busy || entry.playing} onPress={() => change(() => media.removeCachedVideo(entry.vid))}>
        <Text style={[sheet.remove, (busy || entry.playing) && sheet.disabled]}>删除</Text>
      </Pressable>
    </View>} />
  </Page>;
}

const sheet = StyleSheet.create({
  list: { flex: 1 },
  content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32 },
  summary: { padding: 20, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  total: { color: colors.text, fontSize: 29, fontWeight: '800' },
  caption: { color: colors.muted, fontSize: 13, marginTop: 4 },
  description: { color: colors.textSecondary, fontSize: 13, lineHeight: 20, marginTop: 14 },
  heading: { color: colors.text, fontSize: 17, fontWeight: '800', marginTop: 25, marginBottom: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap' },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  clear: { color: colors.accentText, fontSize: 13, fontWeight: '700', paddingVertical: 12 },
  disabled: { opacity: 0.4 },
  empty: { color: colors.muted, paddingVertical: 26, textAlign: 'center' },
  item: { backgroundColor: colors.surface, borderRadius: 12, borderWidth: 1, borderColor: colors.border,
    padding: 14, marginBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 12 },
  play: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  itemCopy: { flex: 1 },
  itemTitle: { color: colors.text, fontSize: 14, fontWeight: '700' },
  itemMeta: { color: colors.muted, fontSize: 12, marginTop: 5 },
  remove: { color: colors.accentText, fontWeight: '700', padding: 8 },
  skeletonTotal: { width: 110, height: 29 },
  skeletonCaption: { width: 160, height: 13, marginTop: 9 },
  skeletonDescription: { width: '100%', height: 13, marginTop: 20 },
  skeletonDescriptionShort: { width: '72%', height: 13, marginTop: 7 },
  skeletonHeading: { width: 110, height: 20, marginTop: 28, marginBottom: 14 },
  skeletonCapacity: { width: 82, height: 44, borderRadius: 22, marginRight: 8 },
  skeletonItemTitle: { width: '66%', height: 16 },
  skeletonItemMeta: { width: '38%', height: 12, marginTop: 9 },
});
