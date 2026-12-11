import { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import type React from "react";
import {
  type Manifestation,
  type VariationDuration,
  VARIATION_DURATIONS,
  MAX_FOCUS,
  defaultFocus,
  normaliseFocus,
} from "@/lib/library/model";
import { resolveVoice } from "@/lib/voices";
import { DEFAULT_CADENCE_STEP, DEFAULT_SPEED_STEP } from "@/lib/voice/options";
import { Button } from "../ui/Button";
import { VoiceSection } from "../ui/VoiceSection";
import { radius, space } from "../theme";
import { useTheme } from "../appearanceContext";
import { startDeepen } from "../create/deepenSession";
import { useRouter } from "expo-router";

/**
 * Self-contained Deepen button + form for the native recording detail screen.
 * Pass key={m.id} when the parent may display different recordings.
 * On Create, navigates to /library/deepen-generating which shows the shared wait screen.
 */
export function DeepenPanel({
  m,
  disabled = false,
}: {
  m: Manifestation;
  disabled?: boolean;
  /** @deprecated unused — deepen-generating screen handles navigation after success */
  onDone?: (id: string) => void;
  /** @deprecated unused — DeepenPanel no longer holds in-flight state */
  onPendingChange?: (hasPending: boolean) => void;
  /** unused — kept for backward compat */
  scrollRef?: React.RefObject<unknown>;
}) {
  const { colors, type: ty } = useTheme();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [voiceId, setVoiceId] = useState(m.voiceId || "");
  const [duration, setDuration] = useState<VariationDuration>(5);
  const [focus, setFocus] = useState(defaultFocus(m.title));

  if (!open) {
    return <Button label="Deepen" onPress={() => setOpen(true)} disabled={disabled} />;
  }

  const handleCreate = () => {
    const normFocus = normaliseFocus(focus);
    startDeepen({
      parentId: m.id,
      want: m.want,
      focus: normFocus,
      name: m.firstName,
      voiceId: voiceId || m.voiceId,
      durationMinutes: duration,
    });
    router.push('/library/deepen-generating');
  };

  return (
    <View style={s.container}>
      <Text style={ty.h2}>Deepen this recording</Text>
      <Text style={ty.muted}>Create a guided visualization variation of your belief.</Text>
      <Text style={ty.muted}>Voice</Text>
      <VoiceSection
        voiceId={voiceId || m.voiceId}
        voiceName={resolveVoice(voiceId || m.voiceId).name}
        speedStep={DEFAULT_SPEED_STEP}
        cadenceStep={DEFAULT_CADENCE_STEP}
        disabled={false}
        onPickVoice={(id) => setVoiceId(id)}
        onPickSpeed={() => undefined}
        onPickCadence={() => undefined}
      />
      <Text style={ty.muted}>Duration</Text>
      <View style={s.row}>
        {VARIATION_DURATIONS.filter((d) => d !== 10).map((d) => (
          <Button
            key={d}
            label={`${d} min`}
            kind={duration === d ? "primary" : undefined}
            onPress={() => setDuration(d)}
          />
        ))}
      </View>
      <Text style={ty.muted}>Focus (I AM)</Text>
      <TextInput
        accessibilityLabel="Focus"
        value={focus}
        onChangeText={setFocus}
        onBlur={() => setFocus(normaliseFocus(focus))}
        maxLength={MAX_FOCUS}
        style={{ color: colors.text, fontSize: 16, borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, padding: space.md, backgroundColor: colors.card }}
        placeholder="I am enough"
        placeholderTextColor={colors.muted}
      />
      <Text style={[ty.muted, { fontSize: 12 }]}>Must start with &ldquo;I am&rdquo;. Max 120 characters.</Text>
      <View style={s.row}>
        <Button
          kind="primary"
          label="Create"
          onPress={handleCreate}
          disabled={disabled}
        />
        <Button
          label="Cancel"
          onPress={() => { setOpen(false); setFocus(defaultFocus(m.title)); }}
        />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  container: { gap: space.md },
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
});
