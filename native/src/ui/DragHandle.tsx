import { StyleSheet, View } from "react-native";
import { colors } from "../../src/theme";

export function DragHandle() {
  return (
    <View style={s.handle} accessibilityLabel="Drag to reorder" accessible={false}>
      <View style={s.bar} />
      <View style={s.bar} />
      <View style={s.bar} />
    </View>
  );
}

const s = StyleSheet.create({
  handle: { width: 36, height: 36, alignItems: "center", justifyContent: "center", gap: 4, padding: 8 },
  bar: { width: 16, height: 2, borderRadius: 1, backgroundColor: colors.muted },
});
