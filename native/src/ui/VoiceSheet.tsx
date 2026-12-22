import { type ReactNode, useEffect, useRef, useState } from "react";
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
  /** Pinned under the list, above Done. */
  footer?: ReactNode;
};

/** A downward drag this long on the sheet header dismisses it. */
const DRAG_CLOSE_PT = 40;

/** Bottom sheet wrapper around VoiceSection — voice list, speed and cadence in one scrollable sheet. */
export function VoiceSheet({ visible, onClose, footer, ...voiceProps }: Props) {
  const { colors } = useTheme();
  // Increment key each time the sheet opens so VoiceSection remounts with fresh
  // state: initiallyOpen=true, filters reset, and any sample playback stopped.
  const [sessionKey, setSessionKey] = useState(0);
  useEffect(() => {
    if (visible) setSessionKey((k) => k + 1);
  }, [visible]);
  const dragStart = useRef(0);
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.container}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close voice settings" />
        <View testID="voice-sheet" style={[s.sheet, { backgroundColor: colors.nightRaised }]}>
          <View
            testID="voice-sheet-handle"
            onStartShouldSetResponder={() => true}
            onResponderGrant={(e) => { dragStart.current = e.nativeEvent.pageY; }}
            onResponderRelease={(e) => { if (e.nativeEvent.pageY - dragStart.current >= DRAG_CLOSE_PT) onClose(); }}
          >
            <View style={[s.grabber, { backgroundColor: colors.border }]} accessibilityElementsHidden />
            <View style={s.header}>
              <Text accessibilityRole="header" style={[s.title, { color: colors.text }]}>Voice</Text>
              <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" style={s.close}>
                <Text style={[s.closeText, { color: colors.text }]}>✕</Text>
              </Pressable>
            </View>
          </View>
          <ScrollView testID="voice-sheet-scroll" style={s.scroll} contentContainerStyle={s.scrollBody} bounces={false} keyboardShouldPersistTaps="handled">
            <VoiceSection key={sessionKey} {...voiceProps} initiallyOpen />
          </ScrollView>
          {footer ? <View style={s.footer}>{footer}</View> : null}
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
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.lg },
  title: { fontSize: 18, fontWeight: "600" },
  close: { minWidth: 44, minHeight: 44, alignItems: "flex-end", justifyContent: "center" },
  closeText: { fontSize: 20 },
  // Shrink to fit, never flex: 1 — a zero basis collapses inside a max-height sheet.
  scroll: { flexGrow: 0, flexShrink: 1 },
  footer: { paddingHorizontal: space.lg, paddingBottom: space.sm },
  scrollBody: { paddingHorizontal: space.lg, paddingBottom: space.md },
  done: { borderTopWidth: 1, paddingVertical: space.md, alignItems: "center", marginHorizontal: space.lg, marginBottom: space.lg },
  doneText: { fontSize: 16, fontWeight: "600" },
});
