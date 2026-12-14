import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Modal, Pressable, ScrollView, Share, StyleSheet, Switch, Text, TextInput, TouchableOpacity, type ScrollViewInstance, View } from "react-native";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { MAX_TITLE, type Manifestation, applyRename, cleanTitle, doneMessage, linesFromText, sameLines } from "@/lib/library/model";
import { displayTitle } from "@/lib/script";
import { isEditScriptGated, isLibraryPlayAllowed, needsRecordingFirst, shouldShowPaywall } from "@/lib/paywall";
import { createDisabledWhileCreditsLoading, isSignedIn, shouldGateDeepenPanel } from "@/lib/createGate";
import { codeRef, copyLine } from "@/lib/attemptId";
import { FALLBACK_TITLE, lineForProgress, resolveLineStarts } from "@/lib/create";
import { buildQueue, gapClip, roundAt } from "@/lib/playerQueue";
import { planSession } from "@/lib/session/planSession";
import { library } from "../../../src/seams/library";
import { audio } from "../../../src/seams/audio";
import { kv } from "../../../src/seams/kv";
import { markTitleOnlyChange, nowPlaying, playAll, useNowPlaying } from "../../../src/player/nowPlayingStore";
import { inOrder } from "../../../src/player/copies";
import { MUSIC_ENABLED } from "../../../src/player/musicStore";
import { DEMO_ID, demoAudioUri } from "../../../src/player/demo";
import { LOOP_GAP_MS, loopQueue, playerGapName } from "../../../src/player/loop";
import {
  DEFAULT_LOOPS,
  DEFAULT_SESSION_MODE,
  DEFAULT_TIME,
  MAX_LOOPS,
  SESSION_MODES,
  TIME_OPTIONS,
  makeSessionStore,
  type SessionMode,
} from "../../../src/player/sessionStore";
import { Button } from "../../../src/ui/Button";
import { CurrentLinePanel } from "../../../src/ui/CurrentLinePanel";
import { RecordingTabs, type RecordingTab } from "../../../src/ui/RecordingTabs";
import { DeepenPanel } from "../../../src/components/DeepenPanel";
import { PlayOptions } from "../../../src/ui/PlayOptions";
import { Screen } from "../../../src/ui/Screen";
import { radius, space } from "../../../src/theme";
import { useTheme, type ThemeColors } from "../../../src/appearanceContext";
import { ImageGallery } from "../../../src/image/Gallery";
import { useAccountView } from "../../../src/accountStore";
import { PAYWALL_ENABLED } from "../../../src/config";
import { fetchCredits, refreshCredits, settleCreditsAfterPurchase, useCredits } from "../../../src/creditsStore";
import { purchaseClient } from "../../../src/paywall/purchaseClient";
import { PaywallSheet } from "../../../src/paywall/PaywallSheet";
import { editSaved, initSession, startRecording, useRerecordState } from "../../../src/rerecordSession";
import { api } from "../../../src/api";
import { queueAndReplayEditCount, replayPendingEditCount } from "@/lib/library/editCountSync";
import { computeFailMessage } from "@/lib/rerecordState";
import { VoiceSection } from "../../../src/ui/VoiceSection";
import { VoiceSheet } from "../../../src/ui/VoiceSheet";
import { RerecordFailureFeedback } from "../../../src/ui/RerecordFailureFeedback";
import { DEFAULT_CADENCE_STEP, DEFAULT_SPEED_STEP, resolveCadence, resolveSpeed, type CadenceStep, type SpeedStep } from "@/lib/voice/options";
import { resolveVoice } from "@/lib/voices";

/** Off unless the build sets EXPO_PUBLIC_IMAGES=1. */
const IMAGES_ENABLED = process.env.EXPO_PUBLIC_IMAGES === "1";

const SESSION_LABEL: Record<SessionMode, string> = {
  "until-stopped": "Until I stop",
  loops: "Loops",
  time: "Time",
};

const sessionStore = makeSessionStore(kv);

export default function LibraryDetail() {
  const { colors, type, scheme } = useTheme();
  const tc = colors;
  const s = useMemo(() => makeDetailStyles(colors), [colors]);
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { account } = useAccountView();
  const signedIn = isSignedIn(account);
  const toLibrary = () => router.dismissTo("/library");
  const [m, setM] = useState<Manifestation | null | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");
  const [script, setScript] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [msg, setMsg] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [renameText, setRenameText] = useState("");
  const [renameMsg, setRenameMsg] = useState("");
  const [paywallOpen, setPaywallOpen] = useState(false);
  const [creditsError, setCreditsError] = useState(false);
  const [deepenIsActive, setDeepenIsActive] = useState(false);
  const [playbackOpen, setPlaybackOpen] = useState(false);
  const [selectedTab, setSelectedTab] = useState<RecordingTab>("session");
  const [reducedMotion, setReducedMotion] = useState(true);
  const deleting = useRef(false);
  const pageScrollRef = useRef<ScrollViewInstance | null>(null);
  const [rrVoiceId, setRrVoiceId] = useState<string | null>(null);
  const [rrSpeed, setRrSpeed] = useState<SpeedStep>(DEFAULT_SPEED_STEP);
  const [rrCadence, setRrCadence] = useState<CadenceStep>(DEFAULT_CADENCE_STEP);
  const [voiceSheetOpen, setVoiceSheetOpen] = useState(false);
  const [bellOn, setBellOn] = useState(true);
  const [sessionMode, setSessionMode] = useState<SessionMode>(DEFAULT_SESSION_MODE);
  const [sessionTarget, setSessionTarget] = useState<number>(DEFAULT_TIME);
  const picked = useRef(false);
  const [voice, setVoice] = useState<{ src: string; seconds: number } | null>(null);
  const lastLineRef = useRef(0);
  const np = useNowPlaying();
  const credits = useCredits();
  const rrState = useRerecordState(id);

  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReducedMotion).catch(() => {});
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReducedMotion);
    return () => sub.remove();
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (PAYWALL_ENABLED) { setCreditsError(false); void fetchCredits().catch(() => setCreditsError(true)); }
    }, []),
  );

  useEffect(() => {
    let live = true;
    const load = () =>
      library.get(id).then(
        (x) => live && !(deleting.current && !x) && setM(x),
        () => live && !deleting.current && setM(null),
      );
    void load();
    const off = library.subscribe(load);
    return () => { live = false; off(); };
  }, [id]);

  // Recover a prior failed edit as soon as this recording is opened again.
  useEffect(() => {
    if (signedIn) void replayPendingEditCount(id, kv, api.library.notifyScriptEdit);
  }, [id, signedIn]);

  useEffect(() => {
    if (m != null) {
      initSession(id, m.hasAudio);
      setRrVoiceId(m.voiceId || null);
      setRrSpeed(resolveSpeed(m.speedStep).id);
      setRrCadence(resolveCadence(m.cadenceStep).id);
    }
  }, [id, m]);

  useEffect(() => {
    if (!m?.hasAudio) { setVoice(null); return; }
    let live = true;
    setVoice(null);
    lastLineRef.current = 0;
    void audio.configure().catch(() => {});
    picked.current = false;
    void sessionStore.readMode().then((mode) => {
      if (!live || picked.current) return;
      setSessionMode(mode);
      void sessionStore.readTarget(mode).then((t) => live && !picked.current && setSessionTarget(t));
    });
    const demo = m.id === DEMO_ID;
    const own = (u: string | null) =>
      inOrder(() => (u && live ? audio.keep("player-voice", u) : Promise.resolve(null)));
    void (async () => {
      const src = await (demo ? demoAudioUri() : library.audioUri(m.id).then(own)).catch(() => null);
      if (src) { const seconds = await audio.duration(src); if (live) setVoice({ src, seconds }); }
    })();
    return () => void (live = false);
  }, [m?.id, m?.hasAudio]);

  useEffect(() => {
    if (rrState.status === "no_credits" && PAYWALL_ENABLED && shouldShowPaywall(credits)) setPaywallOpen(true);
  }, [rrState.status, credits]);

  // Every hook sits above the early returns below. A hook after them runs only once the item
  // has loaded, so React sees more hooks than on the first render and the screen crashes (#516).
  const lines = m?.lines;
  const starts = useMemo(() => resolveLineStarts(m?.lineStarts, lines ?? []), [m?.lineStarts, lines]);

  if (m === undefined) return <Screen />;
  if (m === null) {
    return (
      <Screen title="Not found">
        <Text style={type.muted}>This item is not saved on this device.</Text>
        <Button label="Back to the library" onPress={() => toLibrary()} />
      </Screen>
    );
  }
  const recording: Manifestation = m;

  // ─── Derived playback values ───────────────────────────────────────────────

  const mine = np.id === m.id;
  const inPlaylist = np.id === "all";
  // In playlist mode np.id is "all"; np.itemId is the single source of truth set alongside title.
  const playlistActive = inPlaylist && np.itemId === m.id && (np.status === "playing" || np.status === "stopped-mid");
  const playPhase = mine && (np.status === "playing" || np.status === "stopped-mid") ? np.status : "idle";
  const active = playPhase !== "idle";
  const busy = mine && np.status === "preparing";

  if ((mine && active) || playlistActive) {
    const l = lineForProgress(np.index, np.progress, starts);
    if (l !== null) lastLineRef.current = l;
  }
  const currentLine: number | null = (mine && active) || playlistActive ? lastLineRef.current : null;

  const plan = (() => {
    const v = voice;
    if (!v || sessionMode === "until-stopped") return null;
    const gapSec = LOOP_GAP_MS / 1000;
    return planSession([v.seconds + gapSec], sessionMode, sessionTarget, undefined, gapSec);
  })();

  const at = roundAt(mine ? np.index : 0);
  const loopsLeft = active && plan?.loops != null ? Math.max(0, plan.loops - at.round + (at.inGap ? 0 : 1)) : null;
  const shownLoop = sessionMode === "until-stopped";
  const rawNote = mine && np.status === "idle" ? np.note : "";
  const note = rawNote === "Finished." ? "Session complete." : rawNote;

  // Queue strip data for playlist context (AT-3).
  const queuePos = inPlaylist ? np.position : null;
  const queueTotal = inPlaylist ? np.total : null;
  // Look up next item from the playing session's own Prepared — never from the prefetch queue.
  const nextAt = inPlaylist ? nowPlaying.atIndex(np.index + 2) : null;
  const hasNextItem = inPlaylist && ((np.loop && np.total > 1) || (queuePos !== null && queueTotal !== null && queuePos < queueTotal));

  // ─── Playback helpers ──────────────────────────────────────────────────────

  const pickMode = (mode: SessionMode) => {
    picked.current = true;
    setSessionMode(mode);
    void sessionStore.writeMode(mode);
    const t = mode === "loops" ? DEFAULT_LOOPS : DEFAULT_TIME;
    setSessionTarget(t);
    void sessionStore.writeTarget(t);
  };

  const pickTarget = (t: number) => { setSessionTarget(t); void sessionStore.writeTarget(t); };

  const play = () => {
    if (!isLibraryPlayAllowed(credits)) return; // N645 regression guard — never true; test N645 fails if this ever blocks
    const v = voice;
    if (!v) return;
    const item = m;
    const looping = sessionMode === "until-stopped";
    const repeats = plan?.loops != null ? plan.loops - 1 : 0;
    void nowPlaying.play({
      id: item.id,
      title: item.title || "Neville",
      route: `/library/${item.id}`,
      empty: "",
      prepare: async () => {
        const hasGap = looping || repeats > 0;
        const gap = hasGap ? await audio.save(playerGapName(looping, bellOn), gapClip(bellOn, LOOP_GAP_MS), "audio/wav") : "";
        const clips = looping
          ? loopQueue("one", [], item.id, gap, { id: item.id, src: v.src, title: item.title }).clips
          : buildQueue(v.src, gap, repeats);
        const total = plan?.loops ?? 1;
        return { clips, loop: looping, music: MUSIC_ENABLED, at: (i) => ({ title: item.title, position: roundAt(i).round, total, itemId: item.id }) };
      },
    });
  };

  // jobFrom(id) starts the queue from the item AFTER id; pass m.id to land on the next item.
  const skipToNext = () => { void nowPlaying.play(playAll.jobFrom(m.id)); };
  const skipToPrev = () => {
    // Look up two items back in the playing session's own queue (not the prefetch snapshot).
    const twoBeforeId = np.index >= 4 ? (nowPlaying.atIndex(np.index - 4)?.itemId ?? null) : null;
    void nowPlaying.play(playAll.jobFrom(twoBeforeId));
  };

  // ─── Edit helpers ──────────────────────────────────────────────────────────

  const newLines = linesFromText(script);
  const scriptChanged = editing && !sameLines(newLines, m.lines);
  const losesAudio = scriptChanged && m.hasAudio;

  const startEdit = () => { setTitle(m.title); setScript(m.lines.join("\n")); setMsg(""); setEditing(true); };
  const handleEditScript = () => {
    if (PAYWALL_ENABLED && signedIn && isEditScriptGated(credits)) { setPaywallOpen(true); } else { startEdit(); }
  };

  const save = async () => {
    if (!newLines.length) return setMsg("The script needs at least one line.");
    const editCount = scriptChanged ? (m.editCount ?? 0) + 1 : (m.editCount ?? 0);
    const next: Manifestation = { ...m, title: cleanTitle(title) || m.title, lines: newLines, updatedAt: Date.now(), editCount };
    try {
      await library.save(next, undefined);
      setM(next);
      setEditing(false);
      if (scriptChanged) {
        editSaved(id);
        setMsg("");
        if (signedIn) {
          void queueAndReplayEditCount(id, editCount, kv, api.library.notifyScriptEdit);
        }
      } else { setMsg("Saved."); }
    } catch (e) { setMsg(e instanceof Error ? e.message : "Could not save. The device may be full."); }
  };

  const saveRename = async () => {
    const next = applyRename(m, renameText);
    if (!next) { setRenameMsg("Title cannot be empty."); return; }
    const cancelTitleOnly = markTitleOnlyChange();
    try {
      await library.save(next, undefined);
      setM(next);
      playAll.setItemTitle(m.id, next.title);
      if (mine && active) nowPlaying.setTitle(next.title);
      else if (playlistActive) nowPlaying.setTitleForId(m.id, next.title);
      setRenaming(false);
      setRenameMsg("");
    } catch (e) {
      cancelTitleOnly(); // clear the flag; the library subscriber never fired (#728-F3)
      setRenameMsg(e instanceof Error ? e.message : "Could not save.");
    }
  };

  const remove = async () => {
    deleting.current = true;
    try { await library.remove(m.id); toLibrary(); }
    catch (e) { deleting.current = false; setMsg(e instanceof Error ? e.message : "Could not delete."); }
  };

  const recordLabel = !PAYWALL_ENABLED ? "Record" : (credits?.paywallEnabled && !credits.unlimited ? "Record · 1 recording" : "Record");
  const chargeMessage = rrState.balance === "unlimited" ? "Unlimited recordings." : rrState.balance !== null ? `1 recording used. ${rrState.balance} left.` : "1 recording used.";
  const failMessage = computeFailMessage(rrState.failReason, rrState.creditReturned);
  const noCreditsMessage = !PAYWALL_ENABLED || shouldShowPaywall(credits) ? "" : "You have no recordings left. Get more to keep going.";
  const isRecording = rrState.status === "recording";
  const deepenNeedsGate = shouldGateDeepenPanel(credits, signedIn, PAYWALL_ENABLED, creditsError, false);
  const deepenLoading = createDisabledWhileCreditsLoading(credits, signedIn, PAYWALL_ENABLED, creditsError);

  const paywallSheet = PAYWALL_ENABLED && paywallOpen && credits !== null && shouldShowPaywall(credits) ? (
    <PaywallSheet credits={credits} purchaseClient={purchaseClient} onClose={() => setPaywallOpen(false)} onPurchased={() => { setPaywallOpen(false); void settleCreditsAfterPurchase(credits.balance); }} />
  ) : null;

  // ─── Edit screen (full script visible here only — AT-6) ───────────────────

  if (editing) {
    return (
      <>
        <Screen title="Edit script">
          <Text style={type.muted}>Title</Text>
          <TextInput accessibilityLabel="Title" value={title} onChangeText={setTitle} maxLength={MAX_TITLE} style={s.input} placeholderTextColor={colors.muted} />
          <Text style={type.muted}>Script, one line per row</Text>
          <TextInput accessibilityLabel="Script" value={script} onChangeText={setScript} multiline style={[s.input, s.area]} placeholderTextColor={colors.muted} />
          {losesAudio ? <Text style={s.warn}>The existing recording plays until you re-record with the new script.</Text> : null}
          <View style={s.acts}>
            <Button kind="primary" label="Save" onPress={save} />
            <Button label="Cancel" onPress={() => { setEditing(false); setMsg(""); }} />
          </View>
          <Text accessibilityLiveRegion="polite" style={type.muted}>{msg}</Text>
        </Screen>
        {paywallSheet}
      </>
    );
  }

  // ─── Option 2 play hero (pinned) ──────────────────────────────────────────

  const sessInfo = active ? (shownLoop ? `Repeating${at.inGap ? " · pause" : ""}` : loopsLeft !== null ? `${loopsLeft} left` : np.total > 1 ? `${at.round} of ${np.total}` : "Playing") : null;

  const hero = (
    <View style={s.hero}>
      <View style={s.titleRow}>
        {active || playlistActive ? <View style={s.dot} /> : null}
        <Text style={s.h1} accessibilityRole="header" numberOfLines={1}>{displayTitle(m.title) || "Untitled"}</Text>
        <Pressable style={s.renameBtn} accessibilityRole="button" accessibilityLabel="Rename recording" onPress={() => { setRenameText(m.title); setRenameMsg(""); setRenaming(true); }}>
          <Text style={s.renameBtnText}>✏</Text>
        </Pressable>
      </View>
      <Text style={type.muted} numberOfLines={1}>
        {m.voiceName || "Voice"}{active && sessInfo ? ` · ${sessInfo}` : ` · Saved ${new Date(m.createdAt).toLocaleDateString()}`}
      </Text>
      <View style={s.progress}>
        <View style={[s.progressFill, { width: `${Math.round(((mine || playlistActive) ? np.progress : 0) * 100)}%` as `${number}%` }]} />
      </View>
      {/* The speaking line is deliberately before transport: Mockup A's fixed reading hierarchy. */}
      <CurrentLinePanel
        line={currentLine !== null ? (m.lines[currentLine] ?? m.lines[0] ?? "Ready when you are.") : (m.lines[0] ?? "Ready when you are.")}
        railFill={(mine || playlistActive) ? np.progress : 0}
        phase={active || playlistActive ? "speaking" : "next"}
        reducedMotion={reducedMotion}
      />
      {/* Transport */}
      {rrState.status !== "recording" && rrState.status !== "charged" ? (
        playlistActive ? (
          np.status === "stopped-mid" ? (
            <View style={s.transport}>
              <View style={s.transportFlex}><Button kind="primary" label="Resume" onPress={() => nowPlaying.resume()} /></View>
              <Button label="Start over" onPress={() => nowPlaying.stop()} />
            </View>
          ) : (
            <View style={s.transport}>
              <Pressable style={s.skipBtn} accessibilityRole="button" accessibilityLabel="Previous" onPress={skipToPrev}>
                <Text style={s.chipText}>⏮</Text>
              </Pressable>
              <View style={s.transportFlex}><Button label="Stop" onPress={() => nowPlaying.pause()} /></View>
              <Pressable style={[s.skipBtn, !hasNextItem && s.off]} accessibilityRole="button" accessibilityLabel="Next" disabled={!hasNextItem} onPress={skipToNext}>
                <Text style={s.chipText}>⏭</Text>
              </Pressable>
            </View>
          )
        ) : np.id === m.id && (np.status === "playing" || np.status === "stopped-mid") ? (
          <View style={s.transport}>
            {np.status === "stopped-mid" ? (
              <>
                <View style={s.transportFlex}><Button kind="primary" label="Resume" onPress={() => nowPlaying.resume()} /></View>
                <Button label="Start over" onPress={() => nowPlaying.stop()} />
              </>
            ) : (
              <View style={s.transportFlex}><Button label="Stop" onPress={() => nowPlaying.pause()} /></View>
            )}
          </View>
        ) : (
          <View style={s.transport} testID="library-play-transport">
            <View style={s.transportFlex}><Button kind="primary" label="Play" disabled={!voice || !isLibraryPlayAllowed(credits)} onPress={play} /></View>
          </View>
        )
      ) : null}
      <RecordingTabs selected={selectedTab} onSelect={setSelectedTab} />
    </View>
  );

  const tabPanel = selectedTab === "session" ? (
    <View style={s.tabPanel} testID="recording-tab-session">
      <Text style={type.muted}>Session</Text>
      <View style={s.row} accessibilityRole="radiogroup" accessibilityLabel="Session length">
        {SESSION_MODES.map((mode) => <Pressable key={mode} disabled={active || busy} style={[s.chip, sessionMode === mode && s.on]} accessibilityRole="radio" accessibilityState={{ selected: sessionMode === mode }} onPress={() => pickMode(mode)}><Text style={s.chipText}>{SESSION_LABEL[mode]}</Text></Pressable>)}
      </View>
      {sessionMode !== "until-stopped" && !active ? <View style={[s.row, s.spread]}><Pressable style={s.chip} accessibilityLabel="Decrease session target" onPress={() => pickTarget(Math.max(1, sessionTarget - 1))}><Text style={s.chipText}>−</Text></Pressable><Text style={type.body}>{sessionTarget} {sessionMode === "time" ? "min" : "loops"}</Text><Pressable style={s.chip} accessibilityLabel="Increase session target" onPress={() => pickTarget(sessionMode === "loops" ? Math.min(MAX_LOOPS, sessionTarget + 1) : sessionTarget + 1)}><Text style={s.chipText}>+</Text></Pressable></View> : null}
      <View style={[s.row, s.spread]}><Text style={type.muted}>Bell between plays</Text><Switch accessibilityLabel="A soft bell between plays" value={bellOn} onValueChange={setBellOn} disabled={active} /></View>
    </View>
  ) : selectedTab === "music" ? (
    <View style={s.tabPanel} testID="recording-tab-music">
      {MUSIC_ENABLED ? <PlayOptions /> : <Text style={type.muted}>Background music is unavailable in this build.</Text>}
    </View>
  ) : selectedTab === "voice" ? (
    <View style={s.tabPanel} testID="recording-tab-voice">
      {(rrState.status === "saved_not_recorded" || rrState.status === "idle" || rrState.status === "failed" || rrState.status === "no_credits") && !isRecording ? <Button kind="primary" label={recordLabel} onPress={() => void startRecording({ ...m, voiceId: rrVoiceId ?? m.voiceId, speedStep: rrSpeed, cadenceStep: rrCadence })} /> : null}
      {rrState.status === "recording" ? <Text accessibilityLiveRegion="polite" style={type.muted}>Recording in progress. This takes up to half a minute.</Text> : null}
      {rrState.status === "charged" ? <Text accessibilityLiveRegion="polite" style={type.muted}>{chargeMessage}</Text> : null}
      {rrState.status === "done" ? <Text accessibilityLiveRegion="polite" style={type.muted}>{doneMessage(recording.editCount)}</Text> : null}
      {rrState.status === "failed" ? <RerecordFailureFeedback message={failMessage} hint={rrState.failHint} failCode={rrState.failCode} supportCode={rrState.supportCode} attemptId={rrState.attemptId} onEditScript={handleEditScript} onCopy={() => void Share.share({ message: copyLine(rrState.attemptId ?? rrState.supportCode ?? "") })} /> : null}
      <Button label={`Voice: ${resolveVoice(rrVoiceId ?? m.voiceId).name}`} onPress={() => setVoiceSheetOpen(true)} />
      <VoiceSheet
        visible={voiceSheetOpen}
        onClose={() => setVoiceSheetOpen(false)}
        voiceId={rrVoiceId ?? m.voiceId}
        voiceName={resolveVoice(rrVoiceId ?? m.voiceId).name}
        speedStep={rrSpeed}
        cadenceStep={rrCadence}
        disabled={isRecording}
        onPickVoice={setRrVoiceId}
        onPickSpeed={setRrSpeed}
        onPickCadence={setRrCadence}
      />
    </View>
  ) : (
    <View style={s.tabPanel} testID="recording-tab-edit">
      <Button label="Edit full script" onPress={handleEditScript} disabled={isRecording} />
      <Button label="Deepen" disabled={isRecording || confirming || deepenLoading} onPress={() => deepenNeedsGate ? setPaywallOpen(true) : setDeepenIsActive(true)} />
      {confirming ? <View style={s.acts}><Text style={type.muted}>Delete this recording from this device?</Text><Button kind="danger" label="Delete for good" onPress={remove} /><Button label="Keep" onPress={() => setConfirming(false)} /></View> : <Button kind="danger" label="Delete" onPress={() => setConfirming(true)} />}
    </View>
  );

  // ─── Main scrollable content ───────────────────────────────────────────────

  return (
    <>
      <Stack.Screen options={{ title: m.title ?? "Recording" }} />
      {renaming ? (
        <Modal transparent animationType="fade" onRequestClose={() => setRenaming(false)}>
          <View style={s.renameOverlay}>
            <View style={s.renameDialog}>
              <Text style={s.renameDialogTitle}>Rename recording</Text>
              <TextInput
                accessibilityLabel="Recording title"
                value={renameText}
                onChangeText={setRenameText}
                maxLength={MAX_TITLE}
                style={s.input}
                placeholderTextColor={colors.muted}
                autoFocus
                selectTextOnFocus
              />
              {renameMsg ? <Text accessibilityLiveRegion="polite" style={s.warn}>{renameMsg}</Text> : null}
              <View style={s.acts}>
                <Button kind="primary" label="Save" onPress={saveRename} />
                <Button label="Cancel" onPress={() => { setRenaming(false); setRenameMsg(""); }} />
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
      <Screen hero={hero} scrollRef={pageScrollRef} scrollEnabled={deepenIsActive} fill>
        {tabPanel}
        {deepenIsActive ? <DeepenPanel key={recording.id} m={recording} disabled={isRecording || confirming} initiallyOpen scrollRef={pageScrollRef} onDone={(vid) => router.navigate(`/library/${vid}`)} onClose={() => setDeepenIsActive(false)} /> : null}
        {false ? <>
        {recording.title === FALLBACK_TITLE ? (
          <Text style={type.muted} accessibilityLiveRegion="polite">Give this recording a name — tap &ldquo;Edit script&rdquo; to rename it.</Text>
        ) : null}
        {/* Full script — current line highlighted, full height, serif in light mode */}
        <ScrollView style={s.scriptScroll} nestedScrollEnabled>
          {recording.lines.map((line, i) => (
            <Text
              key={i}
              style={[
                s.scriptLine,
                { color: tc.text, fontFamily: scheme === "light" ? "serif" : undefined },
                i === currentLine && [s.scriptCurrent, { backgroundColor: tc.nightRaised, borderLeftColor: tc.accent }],
                currentLine !== null && i < currentLine && { color: tc.muted },
              ]}
            >
              {line}
            </Text>
          ))}
        </ScrollView>
        {/* Re-record state messages */}
        {rrState.status === "saved_not_recorded" ? (
          <Text accessibilityLiveRegion="polite" style={type.muted}>Script saved. Record it to hear your edit.</Text>
        ) : rrState.status === "recording" ? (
          <Text accessibilityLiveRegion="polite" style={type.muted}>Recording in progress. This takes up to half a minute.</Text>
        ) : rrState.status === "charged" ? (
          <Text accessibilityLiveRegion="polite" style={type.muted}>{chargeMessage}</Text>
        ) : rrState.status === "done" ? (
          <Text accessibilityLiveRegion="polite" style={type.muted}>
            {doneMessage(recording.editCount)}
          </Text>
        ) : rrState.status === "failed" ? (
          <>
            <Text accessibilityLiveRegion="polite" style={[type.muted, s.warn]}>{failMessage}</Text>
            {rrState.failCode ? <Text style={[type.muted, { fontSize: 12 }]}>Reason: {rrState.failCode}</Text> : null}
            {rrState.failHint ? <Text accessibilityLiveRegion="polite" style={type.muted}>{rrState.failHint}</Text> : null}
            {(rrState.supportCode ?? rrState.attemptId) ? (
              <View style={s.acts}>
                <Text style={[type.muted, { fontSize: 12 }]}>Support: {rrState.supportCode ?? codeRef(rrState.attemptId!)}</Text>
                <Button small label="Copy" onPress={() => void Share.share({ message: copyLine(rrState.attemptId ?? rrState.supportCode ?? "") })} />
              </View>
            ) : null}
            {rrState.failCode === "not_recordable" && <Button label="Edit script" onPress={handleEditScript} />}
          </>
        ) : rrState.status === "no_credits" && noCreditsMessage ? (
          <Text accessibilityLiveRegion="polite" style={[type.muted, s.warn]}>{noCreditsMessage}</Text>
        ) : note ? (
          <Text style={type.muted}>{note}</Text>
        ) : null}

        {/* Queue strip — playlist context (AT-3) */}
        {inPlaylist && queuePos !== null && queueTotal !== null ? (
          <View style={s.queueStrip} accessibilityLabel={`Recording ${queuePos} of ${queueTotal}`}>
            <Text style={s.queuePos}>{queuePos} of {queueTotal}</Text>
            {hasNextItem && nextAt?.title ? <><View style={s.queueDiv} /><Text style={s.queueNext} numberOfLines={1}>Next: {nextAt!.title}</Text></> : null}
          </View>
        ) : null}

        {/* Playback accordion — Session + Sound (AT-1) */}
        <View style={s.acc}>
          <TouchableOpacity
            style={s.accHeader}
            accessibilityRole="button"
            accessibilityLabel={`Playback: ${SESSION_LABEL[sessionMode]}. Tap to ${playbackOpen ? "collapse" : "expand"}.`}
            onPress={() => setPlaybackOpen(!playbackOpen)}
          >
            <Text style={type.body}>Playback</Text>
            <Text style={[type.muted, s.accTag]}>{SESSION_LABEL[sessionMode]}{bellOn ? " · Bell" : ""}</Text>
            <Text style={type.muted}>{playbackOpen ? "▲" : "▼"}</Text>
          </TouchableOpacity>
          {playbackOpen && (
            <View style={[s.accBody, (active || busy) && s.off]}>
              <Text style={type.muted}>Session</Text>
              <View style={s.row}>
                {SESSION_MODES.map((mode) => (
                  <Pressable key={mode} disabled={active || busy} style={[s.chip, sessionMode === mode && s.on]}
                    accessibilityRole="radio" accessibilityState={{ selected: sessionMode === mode }} accessibilityLabel={SESSION_LABEL[mode]}
                    onPress={() => pickMode(mode)}>
                    <Text style={s.chipText}>{SESSION_LABEL[mode]}</Text>
                  </Pressable>
                ))}
              </View>
              {sessionMode === "time" && !active ? (
                <>
                  <View style={s.row}>
                    {TIME_OPTIONS.map((t) => (
                      <Pressable key={t} style={[s.chip, sessionTarget === t && s.on]}
                        accessibilityRole="radio" accessibilityState={{ selected: sessionTarget === t }} accessibilityLabel={`${t} minutes`}
                        onPress={() => pickTarget(t)}>
                        <Text style={s.chipText}>{t} min</Text>
                      </Pressable>
                    ))}
                  </View>
                  <View style={[s.row, s.spread]}>
                    <Pressable style={s.chip} accessibilityLabel="Less time" onPress={() => pickTarget(Math.max(1, sessionTarget - 1))}><Text style={s.chipText}>−</Text></Pressable>
                    <TextInput style={[s.chipText, s.timeInput]} keyboardType="number-pad" returnKeyType="done" maxLength={4} value={String(sessionTarget)}
                      onChangeText={(v) => { const n = Number.parseInt(v, 10); if (!Number.isNaN(n) && n >= 1) pickTarget(n); }} accessibilityLabel={`${sessionTarget} minutes, tap to edit`} />
                    <Text style={type.muted}>min</Text>
                    <Pressable style={s.chip} accessibilityLabel="More time" onPress={() => pickTarget(sessionTarget + 1)}><Text style={s.chipText}>+</Text></Pressable>
                  </View>
                </>
              ) : sessionMode === "loops" && !active ? (
                <View style={[s.row, s.spread]}>
                  <Pressable style={s.chip} accessibilityLabel="Fewer loops" onPress={() => pickTarget(Math.max(1, sessionTarget - 1))}><Text style={s.chipText}>−</Text></Pressable>
                  <Text style={type.muted}>{sessionTarget} loop{sessionTarget !== 1 ? "s" : ""}</Text>
                  <Pressable style={s.chip} accessibilityLabel="More loops" onPress={() => pickTarget(Math.min(MAX_LOOPS, sessionTarget + 1))}><Text style={s.chipText}>+</Text></Pressable>
                </View>
              ) : null}
              {!active && plan && voice ? (
                <Text style={type.muted}>About {plan!.loops} loop{plan!.loops !== 1 ? "s" : ""}{plan!.endsAt ? `, ends at ${plan!.endsAt!.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}</Text>
              ) : null}
              <Text style={[type.muted, { marginTop: space.sm }]}>Sound</Text>
              <PlayOptions disabled={active || busy} />
              <View style={[s.row, s.spread]}>
                <Text style={type.muted}>A soft bell between plays</Text>
                <Switch accessibilityLabel="A soft bell between plays" value={bellOn} onValueChange={setBellOn}
                  disabled={active || (sessionMode === "until-stopped" ? false : (plan?.loops ?? 0) <= 1)} />
              </View>
            </View>
          )}
        </View>

        {/* Edit script — gated for free users (never purchased); paid users keep local editing (issue 577) */}
        <Button label="Edit script" onPress={handleEditScript} disabled={isRecording} />

        {IMAGES_ENABLED ? <ImageGallery wish={recording.want} relaxed={account?.relaxed ?? false} /> : null}

        {/* Voice accordion (AT-1) */}
        <VoiceSection
          voiceId={rrVoiceId ?? recording.voiceId}
          voiceName={resolveVoice(rrVoiceId ?? recording.voiceId).name}
          speedStep={rrSpeed}
          cadenceStep={rrCadence}
          onPickVoice={(vid) => setRrVoiceId(vid)}
          onPickSpeed={(sid) => setRrSpeed(sid)}
          onPickCadence={(cid) => setRrCadence(cid)}
        />

        {/* Re-record button */}
        {(rrState.status === "saved_not_recorded" || rrState.status === "idle" || rrState.status === "failed" || rrState.status === "no_credits") && !isRecording ? (
          <Button kind="primary" label={recordLabel} disabled={isRecording}
            onPress={() => void startRecording({ ...recording, voiceId: rrVoiceId ?? recording.voiceId, speedStep: rrSpeed, cadenceStep: rrCadence })} />
        ) : null}

        {/* Delete (AT-1) — destructive, bottom of screen */}
        {confirming ? (
          <View style={s.acts}>
            <Text style={[type.body, { flexBasis: "100%" }]}>Delete &ldquo;{recording.title}&rdquo; from this device? This cannot be undone.</Text>
            <Button kind="danger" label="Delete for good" onPress={remove} />
            <Button label="Keep" onPress={() => setConfirming(false)} />
          </View>
        ) : (
          <Button kind="danger" label="Delete" onPress={() => setConfirming(true)} />
        )}

        <Text accessibilityLiveRegion="polite" style={type.muted}>{msg}</Text>
        </> : null}
      </Screen>
      {paywallSheet}
    </>
  );
}

function makeDetailStyles(colors: ThemeColors) {
  return StyleSheet.create({
    input: { color: colors.text, fontSize: 16, borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, padding: space.md, backgroundColor: colors.card },
    area: { minHeight: 220, textAlignVertical: "top" as const, lineHeight: 24 },
    acts: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: space.md },
    warn: { color: colors.warn, fontSize: 14, lineHeight: 20 },
    hero: { padding: space.lg, gap: space.md },
    titleRow: { flexDirection: "row" as const, alignItems: "center" as const, gap: space.sm },
    dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accentText, flexShrink: 0 },
    h1: { color: colors.text, fontSize: 20, fontWeight: "700" as const, flex: 1 },
    progress: { height: 2, backgroundColor: colors.line, borderRadius: 1 },
    progressFill: { height: "100%" as const, backgroundColor: colors.accentText, borderRadius: 1 },
    transport: { flexDirection: "row" as const, gap: space.sm, alignItems: "stretch" as const },
    transportFlex: { flex: 1 },
    skipBtn: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, paddingHorizontal: space.md, minHeight: 44, alignItems: "center" as const, justifyContent: "center" as const },
    queueStrip: { flexDirection: "row" as const, alignItems: "center" as const, gap: space.sm, backgroundColor: colors.card, borderRadius: radius.sm, padding: space.sm, borderWidth: 1, borderColor: colors.line },
    queuePos: { color: colors.accentText, fontSize: 13, fontWeight: "600" as const, flexShrink: 0 },
    queueDiv: { width: 1, height: 18, backgroundColor: colors.line, flexShrink: 0 },
    queueNext: { color: colors.muted, fontSize: 13, flex: 1 },
    acc: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, overflow: "hidden" as const },
    tabPanel: { minHeight: 116, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: space.md, gap: space.sm, backgroundColor: colors.card },
    voiceTabPanel: { flex: 1, minHeight: 0 },
    accHeader: { flexDirection: "row" as const, alignItems: "center" as const, gap: space.sm, padding: space.md, backgroundColor: colors.card },
    accTag: { flex: 1, textAlign: "right" as const },
    accBody: { padding: space.md, gap: space.md, backgroundColor: colors.bg },
    row: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 10, alignItems: "center" as const },
    spread: { justifyContent: "space-between" as const },
    chip: { borderColor: colors.line, borderWidth: 1, borderRadius: 20, paddingVertical: 10, paddingHorizontal: 14, minHeight: 44, justifyContent: "center" as const },
    chipText: { color: colors.text, fontSize: 16 },
    timeInput: { minWidth: 56, textAlign: "center" as const },
    on: { backgroundColor: colors.card, borderColor: colors.accentText },
    off: { opacity: 0.5 },
    chipsRow: { flexDirection: "row" as const, gap: space.sm },
    pChip: { flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: space.sm, alignItems: "center" as const, backgroundColor: colors.nightRaised },
    pChipLabel: { color: colors.muted, fontSize: 11, marginBottom: 2 },
    pChipVal: { color: colors.text, fontSize: 13, fontWeight: "600" as const },
    pChipNext: { color: colors.muted, fontSize: 10, marginTop: 2 },
    scriptScroll: { maxHeight: 180 },
    scriptLine: { color: colors.text, fontSize: 15, lineHeight: 26, paddingVertical: 3, paddingHorizontal: space.sm, borderRadius: 6 },
    scriptCurrent: { fontWeight: "600" as const, backgroundColor: colors.nightRaised, borderLeftWidth: 3, borderLeftColor: colors.violet },
    scriptPast: { color: colors.muted },
    renameBtn: { minWidth: 44, minHeight: 44, alignItems: "center" as const, justifyContent: "center" as const, paddingHorizontal: space.sm },
    renameBtnText: { color: colors.muted, fontSize: 16 },
    renameOverlay: { flex: 1, backgroundColor: colors.overlay, alignItems: "center" as const, justifyContent: "center" as const, padding: space.lg },
    renameDialog: { width: "100%" as const, backgroundColor: colors.card, borderRadius: radius.md, padding: space.lg, gap: space.md },
    renameDialogTitle: { color: colors.text, fontSize: 16, fontWeight: "600" as const },
  });
}
