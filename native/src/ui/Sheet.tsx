import { type ReactNode } from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import { radius, space } from "../theme";
import { useTheme } from "../appearanceContext";

/** Bottom sheet with grabber. `visible` toggles it; `onClose` dismisses on backdrop tap. */
export function Sheet({ visible, onClose, children }: {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={[s.backdrop, { backgroundColor: colors.overlay }]} onPress={onClose} accessibilityLabel="Close sheet" />
      <View style={[s.sheet, { backgroundColor: colors.nightRaised }]}>
        <View style={[s.grabber, { backgroundColor: colors.border }]} accessibilityElementsHidden />
        {children}
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1 },
  sheet: { borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, paddingHorizontal: space.xl, paddingBottom: space.xl, paddingTop: space.md, gap: space.md },
  grabber: { width: 36, height: 4, borderRadius: radius.pill, alignSelf: "center", marginBottom: space.sm },
});
