import React, { useMemo, useRef } from 'react';
import { Animated, KeyboardAvoidingView, Modal, PanResponder, Platform, Pressable, StyleSheet, View } from 'react-native';
import { colors } from './ui';

// Only the handle owns the drag. The content keeps native list scrolling,
// horizontal episode groups and slider gestures on both host platforms.
export default function PlayerSheet({ visible, height, onClose, children }) {
  const offset = useRef(new Animated.Value(0)).current;
  const close = useRef(onClose);
  close.current = onClose;
  const drag = useMemo(() => {
    const reset = () => Animated.spring(offset, { toValue: 0, useNativeDriver: true }).start();
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_, { dx, dy }) => dy > 5 && dy > Math.abs(dx),
      onPanResponderMove: (_, { dy }) => offset.setValue(Math.max(0, dy)),
      onPanResponderTerminate: reset,
      onPanResponderRelease: (_, { dy, vy }) => {
        if (dy > 80 || (dy > 18 && vy > 0.85)) close.current();
        else reset();
      },
    });
  }, [offset]);
  if (!visible) return null;
  return <Modal transparent visible animationType="slide" statusBarTranslucent onRequestClose={onClose}
    onShow={() => offset.setValue(0)} supportedOrientations={['portrait']}>
    <KeyboardAvoidingView style={sheet.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Pressable accessibilityRole="button" accessibilityLabel="收起面板" onPress={onClose} style={sheet.backdrop} />
      <Animated.View accessibilityViewIsModal style={[sheet.panel, { height, transform: [{ translateY: offset }] }]}>
        <View style={sheet.handle} {...drag.panHandlers}><View style={sheet.bar} /></View>
        {children}
      </Animated.View>
    </KeyboardAvoidingView>
  </Modal>;
}
const sheet = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: '#0009' },
  panel: { backgroundColor: colors.darkSurface, borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: 'hidden' },
  handle: { alignItems: 'center', justifyContent: 'center', height: 30 },
  bar: { width: 38, height: 4, borderRadius: 2, backgroundColor: colors.darkTrack },
});
