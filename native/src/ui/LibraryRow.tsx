// Extracted from library.tsx for independent unit testing (issue #436).
// The AnimatedPressable is the unconditional outer container so DragHandle's
// native node stays at a stable position throughout a drag gesture.
import React, { type ReactNode, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { Manifestation } from "@/lib/library/model";
import { displayTitle } from "@/lib/script";
import { colors, radius, space } from "../theme";
import { DragHandle as DefaultDragHandle } from "./DragHandle";
import { lt, coverColor } from "./libraryTokens";

// AnimatedPressable covers the full padded row surface.
const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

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
  isDragged: boolean;
  isPlaying: boolean;
  isPaused: boolean;
  isInsertTarget: boolean;
  dragOffset: Animated.Value;
  /** Row's current position in the list; used by the internal PanResponder. */
  index: number;
  /** Called when the user starts dragging this row. */
  onDragGrant: (index: number) => void;
  /** Called on each drag move with the current dy offset. */
  onDragMove: (dy: number, index: number) => void;
  /** Called when the user releases the drag; latestDy is the final accumulated offset. */
  onDragRelease: (latestDy: number, index: number) => void;
  /** Called when the gesture responder is terminated mid-drag. */
  onDragTerminate: () => void;
  onPress: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  rowRef?: ((r: React.ComponentRef<typeof Pressable> | null) => void) | null;
  /** Injected in tests to track mount/unmount lifecycle. Defaults to DragHandle. */
  DragHandleComponent?: typeof DefaultDragHandle;
  /**
   * Optional external drag handle node (used by react-native-sortables in PR 549).
   * When provided it replaces the internal PanResponder-based DragHandle.
   */
  dragHandle?: ReactNode;
};

export function LibraryRow({
  m,
  isDragged,
  isPlaying,
  isPaused,
  isInsertTarget,
  dragOffset,
  index,
  onDragGrant,
  onDragMove,
  onDragRelease,
  onDragTerminate,
  onPress,
  onMoveUp,
  onMoveDown,
  rowRef,
  DragHandleComponent = DefaultDragHandle,
  dragHandle,
}: LibraryRowProps) {
  const indexRef = useRef(index);
  const latestDyRef = useRef(0);
  const justDraggedRef = useRef(false);
  const cbRef = useRef({ onDragGrant, onDragMove, onDragRelease, onDragTerminate });
  indexRef.current = index;
  cbRef.current = { onDragGrant, onDragMove, onDragRelease, onDragTerminate };

  const [panResponder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        latestDyRef.current = 0;
        justDraggedRef.current = true;
        cbRef.current.onDragGrant(indexRef.current);
      },
      onPanResponderMove: (_, gesture) => {
        latestDyRef.current = gesture.dy;
        cbRef.current.onDragMove(gesture.dy, indexRef.current);
      },
      onPanResponderRelease: () => {
        const dy = latestDyRef.current;
        latestDyRef.current = 0;
        cbRef.current.onDragRelease(dy, indexRef.current);
        setTimeout(() => { justDraggedRef.current = false; }, 0);
      },
      onPanResponderTerminate: () => {
        latestDyRef.current = 0;
        justDraggedRef.current = false;
        cbRef.current.onDragTerminate();
      },
    }),
  );

  return (
    <View style={[s.rowWrap, isInsertTarget && s.insertTarget]}>
      <AnimatedPressable
        ref={rowRef}
        style={[
          s.row,
          isPlaying && !isDragged && s.rowPlaying,
          isDragged && s.rowLifted,
          isDragged ? { transform: [{ translateY: dragOffset }] } : undefined,
        ]}
        onPress={() => { if (justDraggedRef.current) return; onPress(); }}
        disabled={isDragged}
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
            {dragHandle !== undefined
              ? dragHandle
              : <DragHandleComponent panHandlers={panResponder.panHandlers} />}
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
      </AnimatedPressable>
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
  rowLifted: {
    borderColor: lt.violet,
    opacity: 0.9,
    elevation: 8,
    shadowColor: lt.violet,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 10,
  },
  insertTarget: { borderTopWidth: 2, borderTopColor: lt.violet },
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
  // kept for compatibility with old colors references in tests
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
  dotGlow: { shadowColor: colors.accent, shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0.9, shadowRadius: 6, elevation: 4 },
});
