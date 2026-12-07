import { type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { radius, space } from "../theme";
import { useTheme } from "../appearanceContext";

/** Surface card. `active` highlights the border with violet. */
export function Card({ children, active }: { children: ReactNode; active?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={[s.card, { backgroundColor: colors.nightRaised, borderColor: active ? colors.violet : colors.border }]}>
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  card: { borderRadius: radius.md, borderWidth: 1, padding: space.lg, gap: space.md },
});
