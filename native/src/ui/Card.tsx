import { type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { colors, radius, space } from "../theme";

/** Surface card. `active` highlights the border with violet. */
export function Card({ children, active }: { children: ReactNode; active?: boolean }) {
  return (
    <View style={[s.card, active && s.active]}>
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: colors.nightRaised, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: space.lg, gap: space.md },
  active: { borderColor: colors.violet },
});
