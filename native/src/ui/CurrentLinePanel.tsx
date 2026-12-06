import { useEffect, useRef } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import { colors, radius, space } from "../theme";
import type { LinePhase } from "@/lib/focusFrame";

export type { LinePhase };

type Props = {
  line: string;
  /** 0–1 fill fraction for the progress rail. Defaults to 0. */
  railFill?: number;
  /** Speaking / done-in-pause / next-line transition. Defaults to "speaking". */
  phase?: LinePhase;
  /** Skip all animations (accessibilityReduceMotion). */
  reducedMotion?: boolean;
};

/** Enlarged panel showing the script line currently being spoken, with a 3-state focus frame.
 *  States: speaking (rail fills), done (rail full, text 60%, dot pulses), next (text fades in). */
export function CurrentLinePanel({ line, railFill = 0, phase = "speaking", reducedMotion = false }: Props) {
  const textOpacity = useRef(new Animated.Value(1)).current;
  const pulseOpacity = useRef(new Animated.Value(1)).current;
  const pulseAnim = useRef<Animated.CompositeAnimation | null>(null);

  // Text opacity transitions by phase.
  useEffect(() => {
    if (phase === "next") {
      if (reducedMotion) {
        textOpacity.setValue(1);
      } else {
        textOpacity.setValue(0.5);
        Animated.timing(textOpacity, {
          toValue: 1,
          duration: 150,
          useNativeDriver: true,
          easing: Easing.out(Easing.ease),
        }).start();
      }
    } else if (phase === "done") {
      if (reducedMotion) {
        textOpacity.setValue(0.6);
      } else {
        Animated.timing(textOpacity, {
          toValue: 0.6,
          duration: 100,
          useNativeDriver: true,
        }).start();
      }
    } else {
      textOpacity.setValue(1);
    }
  }, [phase, reducedMotion, textOpacity]);

  // Pulsing dot: runs only in done state without reduced motion.
  useEffect(() => {
    if (phase === "done" && !reducedMotion) {
      pulseAnim.current = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseOpacity, { toValue: 0.25, duration: 800, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
          Animated.timing(pulseOpacity, { toValue: 1, duration: 800, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
        ]),
      );
      pulseAnim.current.start();
    } else {
      pulseAnim.current?.stop();
      pulseOpacity.setValue(1);
    }
    return () => { pulseAnim.current?.stop(); };
  }, [phase, reducedMotion, pulseOpacity]);

  const fillPct = `${Math.round(Math.min(1, Math.max(0, railFill)) * 100)}%`;

  return (
    <View
      style={s.card}
      accessibilityLiveRegion={phase === "next" ? "polite" : "none"}
      accessibilityLabel={phase === "next" ? `Now speaking: ${line}` : undefined}
    >
      <Animated.Text style={[s.line, { opacity: textOpacity }]} adjustsFontSizeToFit numberOfLines={3}>
        {line}
      </Animated.Text>
      <View style={s.railContainer}>
        <View style={[s.railFill, { width: fillPct }]} />
        {phase === "done" && !reducedMotion ? (
          <Animated.View
            style={[s.dot, { opacity: pulseOpacity }]}
            accessibilityElementsHidden
            importantForAccessibility="no"
          />
        ) : null}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    padding: space.lg,
    paddingBottom: space.md,
    borderWidth: 1,
    borderColor: colors.accentText,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    gap: space.sm,
  },
  line: { color: colors.text, fontSize: 16, lineHeight: 24, fontWeight: "500", minHeight: 72 },
  railContainer: {
    height: 3,
    backgroundColor: colors.line,
    borderRadius: 2,
    overflow: "visible",
    position: "relative",
  },
  railFill: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: colors.accentText,
    borderRadius: 2,
  },
  dot: {
    position: "absolute",
    right: 0,
    top: -3,
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: colors.accentText,
  },
});
