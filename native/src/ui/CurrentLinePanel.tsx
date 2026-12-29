import { useEffect, useRef } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import { radius, space } from "../theme";
import { useTheme } from "../appearanceContext";
import type { LinePhase } from "@/lib/focusFrame";

export type { LinePhase };

type Props = {
  line: string;
  /** Speaking / done-in-pause / next-line transition. Defaults to "speaking". */
  phase?: LinePhase;
  /** Skip all animations (accessibilityReduceMotion). */
  reducedMotion?: boolean;
};

/** Enlarged panel showing the script line currently being spoken, with a 3-state focus frame.
 *  States: speaking (full text), done (text 60%), next (text fades in). Progress is the Player's one bar. */
export function CurrentLinePanel({ line, phase = "speaking", reducedMotion = false }: Props) {
  const { colors } = useTheme();
  const textOpacity = useRef(new Animated.Value(1)).current;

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
      style={[s.card, { borderColor: colors.accentText, backgroundColor: colors.card }]}
      accessibilityLiveRegion={phase === "next" ? "polite" : "none"}
      accessibilityLabel={phase === "next" ? `Now speaking: ${line}` : undefined}
    >
      <View style={s.lineBox} testID="script-line-box">
        <Animated.Text testID="script-line-text" style={[s.line, { color: colors.text, opacity: textOpacity }]} adjustsFontSizeToFit numberOfLines={3}>
          {line}
        </Animated.Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  card: { paddingHorizontal: space.md, paddingVertical: space.sm, borderWidth: 1, borderRadius: radius.md },
  lineBox: { minHeight: 72, justifyContent: "center", alignItems: "center" },
  line: { fontSize: 16, lineHeight: 24, fontWeight: "500", textAlign: "center", alignSelf: "stretch" },
});
