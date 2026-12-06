import React, { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { Manifestation } from "@/lib/library/model";
import { displayTitle } from "@/lib/script";
import { colors, radius, space, type as typeStyle } from "../theme";

const itemMeta = (m: Manifestation) =>
  `${m.lines.length} lines · ${m.hasAudio ? m.voiceName : "no recording"} · ${new Date(m.createdAt).toLocaleDateString()}`;

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduced);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
    return () => sub.remove();
  }, []);
  return reduced;
}

function PlayingDot({ paused }: { paused: boolean }) {
  const reducedMotion = useReducedMotion();
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (paused || reducedMotion) {
      Animated.timing(opacity, { toValue: paused ? 0.4 : 1, duration: 150, useNativeDriver: Platform.OS !== "web" }).start();
      return;
    }
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.35, duration: 900, useNativeDriver: Platform.OS !== "web" }),
        Animated.timing(opacity, { toValue: 1, duration: 900, useNativeDriver: Platform.OS !== "web" }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [paused, reducedMotion, opacity]);
  return <Animated.View accessible={false} style={[s.dot, !paused && !reducedMotion && s.dotGlow, { opacity }]} />;
}

export type LibraryRowProps = {
  m: Manifestation;
  isPlaying: boolean;
  isPaused: boolean;
  onPress: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  rowRef?: ((r: React.ComponentRef<typeof Pressable> | null) => void) | null;
  /** Rendered at the row's right edge. Pass Sortable.Handle-wrapped DragHandle on native. */
  dragHandle?: React.ReactNode;
};

export function LibraryRow({
  m,
  isPlaying,
  isPaused,
  onPress,
  onMoveUp,
  onMoveDown,
  rowRef,
  dragHandle,
}: LibraryRowProps) {
  return (
    <Pressable
      ref={rowRef}
      style={[s.row, isPlaying && s.rowPlaying]}
      onPress={onPress}
      accessibilityRole="link"
      accessibilityLabel={isPlaying ? `${displayTitle(m.title)}, Playing` : displayTitle(m.title)}
      accessibilityState={{ selected: isPlaying }}
      accessibilityActions={[
        { name: "moveUp", label: "Move up" },
        { name: "moveDown", label: "Move down" },
      ]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === "moveUp") onMoveUp();
        else if (e.nativeEvent.actionName === "moveDown") onMoveDown();
      }}
    >
      <View style={s.rowInner}>
        <View style={s.dotSlot}>
          {isPlaying && <PlayingDot paused={isPaused} />}
        </View>
        <View style={s.rowText}>
          <Text style={typeStyle.body}>{displayTitle(m.title)}</Text>
          <Text style={typeStyle.muted}>{itemMeta(m)}</Text>
        </View>
        {dragHandle}
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: { padding: space.md, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, backgroundColor: colors.card },
  rowPlaying: { borderColor: colors.accent, backgroundColor: "rgba(16, 93, 251, 0.12)" },
  rowInner: { flexDirection: "row", alignItems: "center" },
  dotSlot: { width: 20, paddingTop: 0, alignItems: "center" },
  rowText: { flex: 1, gap: 2 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
  dotGlow: { shadowColor: colors.accent, shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0.9, shadowRadius: 6, elevation: 4 },
});
