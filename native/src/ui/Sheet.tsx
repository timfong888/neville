import { type ReactNode } from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import { colors, radius, space } from "../theme";

/** Bottom sheet with grabber. `visible` toggles it; `onClose` dismisses on backdrop tap. */
export function Sheet({ visible, onClose, children }: {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} accessibilityLabel="Close sheet" />
      <View style={s.sheet}>
        <View style={s.grabber} accessibilityElementsHidden />
        {children}
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)" },
  sheet: { backgroundColor: colors.nightRaised, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, paddingHorizontal: space.xl, paddingBottom: space.xl, paddingTop: space.md, gap: space.md },
  grabber: { width: 36, height: 4, borderRadius: radius.pill, backgroundColor: colors.border, alignSelf: "center", marginBottom: space.sm },
});
