import { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { radius, space } from "../theme";
import { useTheme } from "../appearanceContext";
import { VoiceSection } from "./VoiceSection";
import type { CadenceStep, SpeedStep } from "@/lib/voice/options";

type Props = {
  visible: boolean;
  onClose: () => void;
  voiceId: string;
  voiceName: string;
  speedStep: SpeedStep;
  cadenceStep: CadenceStep;
  disabled?: boolean;
  onPickVoice: (id: string) => void;
  onPickSpeed: (id: SpeedStep) => void;
  onPickCadence: (id: CadenceStep) => void;
};

/** Bottom sheet wrapper around VoiceSection — voice list, speed and cadence in one scrollable sheet. */
export function VoiceSheet({ visible, onClose, ...voiceProps }: Props) {
  const { colors } = useTheme();
  // Increment key each time the sheet opens so VoiceSection remounts with fresh
  // state: initiallyOpen=true, filters reset, and any sample playback stopped.
  const [sessionKey, setSessionKey] = useState(0);
  useEffect(() => {
    if (visible) setSessionKey((k) => k + 1);
  }, [visible]);
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.container}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close voice settings" />
        <View style={[s.sheet, { backgroundColor: colors.nightRaised }]}>
          <View style={[s.grabber, { backgroundColor: colors.border }]} accessibilityElementsHidden />
          <ScrollView style={s.scroll} contentContainerStyle={s.scrollBody} bounces={false} keyboardShouldPersistTaps="handled">
            <VoiceSection key={sessionKey} {...voiceProps} initiallyOpen />
          </ScrollView>
          <Pressable
            style={[s.done, { borderTopColor: colors.line }]}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Done"
          >
            <Text style={[s.doneText, { color: colors.accentText }]}>Done</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, justifyContent: "flex-end" },
  sheet: { borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, maxHeight: "88%", paddingTop: space.md },
  grabber: { width: 36, height: 4, borderRadius: 2, alignSelf: "center", marginBottom: space.sm },
  scroll: { flex: 1 },
  scrollBody: { paddingHorizontal: space.lg, paddingBottom: space.md },
  done: { borderTopWidth: 1, paddingVertical: space.md, alignItems: "center", marginHorizontal: space.lg },
  doneText: { fontSize: 16, fontWeight: "600" },
});
