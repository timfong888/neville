import { Pressable, StyleSheet, Text } from "react-native";
import { colors, radius, space } from "../theme";

/** Selectable chip for filter/option rows. Shows label + optional value. Highlights when selected. */
export function Chip({ label, value, selected, onPress, disabled }: {
  label: string;
  value?: string;
  selected?: boolean;
  onPress?: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: !!selected, disabled: !!disabled }}
      accessibilityLabel={value ? `${label}: ${value}` : label}
      disabled={disabled}
      onPress={onPress}
      style={[s.chip, selected && s.on, disabled && s.off]}
    >
      <Text style={[s.label, selected && s.labelOn]}>{label}</Text>
      {value ? <Text style={[s.value, selected && s.labelOn]}>{value}</Text> : null}
    </Pressable>
  );
}

const s = StyleSheet.create({
  chip: { flexDirection: "row", alignItems: "center", gap: space.xs, borderWidth: 1, borderColor: colors.border, borderRadius: radius.pill, paddingVertical: 8, paddingHorizontal: space.md },
  on: { borderColor: colors.violet, backgroundColor: "rgba(124,92,252,0.12)" },
  off: { opacity: 0.5 },
  label: { color: colors.muted, fontSize: 14 },
  labelOn: { color: colors.violet },
  value: { color: colors.text, fontSize: 14, fontWeight: "600" },
});
