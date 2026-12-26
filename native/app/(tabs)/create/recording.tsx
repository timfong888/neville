import { deliveryCapabilities } from "@/lib/voice/deliveryCapabilities";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { CopyCode } from "../../../src/ui/CopyCode";
import { Redirect, Stack, useRouter } from "expo-router";
import { canCreate, isSignedIn } from "@/lib/createGate";
import { FALLBACK_TITLE, LIBRARY_TAB_ROUTE, playlistLabel } from "@/lib/create";
import { MAX_TITLE, cleanTitle } from "@/lib/library/model";
import { charOverage, editEnablesRerecord, linesFromText, rrButtonLabel, rrErrorMessage } from "@/lib/scriptEdit";
import { useAccount } from "../../../src/accountStore";
import { CLOSING } from "@/lib/prompt";
import { type Playback, play } from "../../../src/create/playback";
import { pauseWatch } from "../../../src/create/pauseWatch";
import { canSpeak, leave, newVariation, pickCadence, pickSpeed, pickVoice, renameRecording, save, updateMade, useCreate } from "../../../src/create/session";
import { codeRef, newAttemptId } from "@/lib/attemptId";
import { type FailureRef, failureRef } from "@/lib/failureRef";
import { referenceText } from "../../../src/reference";
import { Button, Gate, useCreateStyles } from "../../../src/create/ui";
import { setBell, useBell } from "../../../src/player/bellStore";
import { MUSIC_ENABLED, useMusic } from "../../../src/player/musicStore";
import { musicPlayer } from "../../../src/seams/music";
import { MUSIC_TRACKS } from "@/lib/music";
import { PlayOptions } from "../../../src/ui/PlayOptions";
import { Screen } from "../../../src/ui/Screen";
import { VoiceSheet } from "../../../src/ui/VoiceSheet";
import { WaitingPhrases } from "../../../src/create/WaitingPhrases";
import { resolveSpeed, resolveCadence } from "@/lib/voice/options";
import { api } from "../../../src/api";
import { ApiError } from "@/lib/api/client";
import { space } from "../../../src/theme";
import { useTheme } from "../../../src/appearanceContext";

// Create, step 3: the recording. Plays it and follows the lines. Without a recording the
// device reads the script, or shows the lines in time.
export default function Recording() {
  const { colors, type: ty } = useTheme();
  const s = useCreateStyles();
  const r = useMemo(() => StyleSheet.create({
    rail: { height: 2, backgroundColor: colors.border, borderRadius: 1 },
    railFill: { height: "100%", backgroundColor: colors.violet, borderRadius: 1 },
    scriptScroll: { maxHeight: 220 },
    scriptLine: { color: colors.text, fontSize: 16, lineHeight: 26, paddingVertical: 4, paddingHorizontal: space.sm, borderRadius: 6 },
    currentLine: { color: colors.text, fontWeight: "600" as const, backgroundColor: colors.nightRaised, borderLeftWidth: 3, borderLeftColor: colors.violet },
    pastLine: { color: colors.muted },
    transport: { alignItems: "center" as const, paddingVertical: space.sm },
    playBtn: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.violet, alignItems: "center" as const, justifyContent: "center" as const, shadowColor: colors.violet, shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0.5, shadowRadius: 16, elevation: 8 },
    playIcon: { color: colors.accentInk, fontSize: 28 },
    chipsRow: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: space.sm },
    chip: { flex: 1, minWidth: 80, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: space.sm, alignItems: "center" as const, backgroundColor: colors.nightRaised },
    chipLabel: { color: colors.muted, fontSize: 11, marginBottom: 2 },
    chipVal: { color: colors.text, fontSize: 13, fontWeight: "600" as const },
    moreBtn: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: space.sm, alignItems: "center" as const, justifyContent: "center" as const, backgroundColor: colors.nightRaised, minWidth: 44 },
    overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: "flex-end" as const },
    sheet: { backgroundColor: colors.nightRaised, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: space.xl, gap: space.md, paddingBottom: 36 },
    grabber: { width: 36, height: 4, borderRadius: 2, backgroundColor: colors.border, alignSelf: "center" as const, marginBottom: space.sm },
    doneBtn: { paddingVertical: space.md, alignItems: "center" as const, borderTopWidth: 1, borderTopColor: colors.border, marginTop: space.sm },
    doneTxt: { color: colors.violet, fontSize: 16, fontWeight: "600" as const },
    recordBtn: { backgroundColor: colors.violet, borderRadius: 12, paddingVertical: 14, alignItems: "center" as const },
    recordBtnTxt: { color: colors.accentInk, fontSize: 16, fontWeight: "600" as const },
    menuItem: { paddingVertical: 14 },
    menuTxt: { color: colors.text, fontSize: 17 },
    menuSep: { height: 1, backgroundColor: colors.border, marginVertical: space.sm },
    deleteBtn: { borderWidth: 1, borderColor: colors.warn, borderRadius: 12, paddingVertical: 14, alignItems: "center" as const },
    deleteBtnTxt: { color: colors.warn, fontSize: 16, fontWeight: "600" as const },
    row: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: space.sm },
    titleRow: { flexDirection: "row" as const, alignItems: "center" as const, gap: 6 },
    titlePencil: { color: colors.muted, fontSize: 14, lineHeight: 22 },
  }), [colors]);
  const c = useCreate();
  const signedIn = isSignedIn(useAccount());
  const router = useRouter();
  const made = c.made;
  const recording = made?.recording;
  const [playing, setPlaying] = useState(false);
  const [paused, setPaused] = useState(false);
  const [idx, setIdx] = useState(-1);
  const [toast, setToast] = useState("");
  const [saving, setSaving] = useState(false);
  const [loop, setLoop] = useState(false);
  const bell = useBell();
  const music = useMusic();
  const stopper = useRef<Playback | null>(null);
  const pausedRef = useRef(false);
  const autoPlayed = useRef(false);

  const [editScript, setEditScript] = useState(() => (made?.lines ?? []).join("\n"));
  const [rerecording, setRerecording] = useState(false);
  // A ref, not state: a second tap can land before the screen re-renders (#615).
  const rrLock = useRef(false);
  const [rrError, setRrError] = useState("");
  /** The failed re-record's reference (attempt id, support code, build), copied by the row under the error. */
  const [rrRef, setRrRef] = useState<FailureRef>({});
  const [rrCode, setRrCode] = useState<string | undefined>(undefined);
  const [prevMade, setPrevMade] = useState<typeof made>(null);
  const [initSpeedStep] = useState(() => c.speedStep);
  const [initCadenceStep] = useState(() => c.cadenceStep);

  // Sheet state
  const [playbackOpen, setPlaybackOpen] = useState(false);
  const [musicOpen, setMusicOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [editingScript, setEditingScript] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [renamingTitle, setRenamingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(made?.title ?? "");
  const [titleError, setTitleError] = useState("");
  const [titleSaving, setTitleSaving] = useState(false);
  const titleEditing = useRef(false);

  const prevLinesRef = useRef<string[]>(made?.lines ?? []);
  useEffect(() => {
    if (!made) return;
    const prev = prevLinesRef.current.join("\n");
    if (editScript === prev) setEditScript(made.lines.join("\n"));
    prevLinesRef.current = made.lines;
  }, [made]); // eslint-disable-line react-hooks/exhaustive-deps

  const commitRename = async () => {
    if (!titleEditing.current) return;
    titleEditing.current = false;
    setRenamingTitle(false);
    const t = cleanTitle(titleDraft);
    if (!t || !made || t === made.title) return;
    setTitleSaving(true);
    try {
      await renameRecording(t);
      setTitleError("");
    } catch (e) {
      setTitleError(e instanceof Error ? e.message : "Could not save title.");
    } finally {
      setTitleSaving(false);
    }
  };

  const scriptDiffers = made ? editEnablesRerecord(made.lines, editScript) : false;
  const over = charOverage(editScript);
  const voiceOverridden = recording?.voiceRoute === "adult";
  const voiceChanged = !voiceOverridden && c.voiceId !== (recording?.voiceId ?? c.voiceId);
  const rrReference = rrRef.supportCode ?? rrRef.attemptId;
  const rrErrorRow = rrError ? (
    <>
      <Text accessibilityRole="alert" style={[s.muted, { color: colors.warn }]}>{rrError}</Text>
      {rrReference ? <CopyCode prefix="Code" code={codeRef(rrReference)} text={referenceText(rrRef)} /> : null}
    </>
  ) : null;
  const speedSupported = !voiceOverridden || deliveryCapabilities(recording!.voiceId).speed;
  const speedChanged = speedSupported && c.speedStep !== (made?.speedStep ?? initSpeedStep);
  const cadenceChanged = (!voiceOverridden || (made?.lines.length ?? 0) > 1) && c.cadenceStep !== (made?.cadenceStep ?? initCadenceStep);
  const canRetryVoice = voiceChanged && c.voiceId === recording?.requestedVoiceId && !scriptDiffers && !speedChanged && !cadenceChanged;
  const needsRerecord = scriptDiffers || speedChanged || cadenceChanged || (voiceChanged && !canRetryVoice);
  const rrBtnLabel = rrButtonLabel(
    scriptDiffers, voiceChanged, c.voiceName,
    speedChanged, resolveSpeed(c.speedStep).label,
    cadenceChanged, resolveCadence(c.cadenceStep).label,
  );

  const pauseNote = useRef(false);
  const clearPauseNote = () => {
    if (!pauseNote.current) return;
    pauseNote.current = false;
    setToast("");
  };
  const watch = useRef(
    pauseWatch(() => {
      pauseNote.current = true;
      setToast("Playback was paused while Neville was in the background. Tap Resume to continue.");
    }),
  ).current;
  const stop = useCallback(() => {
    stopper.current?.stop();
    stopper.current = null;
    pausedRef.current = false;
    watch.reset();
    pauseNote.current = false;
    setPlaying(false);
    setPaused(false);
  }, [watch]);
  useEffect(() => stop, [stop]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (st) => {
      const pb = stopper.current;
      watch.appState(st, !!pb?.active() && !pausedRef.current, pausedRef.current);
      if (Platform.OS === "web" || st !== "background" || !pb?.foregroundOnly || !pb.active()) return;
      stop();
      setToast("Playback stopped when you left Neville. Tap Play to start again.");
    });
    return () => sub.remove();
  }, [stop, watch]);

  const start = () => {
    const m = made;
    if (!m) return;
    stop();
    setToast("");
    setIdx(0);
    setPlaying(true);
    stopper.current = play(m, {
      onLine: setIdx,
      onEnd: () => (setPlaying(false), setPaused(false), setIdx(m.lines.length)),
      onError: (e) => (setPlaying(false), setPaused(false), setToast(e)),
      onPlaying: (p) => ((pausedRef.current = !p), setPaused(!p), p && clearPauseNote(), watch.playing(p)),
      onWarn: setToast,
    }, { loop, bell, music: MUSIC_ENABLED, mc: MUSIC_ENABLED ? musicPlayer : undefined });
  };
  useEffect(() => {
    if (c.making) return;
    if (Platform.OS === "web") return;
    if (autoPlayed.current || !made) return;
    if (stopper.current?.active()) return;
    if (made.gateBlock || (!made.recording && !c.savedId)) return;
    if (!made.recording && !canSpeak()) return;
    start();
    autoPlayed.current = true;
    return () => { stopper.current?.stop(); stopper.current = null; };
  }, []); // safe: runs once on mount; initial `made` is the recording to auto-play; loop/bell/music captured at mount — intentional for cold-start auto-play // eslint-disable-line react-hooks/exhaustive-deps

  if (c.making) return <Redirect href="/create/script" />;
  if (!made) return <Redirect href="/create" />;
  if (!made.recording && !c.savedId) return <Redirect href="/create/script" />;

  const done = idx >= made.lines.length;
  const again = () => { stop(); if (newVariation()) router.back(); };
  const keep = async () => {
    if (saving) return;
    if (c.savedId) return stop(), router.navigate(`/library/${c.savedId}`, { withAnchor: true });
    setSaving(true);
    try { await save(); setToast("Saved to your library."); }
    catch (e) { setToast(e instanceof Error && e.message ? e.message : "Could not save on this device."); }
    setSaving(false);
  };
  const goToPlaylist = async () => {
    if (!c.savedId) {
      if (saving) return;
      setSaving(true);
      try { await save(); }
      catch (e) { setToast(e instanceof Error && e.message ? e.message : "Could not save on this device."); setSaving(false); return; }
      setSaving(false);
    }
    router.navigate(LIBRARY_TAB_ROUTE);
  };
  const back = () => { stop(); leave(); router.dismissTo("/create"); };

  const rerecord = async () => {
    if (rrLock.current || (!scriptDiffers && !voiceChanged && !speedChanged && !cadenceChanged)) return;
    const lines = linesFromText(editScript);
    if (!lines.length) return;
    rrLock.current = true;
    stop();
    setRerecording(true);
    setRrError("");
    setRrRef({});
    setRrCode(undefined);
    const snapshot = made;
    // This re-record's own attempt id, sent with the request, so a failure with no answer still has a reference.
    const attemptId = newAttemptId();
    try {
      const r = await api.rerecord(lines, recording?.voiceRoute === "adult" ? recording.voiceId : c.voiceId, { originalVoiceId: recording?.voiceId, originalLines: made.lines, speedStep: c.speedStep, cadenceStep: c.cadenceStep, tone: c.tone, attemptId });
      await updateMade(r.audio, r.mime, r.voiceId, lines, r.starts, r.lineEnds, r.requestedVoiceId ?? c.voiceId, r.voiceRoute);
      setPrevMade(snapshot);
      setToast("New recording ready. Tap Play to hear it.");
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined;
      const msg = e instanceof ApiError ? e.message : undefined;
      setRrError(rrErrorMessage(code, msg));
      setRrCode(code);
      setRrRef(failureRef(e, { attemptId }));
    } finally {
      rrLock.current = false;
      setRerecording(false);
    }
  };

  const undoNativeRerecord = async () => {
    if (!prevMade?.recording) return;
    const r = prevMade.recording;
    await updateMade(r.audio, r.mime, r.voiceId, prevMade.lines, r.audioStarts, r.audioEnds, r.requestedVoiceId, r.voiceRoute);
    setEditScript(prevMade.lines.join("\n"));
    setPrevMade(null);
    setToast("");
    setRrError("");
  };

  if (rerecording) {
    return (
      <Screen title={made.title}>
        <Stack.Screen options={{ title: "Your recording" }} />
        <Text style={s.muted}>Recording in progress. This takes up to half a minute.</Text>
        <WaitingPhrases />
        <Text style={s.muted}>Keep this screen open.</Text>
      </Screen>
    );
  }

  if (editingScript) {
    return (
      <Screen>
        <Stack.Screen options={{ title: "Edit script" }} />
        <Text style={[s.muted, { fontSize: 12 }]}>✏ Edits are recorded exactly as written.</Text>
        <TextInput
          accessibilityLabel="Script"
          value={editScript}
          onChangeText={(t) => { setEditScript(t); setRrError(""); }}
          multiline
          style={[s.card, { color: colors.text, minHeight: 120, textAlignVertical: "top", lineHeight: 22, padding: space.md, ...(scriptDiffers ? { borderColor: colors.accentText } : {}) }]}
          editable={!playing}
        />
        {scriptDiffers && over > 0 ? <Text style={[s.muted, { color: colors.warn, fontSize: 12 }]}>{over} char{over !== 1 ? "s" : ""} to cut.</Text> : null}
        {needsRerecord || recording ? (
          <Button label={needsRerecord ? rrBtnLabel : "Record this"} onPress={() => { setEditingScript(false); if (needsRerecord) void rerecord(); }} disabled={playing || over > 0} />
        ) : null}
        {canRetryVoice ? <Button small label="Re-record with selected voice" onPress={() => { setEditingScript(false); void rerecord(); }} disabled={playing || over > 0} /> : null}
        {prevMade && !needsRerecord ? (
          <Button small label="Undo re-record" onPress={() => void undoNativeRerecord()} />
        ) : null}
        {rrErrorRow}
        {!made.recording && made.attemptId ? (
          <CopyCode prefix="Code" code={codeRef(made.attemptId)} text={referenceText(made)} />
        ) : null}
        <Button small label="Done" onPress={() => setEditingScript(false)} />
      </Screen>
    );
  }

  const progress = done ? 1 : idx >= 0 ? idx / made.lines.length : 0;
  const musicChoice = music?.choice ?? "none";
  const musicLabel = musicChoice !== "none"
    ? (MUSIC_TRACKS.find((t) => t.id === musicChoice)?.title ?? "On")
    : "Off";

  return (
    <>
      <Screen>
        <Stack.Screen options={{ title: "Your recording" }} />
        {/* Title */}
        {renamingTitle ? (
          <TextInput
            accessibilityLabel="Recording title"
            value={titleDraft}
            onChangeText={setTitleDraft}
            onBlur={commitRename}
            onSubmitEditing={commitRename}
            onKeyPress={({ nativeEvent }) => {
              if (nativeEvent.key === "Escape") {
                titleEditing.current = false;
                setRenamingTitle(false);
              }
            }}
            autoFocus
            selectTextOnFocus
            maxLength={MAX_TITLE}
            returnKeyType="done"
            style={[ty.h1, { borderBottomWidth: 1, borderBottomColor: colors.accentText, paddingBottom: 2 }]}
          />
        ) : (
          <Pressable accessibilityRole="button" accessibilityLabel="Edit title" disabled={titleSaving} onPress={() => { setTitleDraft(made.title); setTitleError(""); titleEditing.current = true; setRenamingTitle(true); }}>
            <View style={r.titleRow}>
              <Text accessibilityRole="header" style={[ty.h1, { flex: 1 }]}>{made.title}</Text>
              <Text style={r.titlePencil} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">✏</Text>
            </View>
          </Pressable>
        )}
        {made.title === FALLBACK_TITLE ? <Text style={s.muted}>Tap the title to rename this recording.</Text> : null}
        {titleError ? <Text accessibilityRole="alert" style={[s.muted, { color: colors.warn }]}>{titleError}</Text> : null}
        <Text style={s.line}>{recording?.voiceName ?? c.voiceName}{speedSupported ? ` · ${resolveSpeed(made.speedStep ?? c.speedStep).label}` : ""}</Text>

        {/* Progress */}
        <View style={r.rail}><View style={[r.railFill, { width: `${Math.round(progress * 100)}%` as `${number}%` }]} /></View>

        {/* Full script with current line highlighted */}
        <ScrollView style={r.scriptScroll} nestedScrollEnabled>
          {made.lines.map((line, i) => (
            <Text
              key={i}
              accessibilityRole={i === idx ? "text" : undefined}
              accessibilityLiveRegion={i === idx ? "polite" : "none"}
              style={[r.scriptLine, i === idx && r.currentLine, i < idx && r.pastLine]}
            >
              {line}
            </Text>
          ))}
          {done ? <Text style={[r.scriptLine, r.pastLine]}>{CLOSING}</Text> : null}
        </ScrollView>

        {rrErrorRow}
        {toast ? <Text accessibilityRole="alert" style={s.muted}>{toast}</Text> : null}

        {/* Transport */}
        <View style={r.transport}>
          {paused ? (
            <Pressable style={r.playBtn} accessibilityRole="button" accessibilityLabel="Resume"
              onPress={() => { setPaused(false); clearPauseNote(); stopper.current?.resume(); }}>
              <Text style={r.playIcon}>▶</Text>
            </Pressable>
          ) : playing ? (
            <Pressable style={r.playBtn} accessibilityRole="button" accessibilityLabel="Stop" onPress={stop}>
              <Text style={r.playIcon}>■</Text>
            </Pressable>
          ) : (
            <Pressable style={r.playBtn} accessibilityRole="button" accessibilityLabel={done ? "Play again" : "Play"} onPress={start}>
              <Text style={r.playIcon}>▶</Text>
            </Pressable>
          )}
        </View>

        {/* Chips row */}
        <View style={r.chipsRow}>
          <Pressable style={r.chip} onPress={() => setPlaybackOpen(true)} accessibilityRole="button" accessibilityLabel={`Playback: ${loop ? "Loop" : "Once"}`}>
            <Text style={r.chipLabel}>Playback</Text>
            <Text style={r.chipVal}>{loop ? "Loop" : "Once"}</Text>
          </Pressable>
          {MUSIC_ENABLED ? (
            <Pressable style={r.chip} onPress={() => setMusicOpen(true)} accessibilityRole="button" accessibilityLabel={`Music: ${musicLabel}`}>
              <Text style={r.chipLabel}>Music</Text>
              <Text style={r.chipVal}>{musicLabel}</Text>
            </Pressable>
          ) : null}
          <Pressable style={r.chip} onPress={() => setVoiceOpen(true)} accessibilityRole="button" accessibilityLabel={`Voice: ${c.voiceName}`}>
            <Text style={r.chipLabel}>Voice</Text>
            <Text style={r.chipVal} numberOfLines={1}>{c.voiceName}</Text>
          </Pressable>
          <Pressable style={r.moreBtn} onPress={() => setMoreOpen(true)} accessibilityRole="button" accessibilityLabel="More options">
            <Text style={r.chipVal}>⋯</Text>
          </Pressable>
        </View>

        {!made.recording && !canSpeak() ? <Text style={s.muted}>No built-in speech; lines shown in time instead.</Text> : null}
        {c.gate || done || !canCreate(signedIn, c.used) ? <Gate signedIn={signedIn} /> : null}
        <View style={s.row}>
          <Button small label={c.savedId ? "✓ Saved · Open" : saving ? "Saving…" : "Save"} onPress={keep} />
          <Button small label={playlistLabel(c.savedId ?? "")} disabled={saving} onPress={goToPlaylist} />
        </View>
      </Screen>

      {/* Playback + music sheet */}
      <Modal visible={playbackOpen || musicOpen} transparent animationType="slide" onRequestClose={() => { setPlaybackOpen(false); setMusicOpen(false); }}>
        <View style={r.overlay}>
          <Pressable style={{ flex: 1 }} onPress={() => { setPlaybackOpen(false); setMusicOpen(false); }} />
          <View style={r.sheet}>
            <View style={r.grabber} />
            <PlayOptions loop={{ value: loop, onChange: setLoop }} bell={{ value: bell, onChange: (v) => void setBell(v), disabled: !loop }} />
            <Pressable onPress={() => { setPlaybackOpen(false); setMusicOpen(false); }} style={r.doneBtn} accessibilityRole="button">
              <Text style={r.doneTxt}>Done</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Voice sheet */}
      <VoiceSheet
        visible={voiceOpen} onClose={() => setVoiceOpen(false)}
        voiceId={voiceOverridden ? recording!.voiceId : c.voiceId} voiceName={c.voiceName} fixedVoiceName={voiceOverridden ? recording?.voiceName : undefined} speedStep={c.speedStep} cadenceStep={c.cadenceStep}
        disabled={playing || rerecording}
        onPickVoice={(id) => void pickVoice(id)} onPickSpeed={(id) => void pickSpeed(id)} onPickCadence={(id) => void pickCadence(id)}
        footer={((voiceChanged && !voiceOverridden) || speedChanged || cadenceChanged) ? (
          <>
            {canRetryVoice ? <Button label="Record this" onPress={() => setVoiceOpen(false)} /> : null}
            <Pressable style={[r.recordBtn, (playing || rerecording) && { opacity: 0.45 }]} onPress={() => { setVoiceOpen(false); void rerecord(); }} disabled={playing || rerecording} accessibilityRole="button" accessibilityLabel={voiceOverridden ? "Re-record with these settings" : "Record with this voice"}>
              <Text style={r.recordBtnTxt}>{voiceOverridden ? "Re-record with these settings" : "Record with this voice"}</Text>
            </Pressable>
          </>
        ) : null}
      />

      {/* More menu */}
      <Modal visible={moreOpen} transparent animationType="slide" onRequestClose={() => setMoreOpen(false)}>
        <View style={r.overlay}>
          <Pressable style={{ flex: 1 }} onPress={() => setMoreOpen(false)} />
          <View style={r.sheet}>
            <View style={r.grabber} />
            {c.savedId ? (
              <Pressable style={r.menuItem} onPress={() => { setMoreOpen(false); router.navigate(`/library/${c.savedId}`); }} accessibilityRole="button">
                <Text style={r.menuTxt}>Deepen</Text>
              </Pressable>
            ) : null}
            <Pressable style={r.menuItem} onPress={() => { setMoreOpen(false); setEditingScript(true); }} accessibilityRole="button">
              <Text style={r.menuTxt}>Edit script</Text>
            </Pressable>
            <Pressable style={r.menuItem} onPress={() => { setMoreOpen(false); again(); }} accessibilityRole="button">
              <Text style={r.menuTxt}>Write a new script</Text>
            </Pressable>
            <View style={r.menuSep} />
            <Pressable style={r.menuItem} onPress={() => { setMoreOpen(false); setConfirmDelete(true); }} accessibilityRole="button">
              <Text style={[r.menuTxt, { color: colors.warn }]}>Delete</Text>
            </Pressable>
            <Pressable onPress={() => setMoreOpen(false)} style={r.doneBtn} accessibilityRole="button">
              <Text style={r.doneTxt}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Delete confirmation */}
      {confirmDelete ? (
        <Modal visible transparent animationType="fade" onRequestClose={() => setConfirmDelete(false)}>
          <View style={[r.overlay, { justifyContent: "center", padding: space.xl }]}>
            <View style={r.sheet}>
              <Text style={ty.body}>Delete "{made.title}" from this device? This cannot be undone.</Text>
              <Pressable style={r.deleteBtn} accessibilityRole="button" accessibilityLabel="Delete for good" onPress={() => { setConfirmDelete(false); if (c.savedId) router.navigate(`/library/${c.savedId}` as never); else back(); }}>
                <Text style={[r.deleteBtnTxt]}>Delete for good</Text>
              </Pressable>
              <Button small label="Keep" onPress={() => setConfirmDelete(false)} />
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  );
}

