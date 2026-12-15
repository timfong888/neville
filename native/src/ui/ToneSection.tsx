import { StyleSheet, Text, View } from "react-native";
import { DEFAULT_TONE_ID, TONES, type ToneId } from "@/lib/delivery";
import { OptionRow } from "./OptionRow";
import { space } from "../theme";
import { useTheme } from "../appearanceContext";

/** Reusable four-tone radio group for Settings and Deepen. */
export function ToneSection({
  toneId,
  onSelect,
  disabled,
}: {
  toneId: ToneId;
  onSelect: (id: ToneId) => void;
  disabled?: boolean;
}) {
  const { type } = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Tone" style={s.list}>
      <Text style={type.muted}>Tone</Text>
      {TONES.map((t) => (
        <OptionRow
          key={t.id}
          label={t.label}
          note={t.note}
          isDefault={t.id === DEFAULT_TONE_ID}
          selected={toneId === t.id}
          disabled={disabled}
          onPress={() => onSelect(t.id)}
        />
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  list: { gap: space.sm },
});
