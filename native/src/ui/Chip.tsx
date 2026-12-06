import { Pressable, StyleSheet, Text } from "react-native";
import { radius, space } from "../theme";
import { useTheme } from "../appearanceContext";

/** Selectable chip for filter/option rows. Shows label + optional value. Highlights when selected. */
export function Chip({ label, value, selected, onPress, disabled }: {
  label: string;
  value?: string;
  selected?: boolean;
  onPress?: () => void;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected: !!selected }}
      accessibilityLabel={value ? `${label}: ${value}` : label}
      disabled={disabled}
      onPress={onPress}
      style={[s.chip, { borderColor: selected ? colors.violet : colors.border }, selected && { backgroundColor: colors.accentFaint }, disabled && s.off]}
    >
      <Text style={{ color: selected ? colors.violet : colors.muted, fontSize: 14 }}>{label}</Text>
      {value ? <Text style={{ color: selected ? colors.violet : colors.text, fontSize: 14, fontWeight: "600" }}>{value}</Text> : null}
    </Pressable>
  );
}

const s = StyleSheet.create({
  chip: { flexDirection: "row", alignItems: "center", gap: space.xs, borderWidth: 1, borderRadius: radius.pill, paddingVertical: 8, paddingHorizontal: space.md },
  off: { opacity: 0.5 },
});
