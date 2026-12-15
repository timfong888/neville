// Onboarding walkthrough sheet (issue #646). Uses the STEPS from lib/onboarding.ts
// as placeholders; tickets #441 and #442 will supply final copy and graphics.
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { STEPS } from "@/lib/onboarding";
import { Sheet } from "./Sheet";
import { radius, space } from "../theme";
import { useTheme } from "../appearanceContext";

export function OnboardingSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { colors, type } = useTheme();
  const [i, setI] = useState(0);
  const step = STEPS[i];
  const last = i === STEPS.length - 1;

  const close = () => {
    setI(0);
    onClose();
  };

  return (
    <Sheet visible={visible} onClose={close}>
      <Text style={type.muted}>Step {i + 1} of {STEPS.length}</Text>
      <Text style={type.h2}>{step.title}</Text>
      <Text style={type.body}>{step.body}</Text>
      <View style={s.dots}>
        {STEPS.map((step, n) => (
          <View
            key={step.title}
            style={[s.dot, { backgroundColor: n === i ? colors.violet : colors.border }]}
          />
        ))}
      </View>
      <View style={s.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={close}
          style={[s.btn, { borderColor: colors.line }]}
        >
          <Text style={{ color: colors.muted }}>Skip</Text>
        </Pressable>
        {i > 0 && (
          <Pressable
            accessibilityRole="button"
            onPress={() => setI(i - 1)}
            style={[s.btn, { borderColor: colors.line }]}
          >
            <Text style={{ color: colors.text }}>Back</Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          onPress={() => (last ? close() : setI(i + 1))}
          style={[s.btn, s.primary, { backgroundColor: colors.violet, borderColor: colors.violet }]}
        >
          <Text style={[s.primaryText]}>{last ? "Start" : "Next"}</Text>
        </Pressable>
      </View>
    </Sheet>
  );
}

const s = StyleSheet.create({
  dots: { flexDirection: "row", gap: space.sm, marginTop: space.sm },
  dot: { width: 8, height: 8, borderRadius: radius.pill },
  actions: { flexDirection: "row", gap: space.sm, marginTop: space.md },
  btn: { flex: 1, alignItems: "center", justifyContent: "center", minHeight: 44, borderWidth: 1, borderRadius: radius.sm, padding: space.md },
  primary: {},
  primaryText: { color: "#ffffff", fontWeight: "600" as const },
});
