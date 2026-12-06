import { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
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
import { colors, radius, space, type as ty } from "../theme";
import { newAttemptId } from "@/lib/attemptId";
import { library } from "../seams/library";

/**
 * Self-contained Deepen button + form for the native recording detail screen.
 * Pass key={m.id} when the parent may display different recordings.
 * Portable into the unified recording screen (issue 329) without rework.
 */
export function DeepenPanel({
  m,
  disabled = false,
  onDone,
}: {
  m: Manifestation;
  disabled?: boolean;
  onDone?: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [voiceId, setVoiceId] = useState(m.voiceId || "");
  const [duration, setDuration] = useState<VariationDuration>(5);
  const [focus, setFocus] = useState(defaultFocus(m.title));
  const [msg, setMsg] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    if (loading) return;
    const normFocus = normaliseFocus(focus);
    const attemptId = newAttemptId();
    setLoading(true);
    setMsg("Creating your visualization…");
    try {
      const { api } = await import("../api");
      const r = await api.deepen({
        parentId: m.id,
        want: m.want,
        focus: normFocus,
        name: m.firstName,
        voiceId: voiceId || m.voiceId,
        durationMinutes: duration,
        variant: 0,
      }, { attemptId });
      const usedVoice = resolveVoice(r.voiceId);
      const variation: Manifestation = {
        id: r.id ?? crypto.randomUUID(),
        title: r.title || normFocus,
        want: m.want,
        firstName: m.firstName,
        lines: r.lines,
        voiceId: usedVoice.id,
        voiceName: usedVoice.name,
        hasAudio: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        parentId: m.id,
        focus: normFocus,
        durationMinutes: duration,
      };
      await library.save(variation, { bytes: new Uint8Array(r.audio), mime: r.mime });
      setOpen(false);
      setMsg("");
      onDone?.(variation.id);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Could not create the variation.");
    } finally {
      setLoading(false);
    }
  };

  if (!open) {
    return <Button label="Deepen" onPress={() => setOpen(true)} disabled={disabled} />;
  }

  return (
    <>
      <Text style={ty.h2}>Deepen this recording</Text>
      <Text style={ty.muted}>Create a guided visualization variation of your belief.</Text>
      <Text style={ty.muted}>Voice</Text>
      <VoiceSection
        voiceId={voiceId || m.voiceId}
        voiceName={resolveVoice(voiceId || m.voiceId).name}
        speedStep={DEFAULT_SPEED_STEP}
        cadenceStep={DEFAULT_CADENCE_STEP}
        onPickVoice={(id) => setVoiceId(id)}
        onPickSpeed={() => undefined}
        onPickCadence={() => undefined}
      />
      <Text style={ty.muted}>Duration</Text>
      <View style={s.row}>
        {VARIATION_DURATIONS.map((d) => (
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
        style={s.input}
        placeholder="I am enough"
        placeholderTextColor={colors.muted}
      />
      <Text style={[ty.muted, { fontSize: 12 }]}>Must start with &ldquo;I am&rdquo;. Max 120 characters.</Text>
      {msg ? <Text accessibilityLiveRegion="polite" style={ty.muted}>{msg}</Text> : null}
      <View style={s.row}>
        <Button
          kind="primary"
          label={loading ? "Creating…" : "Create"}
          disabled={loading}
          onPress={() => void submit()}
        />
        <Button
          label="Cancel"
          disabled={loading}
          onPress={() => { setOpen(false); setMsg(""); }}
        />
      </View>
    </>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
  input: {
    color: colors.text,
    fontSize: 16,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    padding: space.md,
    backgroundColor: colors.card,
  },
});
