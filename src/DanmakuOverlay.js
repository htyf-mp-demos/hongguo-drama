import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { visibleDanmaku } from './danmaku-model';

export default function DanmakuOverlay({ items, position, playing, rate, width }) {
  const [clock, setClock] = useState(position);
  useEffect(() => {
    const start = Date.now();
    setClock(position);
    if (!playing) return undefined;
    const timer = setInterval(() => setClock(position + (Date.now() - start) * rate / 1000), 100);
    return () => clearInterval(timer);
  }, [position, playing, rate]);
  return <View pointerEvents="none" style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    {visibleDanmaku(items, clock, width).map(item => <Text key={item.key} numberOfLines={1}
      style={{ position: 'absolute', left: item.x, ...(item.bottom ? { bottom: 170 + item.lane * 26 } : { top: 100 + item.lane * 26 }),
        color: item.color, fontSize: 16, textShadowColor: '#000', textShadowRadius: 3, textShadowOffset: { width: 1, height: 1 } }}>{item.text}</Text>)}
  </View>;
}
