// Extracted from library.tsx for independent unit testing (issue #436).
// The DragHandle must stay at a stable position in the View tree throughout a drag gesture.
import { StyleSheet, View } from "react-native";
import { useTheme } from "../../src/appearanceContext";

export function DragHandle({ panHandlers }: { panHandlers: object }) {
  const { colors } = useTheme();
  return (
    <View
      {...panHandlers}
      style={s.handle}
      accessibilityLabel="Drag to reorder"
      accessible={false}
    >
      <View style={[s.bar, { backgroundColor: colors.muted }]} />
      <View style={[s.bar, { backgroundColor: colors.muted }]} />
      <View style={[s.bar, { backgroundColor: colors.muted }]} />
    </View>
  );
}

const s = StyleSheet.create({
  handle: { width: 36, height: 36, alignItems: "center", justifyContent: "center", gap: 4, padding: 8 },
  bar: { width: 16, height: 2, borderRadius: 1 },
});
