import { Pressable, StyleSheet, Text } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { radius, space } from "../theme";
import { useTheme } from "../appearanceContext";

type Variant = "primary" | "secondary" | "outline" | "danger" | "plain";

/** Full-width button. `primary` uses the violet→blue gradient; `secondary` has a violet border;
 *  `outline` is borderless-ish; `danger` signals destructive actions. `small` renders a compact chip. */
export function Button({ label, onPress, kind = "plain", variant, disabled, small, active, testID }: {
  label: string;
  onPress: () => void;
  kind?: "primary" | "plain" | "danger";
  variant?: Variant;
  disabled?: boolean;
  small?: boolean;
  active?: boolean;
  testID?: string;
}) {
  const { colors, gradients } = useTheme();
  const v: Variant = variant ?? (kind === "primary" ? "primary" : kind === "danger" ? "danger" : "outline");

  if (small) {
    return (
      <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} aria-disabled={!!disabled} disabled={disabled}
        onPress={onPress} style={[s.chip, { borderColor: colors.border }, active && { borderColor: colors.violet, backgroundColor: colors.nightRaised }, disabled && s.off]}>
        <Text style={[{ color: colors.text, fontSize: 14 }, active && { color: colors.violet }]}>{label}</Text>
      </Pressable>
    );
  }

  if (v === "primary") {
    return (
      <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} aria-disabled={!!disabled} disabled={disabled}
        onPress={onPress} style={[s.btn, disabled && s.off]}>
        <LinearGradient colors={gradients.action} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.gradient}>
          <Text style={{ color: colors.accentInk, fontSize: 16, fontWeight: "600" }}>{label}</Text>
        </LinearGradient>
      </Pressable>
    );
  }

  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} aria-disabled={!!disabled} disabled={disabled}
      onPress={onPress} style={[s.btn, s.btnPadded, { borderColor: v === "secondary" ? colors.violet : v === "danger" ? colors.danger : colors.border }, v === "secondary" && { backgroundColor: colors.nightRaised }, disabled && s.off]}>
      <Text style={{ color: v === "danger" ? colors.danger : colors.text, fontSize: 16, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  btn: { minHeight: 44, borderRadius: radius.md, borderWidth: 1, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  btnPadded: { paddingHorizontal: space.lg },
  gradient: { width: "100%", minHeight: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: space.lg },
  off: { opacity: 0.5 },
  chip: { borderWidth: 1, borderRadius: radius.pill, paddingVertical: 7, paddingHorizontal: 12 },
});
