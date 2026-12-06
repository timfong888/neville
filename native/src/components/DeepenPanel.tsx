import { useRef, useState } from "react";
import { ActivityIndicator, type ScrollViewInstance, StyleSheet, Text, TextInput, View } from "react-native";
import type React from "react";
import {
  type Manifestation,
  type VariationDuration,
  VARIATION_DURATIONS,
  MAX_FOCUS,
  defaultFocus,
  normaliseFocus,
} from "@/lib/library/model";
import { ApiError } from "@/lib/api/client";
import { resolveVoice } from "@/lib/voices";
import { DEFAULT_CADENCE_STEP, DEFAULT_SPEED_STEP } from "@/lib/voice/options";
import { Button } from "../ui/Button";
import { VoiceSection } from "../ui/VoiceSection";
import { colors, radius, space, type as ty } from "../theme";
import { library } from "../seams/library";

/**
 * Self-contained Deepen button + form for the native recording detail screen.
 * Pass key={m.id} when the parent may display different recordings.
 * Portable into the unified recording screen (issue 329) without rework.
 */
export function DeepenPanel({
  m,
  disabled = false,
  scrollRef,
  onDone,
}: {
  m: Manifestation;
  disabled?: boolean;
  /** Ref to the parent screen's ScrollView; used to scroll the error into view. */
  scrollRef?: React.RefObject<ScrollViewInstance | null>;
  onDone?: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [voiceId, setVoiceId] = useState(m.voiceId || "");
  const [duration, setDuration] = useState<VariationDuration>(5);
  const [focus, setFocus] = useState(defaultFocus(m.title));
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const containerRef = useRef<React.ElementRef<typeof View>>(null);
  // If the API call succeeds but library.save fails, cache the result here
  // so retry reuses the audio instead of making a new generation (and charge).
  const pendingRef = useRef<{ variation: Manifestation; audio: Uint8Array; mime: string } | null>(null);

  const scrollToError = () => {
    setTimeout(() => {
      if (!scrollRef?.current || !containerRef.current) return;
      containerRef.current.measureLayout(
        scrollRef.current as unknown as React.ElementRef<typeof View>,
        // Scroll to the top of the panel so the form and error box are in view.
        // scrollTo({y}) puts that position at the top of the viewport; since the
        // open panel fits within a typical viewport, this reveals the error box.
        (_x: number, y: number, _w: number, _h: number) => scrollRef?.current?.scrollTo({ y, animated: true }),
        () => scrollRef?.current?.scrollToEnd({ animated: true }),
      );
    }, 100);
  };

  const submit = async () => {
    if (loading) return;
    setLoading(true);
    setError("");

    // If a previous API call already returned audio but the local save failed,
    // retry the save only — do not hit the API again.
    if (pendingRef.current) {
      const { variation, audio, mime } = pendingRef.current;
      try {
        setMsg("Saving…");
        await library.save(variation, { bytes: audio, mime });
        pendingRef.current = null;
        setOpen(false);
        setMsg("");
        onDone?.(variation.id);
      } catch {
        setError("Could not save the recording. Please try again.");
        setMsg("");
        scrollToError();
      } finally {
        setLoading(false);
      }
      return;
    }

    const normFocus = normaliseFocus(focus);
    setMsg("Writing your new script…");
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
      });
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
      const audio = new Uint8Array(r.audio);
      pendingRef.current = { variation, audio, mime: r.mime };
      await library.save(variation, { bytes: audio, mime: r.mime });
      pendingRef.current = null;
      setOpen(false);
      setMsg("");
      onDone?.(variation.id);
    } catch (e) {
      if (pendingRef.current) {
        setError("Could not save the recording. Please try again.");
      } else {
        const reason = e instanceof Error ? e.message : "Could not create the variation.";
        const supportCode = e instanceof ApiError ? (e.data?.supportCode ?? e.data?.attemptId) : undefined;
        const code = supportCode ? ` (${supportCode})` : "";
        setError(`${reason}${code}`);
      }
      setMsg("");
      scrollToError();
    } finally {
      setLoading(false);
    }
  };

  if (!open) {
    return <Button label="Deepen" onPress={() => setOpen(true)} disabled={disabled} />;
  }

  return (
    <View ref={containerRef} style={s.container}>
      <Text style={ty.h2}>Deepen this recording</Text>
      <Text style={ty.muted}>Create a guided visualization variation of your belief.</Text>
      <Text style={ty.muted}>Voice</Text>
      <VoiceSection
        voiceId={voiceId || m.voiceId}
        voiceName={resolveVoice(voiceId || m.voiceId).name}
        speedStep={DEFAULT_SPEED_STEP}
        cadenceStep={DEFAULT_CADENCE_STEP}
        disabled={loading}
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
            disabled={loading}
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
        editable={!loading}
      />
      <Text style={[ty.muted, { fontSize: 12 }]}>Must start with &ldquo;I am&rdquo;. Max 120 characters.</Text>
      {loading && (
        <View style={s.statusRow} accessibilityLiveRegion="polite">
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={[ty.muted, { marginLeft: space.sm }]}>{msg}</Text>
        </View>
      )}
      {!!error && (
        <View style={s.errorBox}>
          <Text style={s.errorText}>{error}</Text>
          <View style={{ marginTop: space.sm }}>
            <Button label="Try again" onPress={() => void submit()} disabled={loading} />
          </View>
        </View>
      )}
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
          onPress={() => { pendingRef.current = null; setOpen(false); setMsg(""); setError(""); }}
        />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  container: { gap: space.md },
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
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: space.sm,
  },
  errorBox: {
    backgroundColor: "rgba(230,84,84,0.12)",
    borderWidth: 1,
    borderColor: "rgba(230,84,84,0.3)",
    borderRadius: radius.sm,
    padding: space.md,
    marginTop: space.sm,
  },
  errorText: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 20,
  },
});
