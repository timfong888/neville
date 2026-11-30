import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Share, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { MAX_TITLE, type Manifestation, cleanTitle, linesFromText, sameLines } from "@/lib/library/model";
import { displayTitle } from "@/lib/script";
import { shouldShowPaywall } from "@/lib/paywall";
import { codeRef, copyLine } from "@/lib/attemptId";
import { lineForProgress } from "@/lib/create";
import { lineStarts as mkLineStarts } from "@/lib/audio";
import { buildQueue, gapClip, roundAt } from "@/lib/playerQueue";
import { planSession } from "@/lib/session/planSession";
import { library } from "../../../src/seams/library";
import { audio } from "../../../src/seams/audio";
import { kv } from "../../../src/seams/kv";
import { nowPlaying, useNowPlaying } from "../../../src/player/nowPlayingStore";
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
import { colors, radius, space, type } from "../../../src/theme";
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
  const deleting = useRef(false);
  const [rrVoiceId, setRrVoiceId] = useState<string | null>(null);
  const [rrSpeed, setRrSpeed] = useState<SpeedStep>(DEFAULT_SPEED_STEP);
  const [rrCadence, setRrCadence] = useState<CadenceStep>(DEFAULT_CADENCE_STEP);
  // Playback state.
  const [bellOn, setBellOn] = useState(true);
  const [sessionMode, setSessionMode] = useState<SessionMode>(DEFAULT_SESSION_MODE);
  const [sessionTarget, setSessionTarget] = useState<number>(DEFAULT_TIME);
  const picked = useRef(false);
  const voice = useRef<{ src: string; seconds: number } | null>(null);
  const lastLineRef = useRef(0);
  const np = useNowPlaying();
  const credits = useCredits();
  const rrState = useRerecordState(id);

  // Refresh credits badge when screen focuses (paywall on).
  useFocusEffect(
    useCallback(() => {
      if (PAYWALL_ENABLED) void refreshCredits().catch(() => undefined);
    }, []),
  );

  // Load manifestation.
  useEffect(() => {
    let live = true;
    const load = () =>
      library.get(id).then(
        (x) => live && !(deleting.current && !x) && setM(x),
        () => live && !deleting.current && setM(null),
      );
    load();
    const off = library.subscribe(load);
    return () => {
      live = false;
      off();
    };
  }, [id]);

  // Initialise (or reconnect to) the rerecord session once we know hasAudio.
  useEffect(() => {
    if (m != null) {
      initSession(id, m.hasAudio);
      setRrVoiceId(m.voiceId || null);
      setRrSpeed(resolveSpeed(m.speedStep).id);
      setRrCadence(resolveCadence(m.cadenceStep).id);
    }
  }, [id, m]);

  // Load audio and read stored session preferences once the item is known.
  useEffect(() => {
    if (!m?.hasAudio) {
      voice.current = null;
      return;
    }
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
      if (src) {
        const seconds = await audio.duration(src);
        if (live) voice.current = { src, seconds };
      }
    })();
    return () => void (live = false);
  }, [m?.id, m?.hasAudio]);

  // Open the paywall sheet when the session signals no_credits.
  useEffect(() => {
    if (rrState.status === "no_credits" && PAYWALL_ENABLED && shouldShowPaywall(credits)) {
      setPaywallOpen(true);
    }
  }, [rrState.status, credits]);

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

  const starts = useMemo(() => mkLineStarts(m.lines), [m.lines]);
  const mine = np.id === m.id;
  const playPhase = mine && (np.status === "playing" || np.status === "stopped-mid") ? np.status : "idle";
  const active = playPhase !== "idle";
  const busy = mine && np.status === "preparing";

  if (mine && active) {
    const l = lineForProgress(np.index, np.progress, starts);
    if (l !== null) lastLineRef.current = l;
  }
  const currentLine: number | null = mine && active ? lastLineRef.current : null;

  const plan = (() => {
    const v = voice.current;
    if (!v || sessionMode === "until-stopped") return null;
    const gapSec = LOOP_GAP_MS / 1000;
    return planSession([v.seconds + gapSec], sessionMode, sessionTarget, undefined, gapSec);
  })();

  const at = roundAt(mine ? np.index : 0);
  const loopsLeft =
    active && plan?.loops != null ? Math.max(0, plan.loops - at.round + (at.inGap ? 0 : 1)) : null;
  const shownLoop = sessionMode === "until-stopped";

  const rawNote = mine && np.status === "idle" ? np.note : "";
  const note = rawNote === "Finished." ? "Session complete." : rawNote;

  // ─── Play function ─────────────────────────────────────────────────────────

  const pickMode = (mode: SessionMode) => {
    picked.current = true;
    setSessionMode(mode);
    void sessionStore.writeMode(mode);
    const t = mode === "loops" ? DEFAULT_LOOPS : DEFAULT_TIME;
    setSessionTarget(t);
    void sessionStore.writeTarget(t);
  };

  const pickTarget = (t: number) => {
    setSessionTarget(t);
    void sessionStore.writeTarget(t);
  };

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
        const gap = hasGap
          ? await audio.save(playerGapName(looping, bellOn), gapClip(bellOn, LOOP_GAP_MS), "audio/wav")
          : "";
        const clips = looping
          ? loopQueue("one", [], item.id, gap, { id: item.id, src: v.src, title: item.title }).clips
          : buildQueue(v.src, gap, repeats);
        const total = plan?.loops ?? 1;
        return { clips, loop: looping, music: MUSIC_ENABLED, at: (i) => ({ title: item.title, position: roundAt(i).round, total }) };
      },
    });
  };

  // ─── Edit helpers ──────────────────────────────────────────────────────────

  const newLines = linesFromText(script);
  const scriptChanged = editing && !sameLines(newLines, m.lines);
  const losesAudio = scriptChanged && m.hasAudio;

  const startEdit = () => {
    setTitle(m.title);
    setScript(m.lines.join("\n"));
    setMsg("");
    setEditing(true);
  };

  const save = async () => {
    if (!newLines.length) return setMsg("The script needs at least one line.");
    const next: Manifestation = { ...m, title: cleanTitle(title) || m.title, lines: newLines, updatedAt: Date.now() };
    try {
      await library.save(next, undefined);
      setM(next);
      setEditing(false);
      if (scriptChanged) {
        editSaved(id);
        setMsg("");
      } else {
        setMsg("Saved.");
      }
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Could not save. The device may be full.");
    }
  };

  const remove = async () => {
    deleting.current = true;
    try {
      await library.remove(m.id);
      toLibrary();
    } catch (e) {
      deleting.current = false;
      setMsg(e instanceof Error ? e.message : "Could not delete.");
    }
  };

  const recordLabel = (() => {
    if (!PAYWALL_ENABLED) return "Record";
    if (credits?.paywallEnabled && !credits.unlimited) return "Record · 1 credit";
    return "Record";
  })();

  const chargeMessage = (() => {
    const { balance } = rrState;
    if (balance === "unlimited") return "Unlimited recordings.";
    if (balance !== null) return `1 credit used. ${balance} left.`;
    return "1 credit used.";
  })();

  const failMessage = (() => {
    const { failReason, creditReturned } = rrState;
    if (!failReason) return "";
    return creditReturned ? `${failReason} Your credit was returned.` : failReason;
  })();

  const noCreditsMessage =
    !PAYWALL_ENABLED || shouldShowPaywall(credits)
      ? ""
      : "You have no recordings left. Get more to keep going.";

  const isRecording = rrState.status === "recording";

  return (
    <>
      <Screen title={editing ? "Edit" : displayTitle(m.title)}>
        {editing ? (
          <>
            <Text style={type.muted}>Title</Text>
            <TextInput
              accessibilityLabel="Title"
              value={title}
              onChangeText={setTitle}
              maxLength={MAX_TITLE}
              style={s.input}
              placeholderTextColor={colors.muted}
            />
            <Text style={type.muted}>Script, one line per row</Text>
            <TextInput
              accessibilityLabel="Script"
              value={script}
              onChangeText={setScript}
              multiline
              style={[s.input, s.area]}
              placeholderTextColor={colors.muted}
            />
            {losesAudio ? (
              <Text style={s.warn}>The existing recording plays until you re-record with the new script.</Text>
            ) : null}
            <View style={s.acts}>
              <Button kind="primary" label="Save" onPress={save} />
              <Button label="Cancel" onPress={() => (setEditing(false), setMsg(""))} />
            </View>
          </>
        ) : (
          <>
            <Text style={type.muted}>
              {m.hasAudio || rrState.status === "done"
                ? `Recorded in the voice of ${m.voiceName}.`
                : `Voice: ${m.voiceName || "none"}. No recording is saved with this script.`}{" "}
              Saved {new Date(m.createdAt).toLocaleDateString()}.
            </Text>

            {/* Re-record state messages */}
            {rrState.status === "saved_not_recorded" ? (
              <Text accessibilityLiveRegion="polite" style={type.muted}>
                Script saved. Record it to hear your edit.
              </Text>
            ) : rrState.status === "recording" ? (
              <Text accessibilityLiveRegion="polite" style={type.muted}>
                Recording in progress. This takes up to half a minute.
              </Text>
            ) : rrState.status === "charged" ? (
              <Text accessibilityLiveRegion="polite" style={type.muted}>
                {chargeMessage}
              </Text>
            ) : rrState.status === "done" ? (
              <Text accessibilityLiveRegion="polite" style={type.muted}>
                Recording done.
              </Text>
            ) : rrState.status === "failed" ? (
              <>
                <Text accessibilityLiveRegion="polite" style={[type.muted, s.warn]}>
                  {failMessage}
                </Text>
                {rrState.failCode ? (
                  <Text style={[type.muted, { fontSize: 12 }]}>Reason: {rrState.failCode}</Text>
                ) : null}
                {rrState.failHint ? (
                  <Text accessibilityLiveRegion="polite" style={type.muted}>
                    {rrState.failHint}
                  </Text>
                ) : null}
                {(rrState.supportCode ?? rrState.attemptId) ? (
                  <View style={s.acts}>
                    <Text style={[type.muted, { fontSize: 12 }]}>
                      Support: {rrState.supportCode ?? codeRef(rrState.attemptId!)}
                    </Text>
                    <Button
                      small
                      label="Copy"
                      onPress={() => void Share.share({ message: copyLine(rrState.attemptId ?? rrState.supportCode ?? "") })}
                    />
                  </View>
                ) : null}
                {rrState.failCode === "not_recordable" && (
                  <Button label="Edit script" onPress={startEdit} />
                )}
              </>
            ) : rrState.status === "no_credits" && noCreditsMessage ? (
              <Text accessibilityLiveRegion="polite" style={[type.muted, s.warn]}>
                {noCreditsMessage}
              </Text>
            ) : null}

            {/* Play / Stop / Resume — in-place: no navigation to player screen (AT-2). */}
            {rrState.status !== "recording" && rrState.status !== "charged" ? (
              np.id === m.id && (np.status === "playing" || np.status === "stopped-mid") ? (
                <View style={s.acts}>
                  {np.status === "stopped-mid" ? (
                    <>
                      <Button kind="primary" label="Resume" onPress={() => nowPlaying.resume()} />
                      <Button label="Start over" onPress={() => nowPlaying.stop()} />
                    </>
                  ) : (
                    <Button label="Stop" onPress={() => nowPlaying.pause()} />
                  )}
                </View>
              ) : (
                <Button
                  kind="primary"
                  label="Play"
                  disabled={!voice.current}
                  onPress={play}
                />
              )
            ) : null}

            {/* Session status while active */}
            {active ? (
              <Text style={type.muted} accessibilityLiveRegion="polite">
                {shownLoop
                  ? `Repeating${at.inGap ? ", pause" : ""}`
                  : loopsLeft !== null
                    ? `${loopsLeft} loop${loopsLeft !== 1 ? "s" : ""} remaining`
                    : np.total > 1
                      ? `Play ${at.round} of ${np.total}${at.inGap ? ", pause" : ""}`
                      : "Playing once"}
              </Text>
            ) : note ? (
              <Text style={type.muted}>{note}</Text>
            ) : null}

            {/* Script focus frame — shown only while playing (AT-6) */}
            {currentLine !== null ? (
              <CurrentLinePanel line={m.lines[currentLine] ?? ""} />
            ) : null}

            {/* Session mode */}
            <Text style={[type.muted, { marginTop: space.sm }]}>
              Session length{active ? " (stop to change)" : ""}
            </Text>
            <View style={s.row}>
              {SESSION_MODES.map((mode) => (
                <Pressable
                  key={mode}
                  disabled={active || busy}
                  style={[s.chip, sessionMode === mode && s.on, (active || busy) && s.off]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: sessionMode === mode, disabled: active || busy }}
                  accessibilityLabel={SESSION_LABEL[mode]}
                  onPress={() => pickMode(mode)}
                >
                  <Text style={s.chipText}>{SESSION_LABEL[mode]}</Text>
                </Pressable>
              ))}
            </View>

            {sessionMode === "time" && !active ? (
              <>
                <View style={s.row}>
                  {TIME_OPTIONS.map((t) => (
                    <Pressable
                      key={t}
                      style={[s.chip, sessionTarget === t && s.on]}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: sessionTarget === t }}
                      accessibilityLabel={`${t} minutes`}
                      onPress={() => pickTarget(t)}
                    >
                      <Text style={s.chipText}>{t} min</Text>
                    </Pressable>
                  ))}
                </View>
                <View style={[s.row, s.spread]}>
                  <Pressable style={s.chip} accessibilityLabel="Less time" onPress={() => pickTarget(Math.max(1, sessionTarget - 1))}>
                    <Text style={s.chipText}>−</Text>
                  </Pressable>
                  <TextInput
                    style={[s.chipText, s.timeInput]}
                    keyboardType="number-pad"
                    returnKeyType="done"
                    maxLength={4}
                    value={String(sessionTarget)}
                    onChangeText={(v) => { const n = parseInt(v, 10); if (!Number.isNaN(n) && n >= 1) pickTarget(n); }}
                    accessibilityLabel={`${sessionTarget} minutes, tap to edit`}
                  />
                  <Text style={type.muted}>min</Text>
                  <Pressable style={s.chip} accessibilityLabel="More time" onPress={() => pickTarget(sessionTarget + 1)}>
                    <Text style={s.chipText}>+</Text>
                  </Pressable>
                </View>
              </>
            ) : sessionMode === "loops" && !active ? (
              <View style={[s.row, s.spread]}>
                <Pressable style={s.chip} accessibilityLabel="Fewer loops" onPress={() => pickTarget(Math.max(1, sessionTarget - 1))}>
                  <Text style={s.chipText}>−</Text>
                </Pressable>
                <Text style={type.muted}>{sessionTarget} loop{sessionTarget !== 1 ? "s" : ""}</Text>
                <Pressable style={s.chip} accessibilityLabel="More loops" onPress={() => pickTarget(Math.min(MAX_LOOPS, sessionTarget + 1))}>
                  <Text style={s.chipText}>+</Text>
                </Pressable>
              </View>
            ) : null}

            {!active && plan && voice.current ? (
              <Text style={type.muted}>
                About {plan.loops} loop{plan.loops !== 1 ? "s" : ""}
                {plan.endsAt ? `, ends at ${plan.endsAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}
              </Text>
            ) : null}

            {/* Sound options */}
            <PlayOptions disabled={active || busy} />
            <View style={[s.row, s.spread]}>
              <Text style={type.muted}>A soft bell between plays</Text>
              <Switch
                accessibilityLabel="A soft bell between plays"
                value={bellOn}
                onValueChange={setBellOn}
                disabled={active || (sessionMode === "until-stopped" ? false : (plan?.loops ?? 0) <= 1)}
              />
            </View>

            {IMAGES_ENABLED ? <ImageGallery wish={m.want} relaxed={account?.relaxed ?? false} /> : null}

            <VoiceSection
              voiceId={rrVoiceId ?? m.voiceId}
              voiceName={resolveVoice(rrVoiceId ?? m.voiceId).name}
              speedStep={rrSpeed}
              cadenceStep={rrCadence}
              onPickVoice={(vid) => setRrVoiceId(vid)}
              onPickSpeed={(sid) => setRrSpeed(sid)}
              onPickCadence={(cid) => setRrCadence(cid)}
            />

            {/* Record button */}
            {(rrState.status === "saved_not_recorded" ||
              rrState.status === "idle" ||
              rrState.status === "failed" ||
              rrState.status === "no_credits") &&
            !isRecording ? (
              <Button
                kind="primary"
                label={recordLabel}
                disabled={isRecording}
                onPress={() => void startRecording({ ...m, voiceId: rrVoiceId ?? m.voiceId, speedStep: rrSpeed, cadenceStep: rrCadence })}
              />
            ) : null}

            {confirming ? (
              <View style={s.acts}>
                <Text style={[type.body, { flexBasis: "100%" }]}>
                  Delete &ldquo;{m.title}&rdquo; from this device? This cannot be undone.
                </Text>
                <Button kind="danger" label="Delete for good" onPress={remove} />
                <Button label="Keep" onPress={() => setConfirming(false)} />
              </View>
            ) : (
              <View style={s.acts}>
                <Button label="Edit" onPress={startEdit} disabled={isRecording} />
                <Button kind="danger" label="Delete" onPress={() => setConfirming(true)} />
              </View>
            )}
            <DeepenPanel
              key={m.id}
              m={m}
              disabled={isRecording || confirming}
              onDone={(vid) => router.push(`/library/${vid}`)}
            />
          </>
        )}
        <Text accessibilityLiveRegion="polite" style={type.muted}>{msg}</Text>
      </Screen>

      {PAYWALL_ENABLED && paywallOpen && credits !== null && shouldShowPaywall(credits) ? (
        <PaywallSheet
          credits={credits}
          purchaseClient={mockPurchaseClient}
          onClose={() => setPaywallOpen(false)}
          onPurchased={() => setPaywallOpen(false)}
        />
      ) : null}
    </>
  );
}

const s = StyleSheet.create({
  input: {
    color: colors.text,
    fontSize: 16,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    padding: space.md,
    backgroundColor: colors.card,
  },
  area: { minHeight: 220, textAlignVertical: "top", lineHeight: 24 },
  acts: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
  warn: { color: colors.warn, fontSize: 14, lineHeight: 20 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 10, alignItems: "center" },
  spread: { justifyContent: "space-between" },
  chip: { borderColor: colors.line, borderWidth: 1, borderRadius: 20, paddingVertical: 10, paddingHorizontal: 14, minHeight: 44, justifyContent: "center" },
  chipText: { color: colors.text, fontSize: 16 },
  timeInput: { minWidth: 56, textAlign: "center" },
  on: { backgroundColor: colors.card, borderColor: colors.accentText },
  off: { opacity: 0.5 },
});
