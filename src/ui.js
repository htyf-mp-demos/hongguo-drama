import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Image, Pressable, ScrollView, StatusBar, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import jssdk from '@htyf-mp/js-sdk';
import { normalizeCapsule, titleWidthForCapsule } from './state/capsule';
import { goBack } from './state/navigation';

export const colors = {
  background: '#faf9f7', surface: '#fffefd', border: '#eae6e1',
  text: '#242220', textSecondary: '#5d5854', muted: '#716c68',
  accent: '#e95b32', accentAction: '#cf4925', accentText: '#b74120',
  accentSoft: '#fff0e8', onAccent: '#ffffff',
  chip: '#f0ede9', error: '#ad342e', errorSoft: '#fff0ec',
  dark: '#0c0d10', darkSurface: '#1b1c20', darkElevated: '#2c2e33',
  darkBorder: '#22242a', darkTrack: '#565960', darkMuted: '#b6b8be',
};

export function Icon({ name, size = 22, color = colors.text, fill = 'none' }) {
  const line = { stroke: color, strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', fill };
  let shape;
  switch (name) {
    case 'home': shape = <><Path d="m3 10 9-7 9 7v10H3z" {...line}/><Path d="M9 20v-7h6v7" {...line}/></>; break;
    case 'grid': shape = <><Rect x="3" y="3" width="7" height="7" rx="1.5" {...line}/><Rect x="14" y="3" width="7" height="7" rx="1.5" {...line}/><Rect x="3" y="14" width="7" height="7" rx="1.5" {...line}/><Rect x="14" y="14" width="7" height="7" rx="1.5" {...line}/></>; break;
    case 'star': shape = <Path d="m12 2 3.1 6.3 7 .9-5.1 5 .9 7-5.9-3.2-5.9 3.2.9-7-5.1-5 7-.9z" {...line}/>; break;
    case 'user': shape = <><Circle cx="12" cy="8" r="4" {...line}/><Path d="M4 21c.6-4 3.3-6 8-6s7.4 2 8 6" {...line}/></>; break;
    case 'search': shape = <><Circle cx="10.5" cy="10.5" r="6.5" {...line}/><Path d="m16 16 5 5" {...line}/></>; break;
    case 'back': shape = <Path d="m15 4-8 8 8 8" {...line}/>; break;
    case 'next': shape = <Path d="m9 4 8 8-8 8" {...line}/>; break;
    case 'play': shape = <Path d="M8 5v14l11-7z" {...line} fill={color}/>; break;
    case 'pause': shape = <><Rect x="6" y="4" width="4" height="16" rx="1" fill={color}/><Rect x="14" y="4" width="4" height="16" rx="1" fill={color}/></>; break;
    case 'heart': shape = <Path d="M20.8 4.6a5.3 5.3 0 0 0-7.5 0L12 5.9l-1.3-1.3a5.3 5.3 0 0 0-7.5 7.5L12 21l8.8-8.9a5.3 5.3 0 0 0 0-7.5z" {...line}/>; break;
    case 'comment': shape = <Path d="M4 4h16v12H9l-5 4z" {...line}/>; break;
    case 'clock': shape = <><Circle cx="12" cy="12" r="9" {...line}/><Path d="M12 7v5l3.5 2" {...line}/></>; break;
    case 'expand': shape = <Path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5" {...line}/>; break;
    case 'list': shape = <Path d="M4 7h16M4 12h16M4 17h16" {...line}/>; break;
    case 'more': shape = <><Circle cx="5" cy="12" r="1.6" fill={color}/><Circle cx="12" cy="12" r="1.6" fill={color}/><Circle cx="19" cy="12" r="1.6" fill={color}/></>; break;
    default: shape = <Circle cx="12" cy="12" r="8" {...line}/>;
  }
  return <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityElementsHidden>{shape}</Svg>;
}

export function Action({ label, onPress, active, disabled, style, subtle = false, dark = false }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: Boolean(active), disabled: Boolean(disabled) }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.action, subtle && styles.actionSubtle, dark && styles.actionDark,
      active && styles.actionActive, disabled && { opacity: 0.4 }, pressed && !disabled && styles.pressed, style]}>
    <Text style={[styles.actionText, dark && styles.actionTextDark, active && { color: colors.onAccent }]}>{label}</Text>
  </Pressable>;
}

export function Header({ title, navigation, back = false, right, large = false }) {
  const titleRef = useRef(null);
  const { width, height } = useWindowDimensions();
  const [limit, setLimit] = useState(null);
  const [rightInset, setRightInset] = useState(0);
  const recalc = useCallback(() => {
    const capsule = normalizeCapsule(jssdk.getMenuButtonBoundingClientRect?.());
    setRightInset(capsule && right ? Math.max(0, width - capsule.left + 8) : 0);
    if (!capsule || !titleRef.current) { setLimit(null); return; }
    titleRef.current.measureInWindow((x, y, w, h) => {
      const next = titleWidthForCapsule({ left: x, top: y, right: x + w, bottom: y + h }, capsule, w);
      setLimit(next < w ? next : null);
    });
  }, [width, Boolean(right)]);
  useEffect(() => { setLimit(null); const timer = setTimeout(recalc, 80); return () => clearTimeout(timer); }, [width, height, recalc]);
  useFocusEffect(useCallback(() => { const timer = setTimeout(recalc, 80); return () => clearTimeout(timer); }, [recalc]));
  return <View style={[styles.header, large && styles.headerLarge, rightInset > 0 && { paddingRight: rightInset }]}>
    {back && <Pressable accessibilityRole="button" accessibilityLabel="返回" onPress={() => goBack(navigation)} style={styles.headerBack}><Icon name="back" /></Pressable>}
    <View ref={titleRef} onLayout={() => { if (limit == null) recalc(); }} style={[styles.headerTitleWrap, limit != null && { maxWidth: limit }]}>
      <Text numberOfLines={1} ellipsizeMode="tail" style={[styles.headerTitle, large && styles.headerTitleLarge]}>{title}</Text>
    </View>
    {right ? <View style={{ marginLeft: 'auto' }}>{right}</View> : null}
  </View>;
}

const TABS = [
  ['Home', '首页', 'home'], ['Catalog', '剧场', 'grid'],
  ['Actors', '剧星', 'star'], ['My', '我的', 'user'],
];
export function Tabs({ active, onTabPress, dark = false }) {
  return <View style={[styles.tabs, dark && styles.tabsDark]}>{TABS.map(([route, label, icon]) =>
    <Pressable key={route} accessibilityRole="tab" accessibilityState={{ selected: active === route }}
      onPress={() => onTabPress(route)} style={({ pressed }) => [styles.tab, pressed && styles.pressed]}>
      <Icon name={icon} size={22} color={active === route ? colors.accent : dark ? colors.darkMuted : colors.muted} fill={active === route && icon === 'star' ? colors.accent : 'none'} />
      <Text style={[styles.tabText, dark && styles.tabTextDark, active === route && (dark ? styles.tabTextActiveDark : styles.tabTextActive)]}>{label}</Text>
    </Pressable>)}</View>;
}

export function Page({ navigation, title, active, onTabPress, back, right, children, scroll = true, large = false }) {
  useFocusEffect(useCallback(() => {
    if (!active) StatusBar.setBarStyle('dark-content', true);
  }, [active]));
  return <SafeAreaView style={styles.page}>
    <Header title={title} navigation={navigation} back={back} right={right} large={large} />
    {scroll ? <ScrollView style={styles.content} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.contentPad}>{children}</ScrollView>
      : <View style={styles.content}>{children}</View>}
    {active && <Tabs active={active} onTabPress={onTabPress} />}
  </SafeAreaView>;
}

export function Status({ loading, error, empty, retry }) {
  if (loading) return <Text style={styles.status}>正在加载…</Text>;
  if (error) return <View style={styles.statusWrap}><Text accessibilityRole="alert" style={styles.error}>{error}</Text>
    {retry && <Action label="重新加载" active onPress={retry} />}</View>;
  if (empty) return <Text style={styles.status}>{empty}</Text>;
  return null;
}

export function DramaCard({ item, rank, onPress, compact = false, progress, busy = false, disabled = false, style }) {
  const [failedCover, setFailedCover] = useState(null);
  const count = item.episode_count || item.total;
  const watchedPercent = progress?.duration_sec > 0
    ? Math.max(0, Math.min(100, Math.round((progress.position_sec || 0) * 100 / progress.duration_sec))) : 0;
  return <Pressable accessibilityRole="button" accessibilityLabel={`${progress ? '继续播放' : '查看'}${item.series_title || '短剧'}`}
    disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.card, compact && styles.compactCard, style, pressed && styles.pressed]}>
    <View style={styles.posterWrap}>
      {item.cover && failedCover !== item.cover ? <Image source={{ uri: item.cover }} onError={() => setFailedCover(item.cover)} style={styles.poster} resizeMode="cover" />
        : <View style={[styles.poster, styles.posterEmpty]}><Text style={styles.posterEmptyText} numberOfLines={3}>{item.series_title || '红果短剧'}</Text></View>}
      {!!rank && <View style={[styles.rankBadge, rank <= 3 && styles.rankLead]}><Text style={styles.rankText}>{rank}</Text></View>}
      {count ? <View style={styles.episodeBadge}><Text style={styles.episodeBadgeText}>{item.completion_status === 'completed' ? '全' : ''}{count}集</Text></View> : null}
      {progress && <View style={styles.historyBadge}><Text style={styles.historyBadgeText}>看到第 {progress.episode_index || 1} 集</Text></View>}
      {watchedPercent > 0 && <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${watchedPercent}%` }]} /></View>}
      {busy && <View style={styles.posterBusy}><Text style={styles.posterBusyText}>正在打开…</Text></View>}
    </View>
    <Text numberOfLines={2} style={[styles.cardTitle, compact && styles.compactTitle]}>{item.series_title}</Text>
    {item.new_release && !compact ? <Text style={styles.cardDescription}>{item.released_today ? '今日上新' : 'App 新剧'}</Text> : null}
    {item.description && !compact ? <Text numberOfLines={1} style={styles.cardDescription}>{item.description}</Text> : null}
  </Pressable>;
}

export function SkeletonPulse({ children, label = '正在加载', style }) {
  const opacity = useRef(new Animated.Value(0.5)).current;
  useEffect(() => {
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(opacity, { toValue: 1, duration: 850, useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 0.5, duration: 850, useNativeDriver: true }),
    ]));
    animation.start();
    return () => animation.stop();
  }, [opacity]);
  return <Animated.View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={[{ opacity }, style]}>{children}</Animated.View>;
}

export function SkeletonBlock({ style, dark = false }) {
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[styles.skeletonBlock, dark && styles.skeletonBlockDark, style]} />;
}

export function SkeletonGrid({ compact = false, count = 6 }) {
  return <SkeletonPulse label="正在加载短剧"><View style={styles.grid}>{Array.from({ length: count }, (_, index) =>
    <View key={index} style={[styles.card, compact && styles.compactCard]}>
      <SkeletonBlock style={styles.poster} />
      <SkeletonBlock style={styles.skeletonLine} />
    </View>)}</View></SkeletonPulse>;
}

export function SkeletonFeed() {
  return <SkeletonPulse label="正在加载推荐视频" style={{ flex: 1 }}><View style={styles.skeletonFeed}>
    <SkeletonBlock dark style={styles.skeletonFeedFrame} />
    <View style={styles.skeletonFeedInfo}>
      <SkeletonBlock dark style={styles.skeletonFeedTitle} />
      <SkeletonBlock dark style={styles.skeletonFeedDescription} />
    </View>
  </View></SkeletonPulse>;
}

export function SkeletonActorRows({ count = 5 }) {
  return <SkeletonPulse label="正在加载演员"><View>{Array.from({ length: count }, (_, index) =>
    <View key={index} style={styles.skeletonActorRow}>
      <SkeletonBlock style={styles.skeletonAvatar} />
      <View style={styles.skeletonActorText}>
        <SkeletonBlock style={styles.skeletonActorName} />
        <SkeletonBlock style={styles.skeletonActorDescription} />
      </View>
    </View>)}</View></SkeletonPulse>;
}

export function SkeletonActorDetail() {
  return <SkeletonPulse label="正在加载演员详情"><View>
    <View style={styles.skeletonActorRow}>
      <SkeletonBlock style={styles.skeletonProfileAvatar} />
      <View style={styles.skeletonActorText}>
        <SkeletonBlock style={styles.skeletonActorName} />
        <SkeletonBlock style={styles.skeletonActorDescription} />
        <SkeletonBlock style={styles.skeletonActorDescription} />
      </View>
    </View>
    <SkeletonBlock style={styles.skeletonHeading} />
    <View style={styles.grid}>{Array.from({ length: 4 }, (_, index) =>
      <View key={index} style={styles.card}><SkeletonBlock style={styles.poster} /><SkeletonBlock style={styles.skeletonLine} /></View>)}</View>
  </View></SkeletonPulse>;
}

export function SkeletonDramaDetail() {
  return <SkeletonPulse label="正在加载短剧详情"><View>
    <SkeletonBlock style={styles.skeletonDescription} />
    <SkeletonBlock style={styles.skeletonDescriptionShort} />
    <SkeletonBlock style={styles.skeletonHeading} />
    <View style={styles.rowWrap}>{Array.from({ length: 5 }, (_, index) =>
      <SkeletonBlock key={index} style={styles.skeletonEpisode} />)}</View>
  </View></SkeletonPulse>;
}

export const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  header: { minHeight: 56, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.background },
  headerLarge: { minHeight: 62 },
  headerBack: { width: 44, height: 44, alignItems: 'flex-start', justifyContent: 'center' },
  headerTitleWrap: { flexShrink: 1, minWidth: 0 },
  headerTitle: { color: colors.text, fontSize: 19, fontWeight: '800' },
  headerTitleLarge: { fontSize: 26, letterSpacing: 0.4 },
  content: { flex: 1 }, contentPad: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32 },
  tabs: { height: 58, flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border, backgroundColor: colors.background },
  tabsDark: { borderColor: colors.darkBorder, backgroundColor: colors.dark },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3, minHeight: 48 },
  tabText: { color: colors.muted, fontWeight: '600', fontSize: 11 }, tabTextActive: { color: colors.accentText, fontWeight: '800' },
  tabTextDark: { color: colors.darkMuted }, tabTextActiveDark: { color: colors.onAccent, fontWeight: '800' },
  action: { minHeight: 44, minWidth: 44, paddingHorizontal: 14, borderRadius: 22, backgroundColor: colors.chip, alignItems: 'center', justifyContent: 'center', marginRight: 8, marginBottom: 8 },
  actionSubtle: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  actionDark: { backgroundColor: colors.darkElevated },
  actionActive: { backgroundColor: colors.accentAction }, actionText: { color: colors.text, fontSize: 13, fontWeight: '700' },
  actionTextDark: { color: '#fff' },
  pressed: { opacity: 0.72 },
  card: { width: '48%', marginBottom: 18 }, compactCard: { width: '31.5%' },
  posterWrap: { width: '100%', borderRadius: 10, overflow: 'hidden', backgroundColor: colors.chip },
  poster: { width: '100%', aspectRatio: 0.72 },
  posterEmpty: { backgroundColor: colors.border, alignItems: 'center', justifyContent: 'center' }, posterEmptyText: { color: colors.muted, fontWeight: '700', padding: 10, textAlign: 'center' },
  rankBadge: { position: 'absolute', top: 0, left: 0, backgroundColor: '#201b19c9', borderBottomRightRadius: 10, minWidth: 26, paddingVertical: 5, paddingHorizontal: 5 },
  rankLead: { backgroundColor: colors.accentAction },
  rankText: { color: '#fff', fontSize: 13, fontWeight: '900', textAlign: 'center' },
  episodeBadge: { position: 'absolute', right: 6, top: 6, backgroundColor: '#000a', paddingHorizontal: 6, paddingVertical: 3, borderRadius: 4 },
  episodeBadgeText: { color: '#fff', fontSize: 10, fontWeight: '700' },
  historyBadge: { position: 'absolute', left: 6, bottom: 10, backgroundColor: '#000b', paddingHorizontal: 7, paddingVertical: 4, borderRadius: 4 },
  historyBadgeText: { color: '#fff', fontSize: 10, fontWeight: '700' },
  progressTrack: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, backgroundColor: '#ffffff88' },
  progressFill: { height: 3, backgroundColor: colors.accent },
  posterBusy: { ...StyleSheet.absoluteFill, backgroundColor: '#0009', alignItems: 'center', justifyContent: 'center' },
  posterBusyText: { color: '#fff', fontWeight: '800', fontSize: 13 },
  cardTitle: { color: colors.text, fontWeight: '700', fontSize: 14, lineHeight: 20, marginTop: 8 },
  compactTitle: { fontSize: 13, lineHeight: 18 },
  cardDescription: { color: colors.muted, marginTop: 4, fontSize: 11 },
  skeletonLine: { height: 14, marginTop: 8, borderRadius: 4, backgroundColor: colors.chip },
  skeletonBlock: { backgroundColor: colors.chip, borderRadius: 6 },
  skeletonBlockDark: { backgroundColor: colors.darkElevated },
  skeletonFeed: { flex: 1, minHeight: 420, justifyContent: 'flex-end' },
  skeletonFeedFrame: { ...StyleSheet.absoluteFill, borderRadius: 0 },
  skeletonFeedInfo: { paddingHorizontal: 20, paddingBottom: 72 },
  skeletonFeedTitle: { width: '62%', height: 22, marginBottom: 12 },
  skeletonFeedDescription: { width: '84%', height: 14 },
  skeletonActorRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 18 },
  skeletonAvatar: { width: 58, height: 58, borderRadius: 29 },
  skeletonProfileAvatar: { width: 88, height: 88, borderRadius: 44 },
  skeletonActorText: { flex: 1, marginLeft: 14 },
  skeletonActorName: { width: '44%', height: 18, marginBottom: 10 },
  skeletonActorDescription: { width: '78%', height: 12, marginBottom: 8 },
  skeletonHeading: { width: '38%', height: 20, marginTop: 12, marginBottom: 16 },
  skeletonDescription: { width: '95%', height: 14, marginBottom: 10 },
  skeletonDescriptionShort: { width: '70%', height: 14, marginBottom: 12 },
  skeletonEpisode: { width: 54, height: 44, marginRight: 10, marginBottom: 10 },
  rowWrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }, grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  title: { color: colors.text, fontSize: 18, fontWeight: '800', marginBottom: 12 },
  paragraph: { color: colors.textSecondary, fontSize: 14, lineHeight: 22 },
  status: { color: colors.muted, textAlign: 'center', padding: 30 }, statusWrap: { alignItems: 'center', padding: 18, backgroundColor: colors.errorSoft, borderRadius: 16, marginVertical: 12 },
  error: { color: colors.error, marginBottom: 14, textAlign: 'center' },
});
