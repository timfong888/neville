import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Share, StyleSheet, Switch, Text, TextInput, TouchableOpacity, type ScrollViewInstance, View } from "react-native";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { MAX_TITLE, type Manifestation, cleanTitle, linesFromText, sameLines } from "@/lib/library/model";
import { displayTitle } from "@/lib/script";
import { shouldShowPaywall } from "@/lib/paywall";
import { codeRef, copyLine } from "@/lib/attemptId";
import { FALLBACK_TITLE, lineForProgress } from "@/lib/create";
import { lineStarts as mkLineStarts } from "@/lib/audio";
import { buildQueue, gapClip, roundAt } from "@/lib/playerQueue";
import { planSession } from "@/lib/session/planSession";
import { library } from "../../../src/seams/library";
import { audio } from "../../../src/seams/audio";
import { kv } from "../../../src/seams/kv";
import { nowPlaying, playAll, useNowPlaying } from "../../../src/player/nowPlayingStore";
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
import { DeepenPanel } from "../../../src/components/DeepenPanel";
import { PlayOptions } from "../../../src/ui/PlayOptions";
import { Screen } from "../../../src/ui/Screen";
import { radius, space, fonts as brandFonts } from "../../../src/theme";
import { useTheme, type ThemeColors } from "../../../src/appearanceContext";
import { ImageGallery } from "../../../src/image/Gallery";
import { useAccountView } from "../../../src/accountStore";
import { PAYWALL_ENABLED } from "../../../src/config";
import { refreshCredits, useCredits } from "../../../src/creditsStore";
import { mockPurchaseClient } from "../../../src/paywall/mockPurchase";
import { PaywallSheet } from "../../../src/paywall/PaywallSheet";
import { editSaved, initSession, startRecording, useRerecordState } from "../../../src/rerecordSession";
import { VoiceSection } from "../../../src/ui/VoiceSection";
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
  const toLibrary = () => router.dismissTo("/library");
  const [m, setM] = useState<Manifestation | null | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");
  const [script, setScript] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [msg, setMsg] = useState("");
  const [paywallOpen, setPaywallOpen] = useState(false);
  const [playbackOpen, setPlaybackOpen] = useState(false);
  const deleting = useRef(false);
  const pageScrollRef = useRef<ScrollViewInstance | null>(null);
  const [rrVoiceId, setRrVoiceId] = useState<string | null>(null);
  const [rrSpeed, setRrSpeed] = useState<SpeedStep>(DEFAULT_SPEED_STEP);
  const [rrCadence, setRrCadence] = useState<CadenceStep>(DEFAULT_CADENCE_STEP);
  const [bellOn, setBellOn] = useState(true);
  const [sessionMode, setSessionMode] = useState<SessionMode>(DEFAULT_SESSION_MODE);
  const [sessionTarget, setSessionTarget] = useState<number>(DEFAULT_TIME);
  const picked = useRef(false);
  const voice = useRef<{ src: string; seconds: number } | null>(null);
  const lastLineRef = useRef(0);
  const np = useNowPlaying();
  const credits = useCredits();
  const rrState = useRerecordState(id);

  useFocusEffect(
    useCallback(() => {
      if (PAYWALL_ENABLED) void refreshCredits().catch(() => undefined);
    }, []),
  );

  useEffect(() => {
    let live = true;
    const load = () =>
      library.get(id).then(
        (x) => live && !(deleting.current && !x) && setM(x),
        () => live && !deleting.current && setM(null),
      );
    load();
    const off = library.subscribe(load);
    return () => { live = false; off(); };
  }, [id]);

  useEffect(() => {
    if (m != null) {
      initSession(id, m.hasAudio);
      setRrVoiceId(m.voiceId || null);
      setRrSpeed(resolveSpeed(m.speedStep).id);
      setRrCadence(resolveCadence(m.cadenceStep).id);
    }
  }, [id, m]);

  useEffect(() => {
    if (!m?.hasAudio) { voice.current = null; return; }
    let live = true;
    voice.current = null;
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
      if (src) { const seconds = await audio.duration(src); if (live) voice.current = { src, seconds }; }
    })();
    return () => void (live = false);
  }, [m?.id, m?.hasAudio]);

  useEffect(() => {
    if (rrState.status === "no_credits" && PAYWALL_ENABLED && shouldShowPaywall(credits)) setPaywallOpen(true);
  }, [rrState.status, credits]);

  // Every hook sits above the early returns below. A hook after them runs only once the item
  // has loaded, so React sees more hooks than on the first render and the screen crashes (#516).
  const lines = m?.lines;
  const starts = useMemo(() => mkLineStarts(lines ?? []), [lines]);

  const [nextItemTitle, setNextItemTitle] = useState<string | null>(null);
  useEffect(() => {
    const nid = np.id === "all" ? playAll.idAtClipIndex(np.index + 2) : undefined;
    if (!nid) { setNextItemTitle(null); return; }
    setNextItemTitle(null);
    let live = true;
    void library.get(nid).then(
      (item) => { if (live) setNextItemTitle(item?.title ?? null); },
      () => { if (live) setNextItemTitle(null); },
    );
    return () => { live = false; };
  }, [np.id, np.index]);

  if (m === undefined) return <Screen />;
  if (m === null) {
    return (
      <Screen title="Not found">
        <Text style={type.muted}>This item is not saved on this device.</Text>
        <Button label="Back to the library" onPress={() => toLibrary()} />
      </Screen>
    );
  }

  // ─── Derived playback values ───────────────────────────────────────────────

  const mine = np.id === m.id;
  const inPlaylist = np.id === "all";
  // In playlist mode np.id is "all", so mine is always false; use clip index to identify the current item.
  const playlistActive = inPlaylist && playAll.idAtClipIndex(np.index) === m.id && (np.status === "playing" || np.status === "stopped-mid");
  const playPhase = mine && (np.status === "playing" || np.status === "stopped-mid") ? np.status : "idle";
  const active = playPhase !== "idle";
  const busy = mine && np.status === "preparing";

  if ((mine && active) || playlistActive) {
    const l = lineForProgress(np.index, np.progress, starts);
    if (l !== null) lastLineRef.current = l;
  }
  const currentLine: number | null = (mine && active) || playlistActive ? lastLineRef.current : null;

  const plan = (() => {
    const v = voice.current;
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
  const nextItemId = inPlaylist ? playAll.idAtClipIndex(np.index + 2) : undefined;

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
    const v = voice.current;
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
        return { clips, loop: looping, music: MUSIC_ENABLED, at: (i) => ({ title: item.title, position: roundAt(i).round, total }) };
      },
    });
  };

  // jobFrom(id) starts the queue from the item AFTER id; pass m.id to land on the next item.
  const skipToNext = () => { void nowPlaying.play(playAll.jobFrom(m.id)); };
  const skipToPrev = () => {
    // Start from the item two positions back so jobFrom lands on the item immediately before this one.
    const twoBeforeId = np.index >= 4 ? (playAll.idAtClipIndex(np.index - 4) ?? null) : null;
    void nowPlaying.play(playAll.jobFrom(twoBeforeId));
  };

  // ─── Edit helpers ──────────────────────────────────────────────────────────

  const newLines = linesFromText(script);
  const scriptChanged = editing && !sameLines(newLines, m.lines);
  const losesAudio = scriptChanged && m.hasAudio;

  const startEdit = () => { setTitle(m.title); setScript(m.lines.join("\n")); setMsg(""); setEditing(true); };

  const save = async () => {
    if (!newLines.length) return setMsg("The script needs at least one line.");
    const next: Manifestation = { ...m, title: cleanTitle(title) || m.title, lines: newLines, updatedAt: Date.now() };
    try {
      await library.save(next, undefined);
      setM(next);
      setEditing(false);
      if (scriptChanged) { editSaved(id); setMsg(""); } else { setMsg("Saved."); }
    } catch (e) { setMsg(e instanceof Error ? e.message : "Could not save. The device may be full."); }
  };

  const remove = async () => {
    deleting.current = true;
    try { await library.remove(m.id); toLibrary(); }
    catch (e) { deleting.current = false; setMsg(e instanceof Error ? e.message : "Could not delete."); }
  };

  const recordLabel = !PAYWALL_ENABLED ? "Record" : (credits?.paywallEnabled && !credits.unlimited ? "Record · 1 credit" : "Record");
  const chargeMessage = rrState.balance === "unlimited" ? "Unlimited recordings." : rrState.balance !== null ? `1 credit used. ${rrState.balance} left.` : "1 credit used.";
  const failMessage = !rrState.failReason ? "" : rrState.creditReturned ? `${rrState.failReason} Your credit was returned.` : rrState.failReason;
  const noCreditsMessage = !PAYWALL_ENABLED || shouldShowPaywall(credits) ? "" : "You have no recordings left. Get more to keep going.";
  const isRecording = rrState.status === "recording";

  const paywallSheet = PAYWALL_ENABLED && paywallOpen && credits !== null && shouldShowPaywall(credits) ? (
    <PaywallSheet credits={credits} purchaseClient={mockPurchaseClient} onClose={() => setPaywallOpen(false)} onPurchased={() => setPaywallOpen(false)} />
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
      </View>
      <Text style={type.muted} numberOfLines={1}>
        {m.voiceName || "Voice"}{active && sessInfo ? ` · ${sessInfo}` : ` · Saved ${new Date(m.createdAt).toLocaleDateString()}`}
      </Text>
      <View style={s.progress}>
        <View style={[s.progressFill, { width: `${Math.round(((mine || playlistActive) ? np.progress : 0) * 100)}%` as `${number}%` }]} />
      </View>
      {/* Transport */}
      {rrState.status !== "recording" && rrState.status !== "charged" ? (
        playlistActive ? (
          np.status === "stopped-mid" ? (
            <View style={s.transport}>
              <View style={s.transportFlex}><Button kind="primary" label="Resume" onPress={() => nowPlaying.resume()} /></View>
              <Button label="Start over" onPress={() => nowPlaying.stop()} />
            </View>
          ) : (
            <View style={s.transportRow}>
              <Pressable style={s.circleSkip} accessibilityRole="button" accessibilityLabel="Previous" onPress={skipToPrev}>
                <Text style={s.circleSkipIcon}>⏮</Text>
              </Pressable>
              <Pressable style={s.circlePlay} accessibilityRole="button" accessibilityLabel="Stop" onPress={() => nowPlaying.pause()}>
                <Text style={s.circlePlayIcon}>⏸</Text>
              </Pressable>
              <Pressable style={[s.circleSkip, !nextItemId && s.off]} accessibilityRole="button" accessibilityLabel="Next" disabled={!nextItemId} onPress={skipToNext}>
                <Text style={s.circleSkipIcon}>⏭</Text>
              </Pressable>
            </View>
          )
        ) : np.id === m.id && (np.status === "playing" || np.status === "stopped-mid") ? (
          <View style={s.transportRow}>
            <View style={s.circleSkipPlaceholder} />
            {np.status === "stopped-mid" ? (
              <>
                <Pressable style={s.circlePlay} accessibilityRole="button" accessibilityLabel="Resume" onPress={() => nowPlaying.resume()}>
                  <Text style={s.circlePlayIcon}>▶</Text>
                </Pressable>
                <Pressable style={s.circleSkip} accessibilityRole="button" accessibilityLabel="Start over" onPress={() => nowPlaying.stop()}>
                  <Text style={[s.circleSkipIcon, { fontSize: 10 }]}>↺</Text>
                </Pressable>
              </>
            ) : (
              <>
                <Pressable style={s.circlePlay} accessibilityRole="button" accessibilityLabel="Stop" onPress={() => nowPlaying.pause()}>
                  <Text style={s.circlePlayIcon}>⏸</Text>
                </Pressable>
                <View style={s.circleSkipPlaceholder} />
              </>
            )}
          </View>
        ) : (
          <View style={s.transportRow}>
            <View style={s.circleSkipPlaceholder} />
            <Pressable style={[s.circlePlay, !voice.current && s.off]} accessibilityRole="button" accessibilityLabel="Play" disabled={!voice.current} onPress={play}>
              <Text style={s.circlePlayIcon}>▶</Text>
            </Pressable>
            <View style={s.circleSkipPlaceholder} />
          </View>
        )
      ) : null}
      {/* Chips row — taps into existing accordions */}
      <View style={s.chipsRow}>
        <Pressable style={[s.pChip, { borderColor: tc.border, backgroundColor: tc.nightRaised }]} onPress={() => setPlaybackOpen(!playbackOpen)} accessibilityRole="button"
          accessibilityLabel={`Playback: ${SESSION_LABEL[sessionMode]}. Tap to ${playbackOpen ? "collapse" : "expand"}.`}>
          <Text style={[s.pChipLabel, { color: tc.muted }]}>Playback</Text>
          <Text style={[s.pChipVal, { color: tc.text }]}>{SESSION_LABEL[sessionMode]}{bellOn ? " · Bell" : ""}</Text>
        </Pressable>
        <View style={[s.pChip, { borderColor: tc.border, backgroundColor: tc.nightRaised }]} accessibilityLabel={`Voice: ${m.voiceName || resolveVoice(m.voiceId).name}${rrVoiceId && rrVoiceId !== m.voiceId ? `. Next: ${resolveVoice(rrVoiceId).name}` : ""}`}>
          <Text style={[s.pChipLabel, { color: tc.muted }]}>Voice</Text>
          <Text style={[s.pChipVal, { color: tc.text }]} numberOfLines={1}>{m.voiceName || resolveVoice(m.voiceId).name}</Text>
          {rrVoiceId && rrVoiceId !== m.voiceId ? (
            <Text style={s.pChipNext} numberOfLines={1}>Next: {resolveVoice(rrVoiceId).name}</Text>
          ) : null}
        </View>
      </View>
    </View>
  );

  // ─── Main scrollable content ───────────────────────────────────────────────

  return (
    <>
      <Stack.Screen options={{ title: m.title ?? "Recording" }} />
      <Screen hero={hero} scrollRef={pageScrollRef}>
        {m.title === FALLBACK_TITLE ? (
          <Text style={type.muted} accessibilityLiveRegion="polite">Give this recording a name — tap &ldquo;Edit script&rdquo; to rename it.</Text>
        ) : null}
        {/* Full script — current line highlighted, full height, serif in light mode */}
        <ScrollView style={s.scriptScroll} nestedScrollEnabled>
          {m.lines.map((line, i) => (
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
          <Text accessibilityLiveRegion="polite" style={type.muted}>Recording done.</Text>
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
            {rrState.failCode === "not_recordable" && <Button label="Edit script" onPress={startEdit} />}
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
            {nextItemId && nextItemTitle ? <><View style={s.queueDiv} /><Text style={s.queueNext} numberOfLines={1}>Next: {nextItemTitle}</Text></> : null}
          </View>
        ) : null}

        {/* Deepen — above Playback (issue 540, Tim 2026-12-06) */}
        <DeepenPanel key={m.id} m={m} disabled={isRecording || confirming} scrollRef={pageScrollRef} onDone={(vid) => router.navigate(`/library/${vid}`)} />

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
                      onChangeText={(v) => { const n = parseInt(v, 10); if (!Number.isNaN(n) && n >= 1) pickTarget(n); }} accessibilityLabel={`${sessionTarget} minutes, tap to edit`} />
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
              {!active && plan && voice.current ? (
                <Text style={type.muted}>About {plan.loops} loop{plan.loops !== 1 ? "s" : ""}{plan.endsAt ? `, ends at ${plan.endsAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}</Text>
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

        {/* Edit script button — full script lives on edit screen only (AT-6) */}
        <Button label="Edit script" onPress={startEdit} disabled={isRecording} />

        {IMAGES_ENABLED ? <ImageGallery wish={m.want} relaxed={account?.relaxed ?? false} /> : null}

        {/* Voice accordion (AT-1) */}
        <VoiceSection
          voiceId={rrVoiceId ?? m.voiceId}
          voiceName={resolveVoice(rrVoiceId ?? m.voiceId).name}
          speedStep={rrSpeed}
          cadenceStep={rrCadence}
          onPickVoice={(vid) => setRrVoiceId(vid)}
          onPickSpeed={(sid) => setRrSpeed(sid)}
          onPickCadence={(cid) => setRrCadence(cid)}
        />

        {/* Re-record button */}
        {(rrState.status === "saved_not_recorded" || rrState.status === "idle" || rrState.status === "failed" || rrState.status === "no_credits") && !isRecording ? (
          <Button kind="primary" label={recordLabel} disabled={isRecording}
            onPress={() => void startRecording({ ...m, voiceId: rrVoiceId ?? m.voiceId, speedStep: rrSpeed, cadenceStep: rrCadence })} />
        ) : null}

        {/* Delete (AT-1) — destructive, bottom of screen */}
        {confirming ? (
          <View style={s.acts}>
            <Text style={[type.body, { flexBasis: "100%" }]}>Delete &ldquo;{m.title}&rdquo; from this device? This cannot be undone.</Text>
            <Button kind="danger" label="Delete for good" onPress={remove} />
            <Button label="Keep" onPress={() => setConfirming(false)} />
          </View>
        ) : (
          <Button kind="danger" label="Delete" onPress={() => setConfirming(true)} />
        )}

        <Text accessibilityLiveRegion="polite" style={type.muted}>{msg}</Text>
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
    h1: { color: colors.text, fontFamily: brandFonts.display, fontSize: 26, lineHeight: 34, flex: 1 },
    progress: { height: 3, backgroundColor: colors.line, borderRadius: 2 },
    progressFill: { height: "100%" as const, backgroundColor: colors.accentText, borderRadius: 2 },
    // premium circular transport
    transportRow: { flexDirection: "row" as const, alignItems: "center" as const, justifyContent: "center" as const, gap: space.xl },
    circlePlay: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.accent, alignItems: "center" as const, justifyContent: "center" as const },
    circlePlayIcon: { color: colors.accentInk, fontSize: 28, lineHeight: 32 },
    circleSkip: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: colors.line, alignItems: "center" as const, justifyContent: "center" as const },
    circleSkipIcon: { color: colors.muted, fontSize: 16 },
    circleSkipPlaceholder: { width: 44, height: 44 },
    // kept for playlist legacy & accordion chip rows
    transport: { flexDirection: "row" as const, gap: space.sm, alignItems: "stretch" as const },
    transportFlex: { flex: 1 },
    skipBtn: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, paddingHorizontal: space.md, minHeight: 44, alignItems: "center" as const, justifyContent: "center" as const },
    queueStrip: { flexDirection: "row" as const, alignItems: "center" as const, gap: space.sm, backgroundColor: colors.card, borderRadius: radius.sm, padding: space.sm, borderWidth: 1, borderColor: colors.line },
    queuePos: { color: colors.accentText, fontSize: 13, fontWeight: "600" as const, flexShrink: 0 },
    queueDiv: { width: 1, height: 18, backgroundColor: colors.line, flexShrink: 0 },
    queueNext: { color: colors.muted, fontSize: 13, flex: 1 },
    acc: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, overflow: "hidden" as const },
    accHeader: { flexDirection: "row" as const, alignItems: "center" as const, gap: space.sm, padding: space.md, backgroundColor: colors.card },
    accTag: { flex: 1, textAlign: "right" as const },
    accBody: { padding: space.md, gap: space.md, backgroundColor: colors.bg },
    row: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 10, alignItems: "center" as const },
    spread: { justifyContent: "space-between" as const },
    chip: { borderColor: colors.line, borderWidth: 1, borderRadius: 20, paddingVertical: 10, paddingHorizontal: 14, minHeight: 44, justifyContent: "center" as const },
    chipText: { color: colors.text, fontFamily: brandFonts.ui, fontSize: 15 },
    timeInput: { minWidth: 56, textAlign: "center" as const },
    on: { backgroundColor: colors.card, borderColor: colors.accentText },
    off: { opacity: 0.5 },
    // premium info chips
    chipsRow: { flexDirection: "row" as const, gap: space.sm },
    pChip: { flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space.sm, alignItems: "center" as const, backgroundColor: colors.nightRaised },
    pChipLabel: { color: colors.muted, fontFamily: brandFonts.ui, fontSize: 10, marginBottom: 2, letterSpacing: 0.5 },
    pChipVal: { color: colors.text, fontFamily: brandFonts.ui, fontSize: 13, fontWeight: "500" as const },
    pChipNext: { color: colors.muted, fontFamily: brandFonts.ui, fontSize: 10, marginTop: 2 },
    // script display — Lora for affirmation text
    scriptScroll: { maxHeight: 200 },
    scriptLine: { color: colors.text, fontFamily: brandFonts.body, fontSize: 16, lineHeight: 28, paddingVertical: 6, paddingHorizontal: space.sm, borderRadius: 6, borderBottomWidth: 1, borderBottomColor: colors.line },
    scriptCurrent: { fontFamily: brandFonts.body, fontStyle: "italic" as const, backgroundColor: colors.nightRaised, borderLeftWidth: 3, borderLeftColor: colors.violet },
    scriptPast: { color: colors.muted },
  });
}
