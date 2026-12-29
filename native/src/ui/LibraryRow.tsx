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
import { radius, space } from "../theme";
import { useTheme } from "../appearanceContext";
import { coverColor } from "./libraryTokens";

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
  // Bars sit on top of a coloured tile — white works in both dark and light themes.
  return (
    <Animated.View accessible={false} style={[s.waveRow, { opacity }]}>
      <View style={{ width: 3, height: 8, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.9)" }} />
      <View style={{ width: 3, height: 14, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.9)" }} />
      <View style={{ width: 3, height: 10, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.9)" }} />
    </Animated.View>
  );
}

/** Colour-coded square tile with a monogram initial and optional wave overlay. */
function CoverTile({ m, isPlaying }: { m: Manifestation; isPlaying: boolean }) {
  const { colors } = useTheme();
  const bg = coverColor(m.id);
  const initial = (m.title || "N").charAt(0).toUpperCase();
  return (
    <View style={[s.tile, { backgroundColor: bg }, isPlaying && { shadowColor: colors.violet, shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0.8, shadowRadius: 8, elevation: 4 }]} testID="cover-tile">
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
  /** Draws a trailing chevron that opens the recording; the row itself then plays (#829). */
  onOpen?: () => void;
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
  onOpen,
  onMoveUp,
  onMoveDown,
  rowRef,
  dragHandle,
}: LibraryRowProps) {
  const { colors } = useTheme();

  return (
    <View style={s.rowWrap}>
      <Pressable
        ref={rowRef}
        testID="library-item-row"
        style={[s.row, onOpen ? s.rowWithChevron : null, { borderColor: colors.border, backgroundColor: colors.nightRaised }, isPlaying && s.rowPlaying, isPlaying && onOpen ? s.rowPlayingWithChevron : null, isPlaying && { borderColor: colors.violet }]}
        onPress={onPress}
        accessibilityRole={onOpen && m.hasAudio ? "button" : "link"}
        accessibilityHint={
          !onOpen
            ? undefined
            : !m.hasAudio
              ? "Opens recording details"
              : isPaused
                ? "Resumes playback"
                : isPlaying
                  ? "Currently playing"
                  : "Plays the list from this recording"
        }
        accessibilityLabel={isPaused ? `${displayTitle(m.title)}, Paused` : isPlaying ? `${displayTitle(m.title)}, Playing` : displayTitle(m.title)}
        accessibilityState={{ selected: isPlaying && !isPaused }}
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
            <Text style={{ color: colors.text, fontSize: 15, fontWeight: "600", lineHeight: 20 }} numberOfLines={1}>{displayTitle(m.title)}</Text>
            <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 16 }} numberOfLines={1}>{itemMeta(m)}</Text>
          </View>
          {isPlaying && isPaused && (
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.violet, opacity: 0.7 }} testID="paused-dot" />
          )}
        </View>
      </Pressable>
      {onOpen && (
        // A sibling of the row, not a child, so VoiceOver reaches both controls.
        <Pressable style={s.openSlot} onPress={onOpen} accessibilityRole="button" accessibilityLabel="Open details" accessibilityHint={`Opens ${displayTitle(m.title)}`}>
          {/* Drawn, not typed: a text glyph changes size and weight with the system font. */}
          <View style={[s.chevron, { borderColor: colors.muted }]} />
        </Pressable>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  rowWrap: { borderRadius: radius.md, width: "100%" },
  row: { paddingVertical: space.md, paddingHorizontal: space.sm, borderWidth: 1, borderRadius: radius.md },
  rowInner: { flexDirection: "row", alignItems: "center", gap: space.sm },
  rowWithChevron: { paddingRight: 44 },
  // The wider border comes out of the padding, so a playing row stays the same size.
  rowPlaying: { borderWidth: 2, paddingVertical: space.md - 1, paddingHorizontal: space.sm - 1 },
  rowPlayingWithChevron: { paddingRight: 43 },
  openSlot: { position: "absolute", top: 0, bottom: 0, right: 0, width: 44, alignItems: "center", justifyContent: "center" },
  chevron: { width: 9, height: 9, borderTopWidth: 2, borderRightWidth: 2, transform: [{ rotate: "45deg" }] },
  handleSlot: { width: 32, alignItems: "center" },
  tile: { width: 48, height: 48, borderRadius: 10, alignItems: "center", justifyContent: "center", overflow: "hidden", flexShrink: 0 },
  tileInitial: { color: "rgba(255,255,255,0.9)", fontSize: 20, fontWeight: "700" },
  waveOverlay: { position: "absolute", bottom: 4, left: 0, right: 0, alignItems: "center" },
  waveRow: { flexDirection: "row", alignItems: "flex-end", gap: 2 },
  rowText: { flex: 1, gap: 3 },
});
