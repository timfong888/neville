import { isFixedRecordingVoice } from "@/lib/adult/voiceContract";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, type ScrollViewInstance, View } from "react-native";
import { Stack, useFocusEffect, useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { MAX_LINES, MAX_TITLE, SCRIPT_TOO_LONG, type Manifestation, applyRename, cleanTitle, doneMessage, linesFromText, sameLines } from "@/lib/library/model";
import { displayTitle } from "@/lib/script";
import { isEditScriptGated, needsRecordingFirst, shouldShowPaywall } from "@/lib/paywall";
import { createDisabledWhileCreditsLoading, isSignedIn, shouldGateDeepenPanel } from "@/lib/createGate";
import { FALLBACK_TITLE } from "@/lib/create";
import { library } from "../../../src/seams/library";
import { kv } from "../../../src/seams/kv";
import { Button } from "../../../src/ui/Button";
import { RecordingTabs, type RecordingTab } from "../../../src/ui/RecordingTabs";
import { DeepenPanel } from "../../../src/components/DeepenPanel";
import { Screen } from "../../../src/ui/Screen";
import { GeneratingScreen } from "../../../src/create/GeneratingScreen";
import { radius, space } from "../../../src/theme";
import { useTheme, type ThemeColors } from "../../../src/appearanceContext";
import { useAccountView } from "../../../src/accountStore";
import { PAYWALL_ENABLED } from "../../../src/config";
import { fetchCredits, settleCreditsAfterPurchase, useCredits } from "../../../src/creditsStore";
import { purchaseClient } from "../../../src/paywall/purchaseClient";
import { PaywallSheet } from "../../../src/paywall/PaywallSheet";
import { editSaved, initSession, purchaseSettled, startRecording, useAnotherInFlight, useRerecordState } from "../../../src/rerecordSession";
import { forgetAttempts, loadAttempts, unfinishedChoices } from "../../../src/unfinishedRerecord";
import { api } from "../../../src/api";
import { queueAndReplayEditCount, replayPendingEditCount } from "@/lib/library/editCountSync";
import { computeFailMessage } from "@/lib/rerecordState";
import { DeliverySection } from "../../../src/ui/DeliverySection";
import { RerecordFailureFeedback } from "../../../src/ui/RerecordFailureFeedback";
import { DEFAULT_CADENCE_STEP, DEFAULT_SPEED_STEP, resolveCadence, resolveSpeed, type CadenceStep, type SpeedStep } from "@/lib/voice/options";
import { DEFAULT_TONE_ID, type ToneId } from "@/lib/delivery";
import { describeVoice } from "@/lib/voices";

export default function LibraryDetail() {
  const { colors, type } = useTheme();
  const s = useMemo(() => makeDetailStyles(colors), [colors]);
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { account } = useAccountView();
  const signedIn = isSignedIn(account);
  const [m, setM] = useState<Manifestation | null | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");
  const [script, setScript] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [msg, setMsg] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [renameText, setRenameText] = useState("");
  const [renameMsg, setRenameMsg] = useState("");
  const [renameSaving, setRenameSaving] = useState(false);
  const titleEditing = useRef(false);
  const [paywallOpen, setPaywallOpen] = useState(false);
  const [creditsError, setCreditsError] = useState(false);
  const [deepenIsActive, setDeepenIsActive] = useState(false);
  const [selectedTab, setSelectedTab] = useState<RecordingTab>("voice");
  const deleting = useRef(false);
  const pageScrollRef = useRef<ScrollViewInstance | null>(null);
  const [rrVoiceId, setRrVoiceId] = useState<string | null>(null);
  const accountId = account?.user?.id ?? "";
  const [voiceRefresh, setVoiceRefresh] = useState(0);
  const [accountVoice, setAccountVoice] = useState<{ accountId: string; status: "loading" | "ready" | "error"; fixedVoice: { id: string; name: string } | null }>({ accountId: "", status: "loading", fixedVoice: null });
  const voiceReady = accountVoice.accountId === accountId && accountVoice.status === "ready";
  const fixedVoice = voiceReady ? accountVoice.fixedVoice : null;
  useEffect(() => {
    let live = true;
    setAccountVoice({ accountId, status: "loading", fixedVoice: null });
    api.voices().then(d => {
      if (!Array.isArray(d.voices) || (d.voiceRoute === "adult" && (!d.fixedVoice?.id || !d.fixedVoice?.name))) throw new Error("Voice unavailable");
      if (live) setAccountVoice({ accountId, status: "ready", fixedVoice: d.voiceRoute === "adult" ? d.fixedVoice! : null });
    }).catch(() => { if (live) setAccountVoice({ accountId, status: "error", fixedVoice: null }); });
    return () => { live = false; };
  }, [accountId, voiceRefresh]);
  const [rrSpeed, setRrSpeed] = useState<SpeedStep>(DEFAULT_SPEED_STEP);
  const [rrCadence, setRrCadence] = useState<CadenceStep>(DEFAULT_CADENCE_STEP);
  const [rrTone, setRrTone] = useState<ToneId>(DEFAULT_TONE_ID);
  const credits = useCredits();
  const rrState = useRerecordState(id, m);
  const anotherInFlight = useAnotherInFlight(id);
  // NEV-89: recording a saved script edit shows the Creating screen, then returns Home.
  const [creating, setCreating] = useState(false);
  const focused = useIsFocused();
  const inFlight = rrState.status === "recording" || rrState.status === "charged";

  useEffect(() => {
    if (!creating || inFlight) return;
    if (rrState.status !== "done") setCreating(false);
    else if (focused) {
      setCreating(false);
      // The Library index redirects to Home.
      router.dismissTo("/library");
    }
  }, [creating, inFlight, rrState.status, focused, router]);

  useFocusEffect(
    useCallback(() => {
      if (PAYWALL_ENABLED) { setCreditsError(false); void fetchCredits().catch(() => setCreditsError(true)); }
    }, []),
  );

  useEffect(() => {
    let live = true;
    const load = () =>
      Promise.all([library.get(id), loadAttempts(id)]).then(
        ([x]) => live && !(deleting.current && !x) && setM(x),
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

  // Only the page on screen takes the session; one still open under another page must not.
  useEffect(() => {
    if (m && focused) initSession(id, m.hasAudio, m.hasUnrecordedEdit);
  }, [id, m, focused]);

  useEffect(() => {
    if (m != null) {
      // An unfinished re-record may be paid for, and only the same choices get it back.
      const from = unfinishedChoices(m) ?? m;
      setRrVoiceId(from.voiceId || null);
      setRrSpeed(resolveSpeed(from.speedStep).id);
      setRrCadence(resolveCadence(from.cadenceStep).id);
      setRrTone((from as { tone?: ToneId }).tone ?? DEFAULT_TONE_ID);
    }
  }, [id, m]);

  useEffect(() => {
    if (rrState.status === "no_credits" && PAYWALL_ENABLED && shouldShowPaywall(credits)) setPaywallOpen(true);
  }, [rrState.status, credits]);

  // Recordings can also arrive without a purchase on this screen, or after the listener left it.
  useEffect(() => {
    if (m && rrState.status === "no_credits" && credits && !needsRecordingFirst(credits)) purchaseSettled(id, m.hasAudio, m.hasUnrecordedEdit);
  }, [id, m, rrState.status, credits]);

  if (m === undefined) return <Screen />;
  if (m === null) {
    return (
      <Screen title="Not found">
        <Text style={type.muted}>This item is not saved on this device.</Text>
      </Screen>
    );
  }
  const recording: Manifestation = m;
  const recordingVoice = isFixedRecordingVoice(m.voiceId) ? describeVoice(m.voiceId) : null;
  const canRecordVoice = voiceReady && (!recordingVoice || !!fixedVoice);

  const newLines = editing ? linesFromText(script) : m.lines;
  const scriptChanged = editing && !sameLines(newLines, m.lines);

  const startEdit = () => {
    setTitle(m.title);
    setScript(m.lines.join("\n"));
    setMsg("");
    setEditing(true);
    setSelectedTab("edit");
  };
  const handleEditScript = () => {
    if (PAYWALL_ENABLED && signedIn && isEditScriptGated(credits)) { setPaywallOpen(true); } else { startEdit(); }
  };

  const save = async () => {
    if (!newLines.length) return setMsg("The script needs at least one line.");
    if (newLines.length > MAX_LINES) return setMsg(SCRIPT_TOO_LONG);
    const editCount = scriptChanged ? (m.editCount ?? 0) + 1 : (m.editCount ?? 0);
    // Preserve a stable recording timestamp for legacy items before updatedAt is bumped.
    const preservedRecordedAt = m.hasAudio && m.recordedAt === undefined ? { recordedAt: m.updatedAt } : {};
    const next: Manifestation = { ...m, title: cleanTitle(title) || m.title, lines: newLines, updatedAt: Date.now(), editCount, ...preservedRecordedAt, ...(scriptChanged && m.hasAudio ? { hasUnrecordedEdit: true } : {}) };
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

  // Only the title and updatedAt change. The player hears of the save from the library and keeps
  // playing with the new title (#728); nothing here touches it.
  const saveRename = async () => {
    if (!titleEditing.current) return;
    titleEditing.current = false;
    setRenaming(false);
    const renamed = applyRename(m, renameText);
    if (!renamed || renamed.title === m.title) return;
    setRenameSaving(true);
    try {
      await library.rename(m.id, renamed.title);
      setRenameMsg("");
    } catch (e) { setRenameMsg(e instanceof Error ? e.message : "Could not save. The device may be full."); }
    finally { setRenameSaving(false); }
  };

  const remove = async () => {
    deleting.current = true;
    try { await library.remove(m.id); await forgetAttempts(m.id); router.dismissTo("/library"); }
    catch (e) { deleting.current = false; setMsg(e instanceof Error ? e.message : "Could not delete."); }
  };

  const recordLabel = PAYWALL_ENABLED && credits?.paywallEnabled && !credits.unlimited ? "Re-Record · 1 recording" : "Re-Record";
  const chargeMessage = rrState.balance === "unlimited" ? "Unlimited recordings." : rrState.balance !== null ? `1 recording used. ${rrState.balance} left.` : "1 recording used.";
  const failMessage = computeFailMessage(rrState.failReason, rrState.creditReturned);
  const isRecording = rrState.status === "recording";
  const deepenNeedsGate = shouldGateDeepenPanel(credits, signedIn, PAYWALL_ENABLED, creditsError, false);
  const deepenLoading = createDisabledWhileCreditsLoading(credits, signedIn, PAYWALL_ENABLED, creditsError);

  const paywallSheet = PAYWALL_ENABLED && paywallOpen && credits !== null && shouldShowPaywall(credits) ? (
    <PaywallSheet credits={credits} purchaseClient={purchaseClient} onClose={() => setPaywallOpen(false)} onPurchased={() => { setPaywallOpen(false); purchaseSettled(id, m.hasAudio, m.hasUnrecordedEdit); void settleCreditsAfterPurchase(credits.balance); }} />
  ) : null;

  const record = () => {
    if (!canRecordVoice) return;
    setCreating(!!m.hasUnrecordedEdit);
    void startRecording({ ...m, voiceId: recordingVoice?.id ?? rrVoiceId ?? m.voiceId, speedStep: rrSpeed, cadenceStep: rrCadence, tone: rrTone }, recordingVoice?.id, m.voiceId);
  };

  // "done" stays here until the redirect, so the old page does not flash (or waits for this tab to be focused).
  if (creating && (inFlight || rrState.status === "done")) {
    return (
      <>
        <Stack.Screen options={{ title: "Creating…" }} />
        {/* onRetry is only reachable from the failed view, which this page shows itself. */}
        <GeneratingScreen wish={m.lines.join(" ")} isScript making onRetry={record} />
      </>
    );
  }

  const hero = (
    <View style={s.hero}>
      <View style={s.titleRow}>
        {renaming ? (
          <TextInput
            accessibilityLabel="Recording title"
            value={renameText}
            onChangeText={setRenameText}
            onBlur={saveRename}
            onSubmitEditing={saveRename}
            onKeyPress={({ nativeEvent }) => {
              if (nativeEvent.key === "Escape") {
                titleEditing.current = false;
                setRenaming(false);
              }
            }}
            maxLength={MAX_TITLE}
            autoFocus
            selectTextOnFocus
            returnKeyType="done"
            style={s.h1}
          />
        ) : (
          <Pressable style={[s.titleRow, { flex: 1, minHeight: 44 }]} accessibilityRole="button" accessibilityLabel="Edit title" disabled={editing || isRecording || renameSaving} accessibilityState={{ disabled: editing || isRecording || renameSaving }} onPress={() => { setRenameText(m.title); setRenameMsg(""); titleEditing.current = true; setRenaming(true); }}>
            <Text style={s.h1} accessibilityRole="header" numberOfLines={1}>{displayTitle(m.title) || "Untitled"}</Text>
            <Text style={s.renameBtnText} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">✏</Text>
          </Pressable>
        )}
      </View>
      {m.title === FALLBACK_TITLE ? <Text style={type.muted}>Tap the title to rename this recording.</Text> : null}
      {renameMsg ? <Text accessibilityRole="alert" style={s.warn}>{renameMsg}</Text> : null}
      <Text style={type.muted} numberOfLines={1}>
        {m.voiceName || "Voice"}{m.hasAudio ? ` · Recorded ${new Date(m.recordedAt ?? m.updatedAt).toLocaleDateString()}` : ""}
      </Text>
      {!editing ? <RecordingTabs selected={selectedTab} onSelect={setSelectedTab} /> : null}
    </View>
  );

  const tabPanel = selectedTab === "voice" ? (
    <View style={s.tabPanel} testID="recording-tab-voice">
      {!m.hasAudio ? <Text style={type.muted}>This recording is not on this device.</Text> : null}
      {PAYWALL_ENABLED && m.hasAudio && (rrState.status === "saved_not_recorded" || rrState.status === "idle") && (credits === null || (credits.paywallEnabled && !credits.unlimited)) ? (
        <Text testID="uses-copy" style={type.muted}>Uses 1 recording.</Text>
      ) : null}
      {(rrState.status === "saved_not_recorded" || rrState.status === "idle" || rrState.status === "failed" || rrState.status === "no_credits") && !isRecording ? <Button kind="primary" label={recordLabel} disabled={!canRecordVoice || anotherInFlight} onPress={record} /> : null}
      {anotherInFlight ? <Text accessibilityLiveRegion="polite" style={type.muted}>Another recording is being made. Wait for it to finish.</Text> : null}
      {rrState.status === "recording" ? <Text accessibilityLiveRegion="polite" style={type.muted}>Recording in progress. This takes up to half a minute.</Text> : null}
      {rrState.status === "charged" ? <Text accessibilityLiveRegion="polite" style={type.muted}>{chargeMessage}</Text> : null}
      {rrState.status === "done" ? <Text accessibilityLiveRegion="polite" style={type.muted}>{doneMessage(recording.editCount)}</Text> : null}
      {rrState.status === "no_credits" ? <Text accessibilityLiveRegion="polite" style={s.warn}>You have no recordings left. Get more to keep going.</Text> : null}
      {rrState.status === "failed" ? <RerecordFailureFeedback message={failMessage} hint={rrState.failHint} failCode={rrState.failCode} supportCode={rrState.supportCode} attemptId={rrState.attemptId} build={rrState.build} onEditScript={handleEditScript} /> : null}
      {voiceReady && !canRecordVoice && <Text style={type.muted}>This recording must keep its fixed voice, which is unavailable for this account.</Text>}
      {!voiceReady && <Text style={type.muted}>Checking the recording voice…</Text>}
      {accountVoice.accountId === accountId && accountVoice.status === "error" && <Button label="Retry voice lookup" onPress={() => setVoiceRefresh(n => n + 1)} />}
      {voiceReady && <DeliverySection
        voiceId={recordingVoice?.id ?? rrVoiceId ?? m.voiceId}
        voiceName={recordingVoice?.name ?? describeVoice(rrVoiceId ?? m.voiceId).name}
        fixedVoiceName={recordingVoice?.name}
        toneId={rrTone}
        speedStep={rrSpeed}
        cadenceStep={rrCadence}
        disabled={isRecording}
        onPickVoice={setRrVoiceId}
        onPickTone={setRrTone}
        onPickSpeed={setRrSpeed}
        onPickCadence={setRrCadence}
        split
      />}
    </View>
  ) : (
    <View style={s.tabPanel} testID="recording-tab-edit">
      {editing ? (
        <>
          <Text style={type.muted}>Title</Text>
          <TextInput accessibilityLabel="Title" value={title} onChangeText={setTitle} maxLength={MAX_TITLE} style={s.input} placeholderTextColor={colors.muted} />
          <Text style={type.muted}>Script, one line per row</Text>
          <TextInput accessibilityLabel="Script" value={script} onChangeText={setScript} multiline style={[s.input, s.area]} placeholderTextColor={colors.muted} />
          {scriptChanged && m.hasAudio ? <Text style={s.warn}>The existing recording plays until you re-record with the new script.</Text> : null}
          <View style={s.acts}>
            <Button kind="primary" label="Save" onPress={save} />
            <Button label="Cancel" onPress={() => { setEditing(false); setMsg(""); }} />
          </View>
          {msg ? <Text accessibilityLiveRegion="polite" style={type.muted}>{msg}</Text> : null}
        </>
      ) : (
        <>
          <Button label="Edit full script" onPress={handleEditScript} disabled={isRecording} />
          <Button label="Deepen" disabled={isRecording || confirming || deepenLoading} onPress={() => deepenNeedsGate ? setPaywallOpen(true) : setDeepenIsActive(true)} />
          {confirming ? <View style={s.acts}><Text style={type.muted}>Delete this recording from this device?</Text><Button kind="danger" label="Delete for good" onPress={remove} /><Button label="Keep" onPress={() => setConfirming(false)} /></View> : <Button kind="danger" label="Delete" onPress={() => setConfirming(true)} />}
        </>
      )}
    </View>
  );

  // ─── Main scrollable content ───────────────────────────────────────────────

  return (
    <>
      <Stack.Screen options={{ title: "Edit Recording" }} />
      <Screen hero={hero} scrollRef={pageScrollRef} fill>
        {!editing && m.hasAudio && rrState.status === "saved_not_recorded" ? (
          <View testID="edited-not-recorded-banner" style={s.editedBanner}>
            <Text style={s.editedBannerText}>Script edited. Your recording still uses the old script.</Text>
            {selectedTab !== "voice" ? <Button kind="primary" label="Review Voice Options" onPress={() => setSelectedTab("voice")} /> : null}
          </View>
        ) : null}
        {tabPanel}
        {deepenIsActive && !editing ? <DeepenPanel key={recording.id} m={recording} disabled={isRecording || confirming} initiallyOpen scrollRef={pageScrollRef} onDone={(vid) => router.navigate(`/library/${vid}`)} onClose={() => setDeepenIsActive(false)} /> : null}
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
    h1: { color: colors.text, fontSize: 20, fontWeight: "700" as const, flex: 1 },
    tabPanel: { minHeight: 116, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: space.md, gap: space.sm, backgroundColor: colors.card },
    editedBanner: { borderWidth: 1, borderColor: colors.accentText, borderRadius: radius.md, padding: space.md, gap: space.sm, backgroundColor: colors.card },
    editedBannerText: { color: colors.text, fontSize: 15, lineHeight: 22 },
    renameBtnText: { color: colors.muted, fontSize: 16 },
  });
}
