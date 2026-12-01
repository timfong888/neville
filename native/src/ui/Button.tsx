import { Pressable, StyleSheet, Text } from "react-native";
import { colors, radius, space } from "../theme";

/** The app's button. `primary` is the one main action on a screen; `danger` is for deleting. `small` renders a compact chip variant. */
export function Button({ label, onPress, kind = "plain", disabled, small }: { label: string; onPress: () => void; kind?: "primary" | "plain" | "danger"; disabled?: boolean; small?: boolean }) {
  if (small) {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={label} aria-disabled={!!disabled} disabled={disabled} onPress={onPress} style={[s.chip, disabled && s.off]}>
        <Text style={s.chipText}>{label}</Text>
      </Pressable>
    );
  }
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} aria-disabled={!!disabled} disabled={disabled} onPress={onPress} style={[s.btn, s[kind], disabled && s.off]}>
      <Text style={[s.text, kind === "danger" && { color: colors.warn }]}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  btn: { minHeight: 44, paddingHorizontal: space.lg, borderRadius: radius.sm, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  primary: { backgroundColor: colors.accent, borderColor: colors.accent },
  plain: { borderColor: colors.line },
  danger: { borderColor: colors.warn },
  off: { opacity: 0.5 },
  text: { color: colors.text, fontSize: 16, fontWeight: "600" },
  chip: { borderColor: colors.line, borderWidth: 1, borderRadius: 999, paddingVertical: 7, paddingHorizontal: 12 },
  chipText: { color: colors.text, fontSize: 14 },
});
