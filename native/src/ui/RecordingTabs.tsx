import { Pressable, StyleSheet, Text, View } from "react-native";
import { radius, space } from "../theme";
import { useTheme } from "../appearanceContext";

const TABS = ["voice", "edit"] as const;
export type RecordingTab = (typeof TABS)[number];
const LABELS: Record<RecordingTab, string> = { voice: "Voice", edit: "Edit" };

export function RecordingTabs({ selected, onSelect }: { selected: RecordingTab; onSelect: (tab: RecordingTab) => void }) {
  const { colors } = useTheme();
  return (
    <View accessibilityRole="tablist" accessibilityLabel="Recording controls" style={[s.row, { borderColor: colors.line, backgroundColor: colors.card }]}>
      {TABS.map((tab) => {
        const active = selected === tab;
        return (
          <Pressable key={tab} accessibilityRole="tab" accessibilityState={{ selected: active }} accessibilityLabel={LABELS[tab]}
            onPress={() => onSelect(tab)} style={[s.tab, active && { backgroundColor: colors.accentFaint }]}>
            <Text numberOfLines={1} style={{ color: active ? colors.accentText : colors.muted, fontSize: 13, fontWeight: active ? "700" : "500" }}>{LABELS[tab]}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: "row", borderWidth: 1, borderRadius: radius.md, padding: 3, gap: 2 },
  tab: { flex: 1, minHeight: 38, borderRadius: radius.sm, alignItems: "center", justifyContent: "center", paddingHorizontal: space.xs },
});
