// Extracted from library.tsx for independent unit testing (issue #436).
// The AnimatedPressable is the unconditional outer container so DragHandle's
// native node stays at a stable position throughout a drag gesture.
import React, { useEffect, useRef, useState } from "react";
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
import { colors, radius, space, type as typeStyle } from "../theme";
import { DragHandle as DefaultDragHandle } from "./DragHandle";

// AnimatedPressable covers the full padded row surface.
// When isDragged is false the user can tap anywhere (dot slot, text, padding, border)
// to navigate. When isDragged is true the Pressable is disabled so touch events
// fall through to the PanResponder on DragHandle.
const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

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
  /**
   * Navigation href for the row element.
   * On React Native Web, Pressable with accessibilityRole="link" renders as <a>,
   * and this href lets the browser expose ctrl-click / copy-link. On native it is ignored.
   */
  href: string;
  onPress: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  rowRef?: ((r: React.ComponentRef<typeof Pressable> | null) => void) | null;
  /** Injected in tests to track mount/unmount lifecycle. Defaults to DragHandle. */
  DragHandleComponent?: typeof DefaultDragHandle;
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
  href,
  onPress,
  onMoveUp,
  onMoveDown,
  rowRef,
  DragHandleComponent = DefaultDragHandle,
}: LibraryRowProps) {
  // Stable refs — updated every render so the PanResponder closures always see
  // fresh values without being recreated (which would disrupt an in-flight gesture).
  const indexRef = useRef(index);
  const latestDyRef = useRef(0);
  const cbRef = useRef({ onDragGrant, onDragMove, onDragRelease, onDragTerminate });
  indexRef.current = index;
  cbRef.current = { onDragGrant, onDragMove, onDragRelease, onDragTerminate };

  // PanResponder created once per row component instance; never recreated on re-render.
  // The ref approach is the React Native idiomatic pattern for stable gesture responders.
  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        latestDyRef.current = 0;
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
      },
      onPanResponderTerminate: () => {
        latestDyRef.current = 0;
        cbRef.current.onDragTerminate();
      },
    }),
  ).current;

  // On RN Web, Pressable with accessibilityRole="link" renders as <a>; passing href
  // through (cast to bypass TS types) makes ctrl-click / copy-link work without
  // requiring an expo-router Link wrapper that would change the component tree.
  const webHref = { href } as object;

  return (
    <View style={[s.rowWrap, isInsertTarget && s.insertTarget]}>
      {/*
        AnimatedPressable is the unconditional outer container for the row.
        It covers the full padded surface (padding lives here), so every part
        of the row — dot slot, text, and padding/border area — triggers
        navigation on tap.

        DragHandle lives at a fixed position inside rowInner. Because the outer
        container type never changes when isDragged toggles (only `disabled` and
        `style` change), React Native never unmounts the DragHandle's native node.
        Before the fix, the outer toggled between AnimatedView and Link > Pressable,
        causing the node to unmount on every isDragged change, which terminated the
        active gesture responder and lost the user's intended reorder (issue #436).
      */}
      <AnimatedPressable
        ref={rowRef}
        {...webHref}
        style={[
          s.row,
          isPlaying && !isDragged && s.rowPlaying,
          isDragged && s.rowLifted,
          isDragged ? { transform: [{ translateY: dragOffset }] } : undefined,
        ]}
        onPress={onPress}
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
          <View style={s.dotSlot}>
            {isPlaying && <PlayingDot paused={isPaused} />}
          </View>
          <View style={s.rowText}>
            <Text style={typeStyle.body}>{displayTitle(m.title)}</Text>
            <Text style={typeStyle.muted}>{itemMeta(m)}</Text>
          </View>
          <DragHandleComponent panHandlers={panResponder.panHandlers} />
        </View>
      </AnimatedPressable>
    </View>
  );
}

const s = StyleSheet.create({
  rowWrap: { borderRadius: radius.md },
  row: { padding: space.md, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, backgroundColor: colors.card },
  rowPlaying: { borderColor: colors.accent, backgroundColor: "rgba(16, 93, 251, 0.12)" },
  rowLifted: { borderColor: colors.accent, opacity: 0.85, elevation: 8, shadowColor: "#000", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 8 },
  insertTarget: { borderTopWidth: 2, borderTopColor: colors.accent },
  rowInner: { flexDirection: "row", alignItems: "center" },
  dotSlot: { width: 20, paddingTop: 0, alignItems: "center" },
  rowText: { flex: 1, gap: 2 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
  dotGlow: { shadowColor: colors.accent, shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0.9, shadowRadius: 6, elevation: 4 },
});
