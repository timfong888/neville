import { useEffect, useRef } from "react";
import { Animated, Easing, StyleSheet, useWindowDimensions, View } from "react-native";
import { radius, space } from "../theme";
import { useTheme } from "../appearanceContext";
import type { LinePhase } from "@/lib/focusFrame";

export type { LinePhase };

const LINES = 3;
const LINE_HEIGHT = 24;

type Props = {
  /** Absent when nothing is playing: the panel shows a placeholder. */
  line?: string;
  /** Speaking / done-in-pause / next-line transition. Defaults to "speaking". */
  phase?: LinePhase;
  /** Skip all animations (accessibilityReduceMotion). */
  reducedMotion?: boolean;
};

/** Enlarged panel showing the script line currently being spoken, with a 3-state focus frame.
 *  States: speaking (full text), done (text 60%), next (text fades in). Progress is the Player's one bar. */
export function CurrentLinePanel({ line, phase = "speaking", reducedMotion = false }: Props) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const textOpacity = useRef(new Animated.Value(1)).current;
  const idle = line === undefined;

  // Text opacity transitions by phase.
  useEffect(() => {
    if (phase === "next") {
      if (reducedMotion) {
        textOpacity.setValue(1);
      } else {
        textOpacity.setValue(0.5);
        Animated.timing(textOpacity, { toValue: 1, duration: 150, useNativeDriver: true, easing: Easing.out(Easing.ease) }).start();
      }
    } else if (phase === "done") {
      if (reducedMotion) { textOpacity.setValue(0.6); }
      else { Animated.timing(textOpacity, { toValue: 0.6, duration: 100, useNativeDriver: true }).start(); }
    } else {
      textOpacity.setValue(1);
    }
  }, [phase, reducedMotion, textOpacity]);

  return (
    <View
      testID="script-viewer"
      style={[s.card, { borderColor: idle ? colors.border : colors.accentText, backgroundColor: colors.card }]}
      accessibilityLiveRegion={phase === "next" ? "polite" : "none"}
      accessibilityLabel={phase === "next" ? `Now speaking: ${line}` : undefined}
    >
      {/* The full height of the longest line at this text size, so the Player never changes height. */}
      <View style={[s.lineBox, { minHeight: LINES * LINE_HEIGHT * fontScale }]} testID="script-line-box">
        <Animated.Text testID="script-line-text" style={[s.line, { color: idle ? colors.muted : colors.text, opacity: textOpacity }]} adjustsFontSizeToFit numberOfLines={LINES}>
          {line ?? "Press Play to read along"}
        </Animated.Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  card: { paddingHorizontal: space.md, paddingVertical: space.sm, borderWidth: 1, borderRadius: radius.md },
  lineBox: { justifyContent: "center", alignItems: "center" },
  line: { fontSize: 16, lineHeight: LINE_HEIGHT, fontWeight: "500", textAlign: "center", alignSelf: "stretch" },
});
