import { Pressable, StyleSheet, Text } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { colors, gradients, radius, space } from "../theme";

type Variant = "primary" | "secondary" | "outline" | "danger" | "plain";

/** Full-width button. `primary` uses the violet→blue gradient; `secondary` has a violet border;
 *  `outline` is borderless-ish; `danger` signals destructive actions. `small` renders a compact chip. */
export function Button({ label, onPress, kind = "plain", variant, disabled, small, active }: {
  label: string;
  onPress: () => void;
  kind?: "primary" | "plain" | "danger";
  variant?: Variant;
  disabled?: boolean;
  small?: boolean;
  active?: boolean;
}) {
  const v: Variant = variant ?? (kind === "primary" ? "primary" : kind === "danger" ? "danger" : "outline");

  if (small) {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={label} aria-disabled={!!disabled} disabled={disabled}
        onPress={onPress} style={[s.chip, active && s.chipActive, disabled && s.off]}>
        <Text style={[s.chipText, active && s.chipTextActive]}>{label}</Text>
      </Pressable>
    );
  }

  if (v === "primary") {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={label} aria-disabled={!!disabled} disabled={disabled}
        onPress={onPress} style={[s.btn, { borderColor: "transparent" }, disabled && s.off]}>
        <LinearGradient colors={gradients.action} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.gradient}>
          <Text style={s.text}>{label}</Text>
        </LinearGradient>
      </Pressable>
    );
  }

  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} aria-disabled={!!disabled} disabled={disabled}
      onPress={onPress} style={[s.btn, s[v] ?? s.outline, { paddingHorizontal: space.lg }, disabled && s.off]}>
      <Text style={[s.text, v === "danger" && { color: colors.danger }]}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  btn: { minHeight: 44, borderRadius: radius.md, borderWidth: 1, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  gradient: { width: "100%", minHeight: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: space.lg },
  secondary: { backgroundColor: colors.nightRaised, borderColor: colors.violet },
  outline: { borderColor: colors.border },
  danger: { borderColor: colors.danger },
  plain: { borderColor: colors.border },
  off: { opacity: 0.5 },
  text: { color: colors.text, fontSize: 16, fontWeight: "600" },
  chip: { borderColor: colors.border, borderWidth: 1, borderRadius: radius.pill, paddingVertical: 7, paddingHorizontal: 12 },
  chipActive: { borderColor: colors.violet, backgroundColor: colors.nightRaised },
  chipText: { color: colors.text, fontSize: 14 },
  chipTextActive: { color: colors.violet },
});
