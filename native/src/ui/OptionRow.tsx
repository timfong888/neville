import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { radius, space } from "../theme";
import { useTheme } from "../appearanceContext";

/** One choice in a single-choice list: a radio dot, a label, a note, and an optional button on the right. */
export function OptionRow(p: { label: string; note?: string; selected: boolean; disabled?: boolean; isDefault?: boolean; onPress: () => void; right?: ReactNode }) {
  const { colors, type } = useTheme();
  return (
    <View style={[s.row, { borderColor: p.selected ? colors.accent : colors.line, backgroundColor: colors.card }]}>
      <Pressable
        accessibilityRole="radio"
        accessibilityLabel={p.label}
        aria-checked={p.selected}
        aria-disabled={!!p.disabled}
        disabled={p.disabled}
        onPress={p.onPress}
        style={s.main}
      >
        <View style={[s.dot, { borderColor: p.selected ? colors.accent : colors.muted }, p.selected && { backgroundColor: colors.accent }, p.disabled && s.dim]} />
        <View style={s.text}>
          <Text style={[type.body, p.disabled && s.dim]}>
            {p.label}
            {p.isDefault ? <Text style={{ color: colors.accentText, fontSize: 12 }}>  Default</Text> : null}
          </Text>
          {p.note ? <Text style={type.muted}>{p.note}</Text> : null}
        </View>
      </Pressable>
      {p.right}
    </View>
  );
}

/** A small outlined button, for actions inside a row. */
export function SmallButton({ label, a11y, disabled, onPress }: { label: string; a11y?: string; disabled?: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={a11y ?? label} disabled={disabled} onPress={onPress} style={[s.btn, { borderColor: colors.line }, disabled && s.dim]} hitSlop={6}>
      <Text style={{ color: colors.text, fontSize: 14 }}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, borderWidth: 1, borderRadius: radius.md },
  main: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.md },
  text: { flex: 1, gap: 2 },
  dot: { width: 18, height: 18, borderRadius: 9, borderWidth: 2 },
  dim: { opacity: 0.5 },
  btn: { borderWidth: 1, borderRadius: radius.sm, paddingVertical: 6, paddingHorizontal: space.md, minWidth: 56, alignItems: "center" },
});
