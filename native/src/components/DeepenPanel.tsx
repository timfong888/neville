import { useEffect, useRef, useState } from "react";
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
import { radius, space } from "../theme";
import { useTheme } from "../appearanceContext";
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
  initiallyOpen = false,
  scrollRef,
  onDone,
  onClose,
  onPendingChange,
}: {
  m: Manifestation;
  disabled?: boolean;
  /** When true the form opens immediately without a second tap. */
  initiallyOpen?: boolean;
  /** Ref to the parent screen's ScrollView; used to scroll the error into view. */
  scrollRef?: React.RefObject<ScrollViewInstance | null>;
  onDone?: (id: string) => void;
  /** Called when the panel should be unmounted (success or explicit cancel). */
  onClose?: () => void;
  /** Called when a paid API request starts or ends (not called on API failure). */
  onPendingChange?: (hasPending: boolean) => void;
}) {
  const { colors, type: ty } = useTheme();
  const [open, setOpen] = useState(initiallyOpen);
  const [voiceId, setVoiceId] = useState(m.voiceId || "");
  const [duration, setDuration] = useState<VariationDuration>(5);
  const [focus, setFocus] = useState(defaultFocus(m.title));
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [pendingState, setPendingState] = useState(false);
  const [dupeUsed, setDupeUsed] = useState(false);
  const errorBoxRef = useRef<React.ElementRef<typeof View>>(null);
  // If the API call succeeds but library.save fails, cache the result here
  // so retry reuses the audio instead of making a new generation (and charge).
  const pendingRef = useRef<{ variation: Manifestation; audio: Uint8Array; mime: string } | null>(null);
  // Stable per-submission attempt ID so the server dedup guard applies to retries.
  // Generated lazily on first submit; cleared on success or cancel.
  const attemptIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!error || !scrollRef?.current || !errorBoxRef.current) return;
    const sv = scrollRef.current;
    const innerView = sv.getInnerViewRef();
    if (!innerView) return;
    const timer = setTimeout(() => {
      errorBoxRef.current?.measureLayout(
        innerView,
        (_x: number, y: number) => sv.scrollTo({ y: Math.max(0, y - 80), animated: true }),
        () => sv.scrollToEnd({ animated: true }),
      );
    }, 100);
    return () => clearTimeout(timer);
  }, [error, scrollRef]);

  const submit = async () => {
    if (loading) return;
    setLoading(true);
    onPendingChange?.(true); // report busy immediately — before the first await
    setError("");

    // If a previous API call already returned audio but the local save failed,
    // retry the save only — do not hit the API again.
    if (pendingRef.current) {
      const { variation, audio, mime } = pendingRef.current;
      try {
        setMsg("Saving…");
        await library.save(variation, { bytes: audio, mime });
        pendingRef.current = null;
        attemptIdRef.current = null;
        setPendingState(false);
        onPendingChange?.(false);
        setOpen(false);
        setMsg("");
        onDone?.(variation.id);
        onClose?.();
      } catch {
        setError("Could not save the recording. Please try again.");
        setMsg("");
        // keep pending — panel stays mounted until user retries or cancels
      } finally {
        setLoading(false);
      }
      return;
    }

    const normFocus = normaliseFocus(focus);
    if (!attemptIdRef.current) attemptIdRef.current = crypto.randomUUID();
    const attemptId = attemptIdRef.current;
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
      }, { attemptId });
      const usedVoice = resolveVoice(r.voiceId);
      // What was recorded, as the server says: a retry answered with the first try's recording (#616) keeps its
      // own focus and duration even if the form was edited in between.
      const usedFocus = r.focus || normFocus;
      const variation: Manifestation = {
        id: r.id ?? crypto.randomUUID(),
        title: r.title || usedFocus,
        want: m.want,
        firstName: m.firstName,
        lines: r.lines,
        voiceId: usedVoice.id,
        voiceName: usedVoice.name,
        hasAudio: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        parentId: m.id,
        focus: usedFocus,
        durationMinutes: r.durationMinutes ?? duration,
      };
      const audio = new Uint8Array(r.audio);
      pendingRef.current = { variation, audio, mime: r.mime };
      setPendingState(true);
      await library.save(variation, { bytes: audio, mime: r.mime });
      pendingRef.current = null;
      attemptIdRef.current = null;
      setPendingState(false);
      onPendingChange?.(false);
      setOpen(false);
      setMsg("");
      onDone?.(variation.id);
      onClose?.();
    } catch (e) {
      if (pendingRef.current) {
        setError("Could not save the recording. Please try again.");
        // keep pending — panel stays mounted until user retries or cancels
      } else {
        onPendingChange?.(false); // API failed before audio — not pending; panel stays mounted
        const isAlreadyUsed = e instanceof ApiError && (e.data?.code === "attempt_already_used" || e.data?.code === "attempt_fulfilled_no_replay");
        if (isAlreadyUsed) {
          setDupeUsed(true);
          setError("We already received this request, but could not confirm it finished. Check your library first. If it is not there, try again; that may use another recording.");
        } else {
          // Server returned an error — the charge was refunded. Mint a fresh attempt ID
          // on the next user-started action so the dedup guard doesn't reject the retry.
          if (e instanceof ApiError) attemptIdRef.current = null;
          const reason = e instanceof Error ? e.message : "Could not create the variation.";
          const supportCode = e instanceof ApiError ? (e.data?.supportCode ?? e.data?.attemptId) : undefined;
          const code = supportCode ? ` (${supportCode})` : "";
          setError(`${reason}${code}`);
        }
      }
      setMsg("");
    } finally {
      setLoading(false);
    }
  };

  if (!open) {
    return <Button label="Deepen" onPress={() => setOpen(true)} disabled={disabled} />;
  }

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
        disabled={loading || pendingState}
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
            disabled={loading || pendingState}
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
        editable={!loading && !pendingState}
      />
      <Text style={[ty.muted, { fontSize: 12 }]}>Must start with &ldquo;I am&rdquo;. Max 120 characters.</Text>
      {loading && (
        <View style={s.statusRow} accessibilityLiveRegion="polite">
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={[ty.muted, { marginLeft: space.sm }]}>{msg}</Text>
        </View>
      )}
      {!!error && (
        <View ref={errorBoxRef} style={s.errorBox}>
          <Text style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>{error}</Text>
          <View style={{ marginTop: space.sm }}>
            {dupeUsed ? (
              <Button label="Try again anyway" onPress={() => { setDupeUsed(false); attemptIdRef.current = null; void submit(); }} disabled={loading} />
            ) : (
              <Button label="Try again" onPress={() => void submit()} disabled={loading} />
            )}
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
          onPress={() => { pendingRef.current = null; attemptIdRef.current = null; setDupeUsed(false); setPendingState(false); onPendingChange?.(false); setOpen(false); setMsg(""); setError(""); onClose?.(); }}
        />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  container: { gap: space.md },
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
  statusRow: { flexDirection: "row", alignItems: "center", marginTop: space.sm },
  errorBox: { backgroundColor: "rgba(230,84,84,0.12)", borderWidth: 1, borderColor: "rgba(230,84,84,0.3)", borderRadius: radius.sm, padding: space.md, marginTop: space.sm },
});
