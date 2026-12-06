// Extracted from library.tsx for independent unit testing (issue #436).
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
import { colors, radius, space } from "../theme";
import { lt, coverColor } from "./libraryTokens";

function itemMeta(m: Manifestation): string {
  const dur = m.durationMinutes ? `${m.durationMinutes} min` : `${m.lines.length} lines`;
  const date = new Date(m.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "2-digit" });
  return `${m.hasAudio ? m.voiceName : "no audio"} · ${dur} · ${date}`;
}

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduced);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
    return () => sub.remove();
  }, []);
  return reduced;
}

function PlayingWave({ paused }: { paused: boolean }) {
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
  return (
    <Animated.View accessible={false} style={[s.waveRow, { opacity }]}>
      <View style={[s.waveBar, { height: 8 }]} />
      <View style={[s.waveBar, { height: 14 }]} />
      <View style={[s.waveBar, { height: 10 }]} />
    </Animated.View>
  );
}

/** Colour-coded square tile with a monogram initial and optional wave overlay. */
function CoverTile({ m, isPlaying }: { m: Manifestation; isPlaying: boolean }) {
  const bg = coverColor(m.id);
  const initial = (m.title || "N").charAt(0).toUpperCase();
  return (
    <View style={[s.tile, { backgroundColor: bg }, isPlaying && s.tilePlaying]} testID="cover-tile">
      <Text style={s.tileInitial} accessible={false}>{initial}</Text>
      {isPlaying && (
        <View style={s.waveOverlay}>
          <PlayingWave paused={false} />
        </View>
      )}
    </View>
  );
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
    <View style={s.rowWrap}>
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
          <View style={s.handleSlot} testID="drag-handle">
            {dragHandle}
          </View>
          <CoverTile m={m} isPlaying={isPlaying && !isPaused} />
          <View style={s.rowText}>
            <Text style={s.title} numberOfLines={1}>{displayTitle(m.title)}</Text>
            <Text style={s.meta} numberOfLines={1}>{itemMeta(m)}</Text>
          </View>
          {isPlaying && isPaused && (
            <View style={s.pausedDot} testID="paused-dot" />
          )}
        </View>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  rowWrap: { borderRadius: radius.md },
  row: {
    paddingVertical: space.md,
    paddingHorizontal: space.sm,
    borderWidth: 1,
    borderColor: lt.border,
    borderRadius: radius.md,
    backgroundColor: lt.nightRaised,
  },
  rowPlaying: { borderColor: lt.violet, borderWidth: 2 },
  rowInner: { flexDirection: "row", alignItems: "center", gap: space.sm },
  handleSlot: { width: 32, alignItems: "center" },
  tile: {
    width: 48,
    height: 48,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    flexShrink: 0,
  },
  tilePlaying: {
    shadowColor: lt.violet,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 8,
    elevation: 4,
  },
  tileInitial: { color: 'rgba(255,255,255,0.9)', fontSize: 20, fontWeight: '700' },
  waveOverlay: {
    position: "absolute",
    bottom: 4,
    left: 0,
    right: 0,
    alignItems: "center",
  },
  waveRow: { flexDirection: "row", alignItems: "flex-end", gap: 2 },
  waveBar: { width: 3, borderRadius: 2, backgroundColor: lt.text },
  rowText: { flex: 1, gap: 3 },
  title: { color: lt.text, fontSize: 15, fontWeight: "600", lineHeight: 20 },
  meta: { color: lt.muted, fontSize: 12, lineHeight: 16 },
  pausedDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: lt.violet,
    opacity: 0.7,
  },
  // kept for compatibility with colors references in tests
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
  dotGlow: { shadowColor: colors.accent, shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0.9, shadowRadius: 6, elevation: 4 },
});
