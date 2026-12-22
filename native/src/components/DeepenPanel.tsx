import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import type React from "react";
import {
  type Manifestation,
  type VariationDuration,
  VARIATION_DURATIONS,
  MAX_FOCUS,
  defaultFocus,
  deepenSourceText,
  deepenHasScript,
  deepenTooLongNote,
  normaliseFocus,
} from "@/lib/library/model";
import { resolveVoice } from "@/lib/voices";
import { resolveCadence, resolveSpeed, type CadenceStep, type SpeedStep } from "@/lib/voice/options";
import { DEFAULT_TONE_ID, type ToneId } from "@/lib/delivery";
import { Button } from "../ui/Button";
import { DeliverySection } from "../ui/DeliverySection";
import { radius, space } from "../theme";
import { useTheme } from "../appearanceContext";
import { cancelDeepen, retryDeepen, startDeepen, useDeepen } from "../create/deepenSession";
import { useSettings } from "../seams/settings";
import { useRouter } from "expo-router";

/**
 * Self-contained Deepen button + form for the native recording detail screen.
 * Pass key={m.id} when the parent may display different recordings.
 * On Create, navigates to /library/deepen-generating which shows the shared wait screen.
 * If the deepen session reports a failure (e.g. user returns from the wait screen after
 * an error), shows inline error/retry UI without calling onClose.
 */
export function DeepenPanel({
  m,
  disabled = false,
  initiallyOpen = false,
  onClose,
}: {
  m: Manifestation;
  disabled?: boolean;
  /** When true the form is open immediately — no first tap required (e.g. Edit tab). */
  initiallyOpen?: boolean;
  /** Called when the panel is dismissed via Cancel. NOT called on API failure. */
  onClose?: () => void;
  /** @deprecated unused — deepen-generating screen handles navigation after success */
  onDone?: (id: string) => void;
  /** @deprecated unused — DeepenPanel no longer holds in-flight state */
  onPendingChange?: (hasPending: boolean) => void;
  /** unused — kept for backward compat */
  scrollRef?: React.RefObject<unknown>;
}) {
  const { colors, type: ty } = useTheme();
  const router = useRouter();
  const deepenState = useDeepen();
  const submittingRef = useRef(false);
  const [open, setOpen] = useState(initiallyOpen);
  const [tooLong, setTooLong] = useState<string | null>(null);
  const { settings, ready } = useSettings();

  // Reset the in-flight guard whenever the deepen session settles (success, error, or cancel),
  // so the Create button is live again if the user returns to the form after an error.
  useEffect(() => {
    if (!deepenState.making) submittingRef.current = false;
  }, [deepenState.making]);
  const [voiceId, setVoiceId] = useState(m.voiceId || "");
  const [rrSpeed, setRrSpeed] = useState<SpeedStep>(resolveSpeed(m.speedStep).id);
  const [rrCadence, setRrCadence] = useState<CadenceStep>(resolveCadence(m.cadenceStep).id);
  const [duration, setDuration] = useState<VariationDuration>(5);
  const [focus, setFocus] = useState(defaultFocus(m.title));
  const userPickedTone = useRef(false);
  const userPickedSpeed = useRef(false);
  const userPickedCadence = useRef(false);
  // Recording-level tone wins (Requirement 2). Falls back to Settings once settings has loaded.
  const [tone, setTone] = useState<ToneId>(m.tone ?? DEFAULT_TONE_ID);

  // When the recording has no stored tone, sync from Settings once settings has loaded.
  // Guard: once the user picks a tone manually, don't overwrite it on subsequent settings updates.
  useEffect(() => {
    if (ready && !userPickedTone.current && !m.tone) {
      setTone(settings.tone ?? DEFAULT_TONE_ID);
    }
  }, [ready, settings.tone, m.tone]);

  // Same pattern for speed and cadence: recording value wins; fall back to Settings for legacy.
  useEffect(() => {
    if (ready && !userPickedSpeed.current && !m.speedStep) {
      setRrSpeed(resolveSpeed(settings.speedStep).id);
    }
  }, [ready, settings.speedStep, m.speedStep]);

  useEffect(() => {
    if (ready && !userPickedCadence.current && !m.cadenceStep) {
      setRrCadence(resolveCadence(settings.cadenceStep).id);
    }
  }, [ready, settings.cadenceStep, m.cadenceStep]);

  if (!open) {
    return <Button label="Deepen" onPress={() => setOpen(true)} disabled={disabled} />;
  }

  const handleCreate = () => {
    if (submittingRef.current) return;
    const source = deepenSourceText(m);
    const note = deepenTooLongNote(source);
    setTooLong(note);
    if (note) return;
    submittingRef.current = true;
    const normFocus = normaliseFocus(focus);
    startDeepen({
      parentId: m.id,
      want: source,
      isScript: deepenHasScript(m),
      originalWant: m.want,
      sourceTitle: m.title,
      focus: normFocus,
      name: m.firstName,
      voiceId: voiceId || m.voiceId,
      durationMinutes: duration,
      tone,
      speedStep: rrSpeed,
      cadenceStep: rrCadence,
    });
    router.push('/library/deepen-generating');
  };

  const handleCancel = () => {
    // Guard: a paid request is in-flight — do not reset making or the submit guard.
    if (deepenState.making) return;
    cancelDeepen();
    setOpen(false);
    setFocus(defaultFocus(m.title));
    onClose?.();
  };

  return (
    <View style={s.container}>
      <Text style={ty.h2}>Deepen this recording</Text>
      <Text style={ty.muted}>Create a guided visualization variation of your belief.</Text>
      <DeliverySection
        voiceId={voiceId || m.voiceId}
        voiceName={resolveVoice(voiceId || m.voiceId).name}
        toneId={tone}
        speedStep={rrSpeed}
        cadenceStep={rrCadence}
        disabled={deepenState.making}
        initiallyOpen
        onPickVoice={(id) => setVoiceId(id)}
        onPickTone={(id) => { userPickedTone.current = true; setTone(id); }}
        onPickSpeed={(id) => { userPickedSpeed.current = true; setRrSpeed(resolveSpeed(id).id); }}
        onPickCadence={(id) => { userPickedCadence.current = true; setRrCadence(resolveCadence(id).id); }}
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
      <Text style={[ty.muted, { fontSize: 12 }]}>Must start with "I am". Max 120 characters.</Text>
      {tooLong ? (
        <View accessibilityRole="alert">
          <Text style={{ color: colors.text }}>{tooLong}</Text>
        </View>
      ) : null}
      {deepenState.failedNote && deepenState.parentId === m.id ? (
        <View accessibilityRole="alert">
          <Text style={{ color: colors.text }}>{deepenState.failedNote}</Text>
          <Button
            label="Try again"
            onPress={() => { retryDeepen(); router.push('/library/deepen-generating'); }}
          />
        </View>
      ) : null}
      <View style={s.row}>
        <Button
          kind="primary"
          label="Create"
          onPress={handleCreate}
          disabled={disabled || deepenState.making}
        />
        <Button
          label="Cancel"
          onPress={handleCancel}
          disabled={deepenState.making}
        />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  container: { gap: space.md },
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
});
