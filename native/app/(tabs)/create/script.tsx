import { deliveryCapabilities } from "@/lib/voice/deliveryCapabilities";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Text, View } from "react-native";
import { Redirect, Stack, usePreventRemove, useRouter } from "expo-router";
import { canCreate, isSignedIn } from "@/lib/createGate";
import { useAccount } from "../../../src/accountStore";
import { clearPaywallError, edit, leave, newVariation, pickCadence, pickSpeed, pickTone, pickVoice, save, useCreate, updateMade } from "../../../src/create/session";
import { LandOnHome } from "../../../src/create/LandOnHome";
import { DeliverySection } from "../../../src/ui/DeliverySection";
import { isActive } from "../../../src/player/nowPlaying";
import { nowPlaying, useNowPlaying } from "../../../src/player/nowPlayingStore";
import { Button, Gate, useCreateStyles } from "../../../src/create/ui";
import { PlaybackBar } from "../../../src/ui/PlaybackBar";
import { WaitingPhrases } from "../../../src/create/WaitingPhrases";
import { Screen } from "../../../src/ui/Screen";
import { ScriptBox } from "../../../src/ui/ScriptBox";
import { GeneratingScreen } from "../../../src/create/GeneratingScreen";
import { DEFAULT_TONE_ID } from "@/lib/delivery";
import { DEFAULT_CADENCE_STEP, DEFAULT_SPEED_STEP } from "@/lib/voice/options";
import { charOverage, editEnablesRerecord, editScriptFromMade, linesFromText, rrErrorMessage } from "@/lib/scriptEdit";
import { deriveReviewStatus, showTopNote } from "@/lib/reviewStatus";
import { api } from "../../../src/api";
import { ApiError } from "@/lib/api/client";
import { type FailureRef, failureRef, keepsAttempt } from "@/lib/failureRef";
import { space } from "../../../src/theme";
import { useTheme } from "../../../src/appearanceContext";
import { PAYWALL_ENABLED } from "../../../src/config";
import { fetchCredits, settleCreditsAfterPurchase, useCredits } from "../../../src/creditsStore";
import { purchaseClient } from "../../../src/paywall/purchaseClient";
import { PaywallSheet } from "../../../src/paywall/PaywallSheet";
import { shouldShowPaywall } from "@/lib/paywall";
import { CopyCode } from "../../../src/ui/CopyCode";
import { codeRef, newAttemptId } from "@/lib/attemptId";
import { referenceText } from "../../../src/reference";

type RrStatus = ({ message: string; refused: boolean } & FailureRef) | null;

const SAVE_FAILED = "Could not save your recording. Try saving again. This does not use another recording.";

// Create, step 2: review the generated script before recording. Edits are recorded exactly.
export default function ReviewScript() {
  const { colors } = useTheme();
  const s = useCreateStyles();
  const c = useCreate();
  const signedIn = isSignedIn(useAccount());
  const router = useRouter();
  const np = useNowPlaying();
  const credits = useCredits();
  const [creditsError, setCreditsError] = useState(false);
  // Fix #298: initialize from c.made if already set, "" if the screen was pushed before
  // generate() completed (non-paywall path). The useEffect below syncs when c.made populates.
  const [editScript, setEditScript] = useState(() => editScriptFromMade(c.made));
  const [busy, setBusy] = useState<"recording" | "saving" | null>(null);
  // A ref, not state: a second tap can land before the screen re-renders (#615).
  const rrLock = useRef(false);
  /** The failed attempt whose recording the server may still hold, and the request it was for: a retry sends its id (NEV-101). */
  const unresolved = useRef<{ request: string; attemptId: string; firstSentAt: number } | null>(null);
  const [rrStatus, setRrStatus] = useState<RrStatus>(null);
  /** The audio whose save failed, and the choices on screen when it did. */
  const [unsaved, setUnsaved] = useState<Pick<typeof c, "voiceId" | "tone" | "speedStep" | "cadenceStep"> & { audio?: ArrayBuffer } | null>(null);

  // Fix #298: sync editScript whenever c.made changes (null→populated or new variation).
  useEffect(() => {
    if (c.made) setEditScript(editScriptFromMade(c.made));
  }, [c.made]);

  // When a no_credits paywall error arrives but credits haven't loaded yet, kick a fresh
  // fetch so the PaywallSheet (or fallback message) can render.
  useEffect(() => {
    if (PAYWALL_ENABLED && c.paywallError?.type === "no_credits" && credits === null) {
      setCreditsError(false);
      fetchCredits().catch(() => setCreditsError(true));
    }
  }, [c.paywallError, credits]);

  // Cancel any in-flight request when Script is popped so stale results never surface.
  useEffect(() => () => { leave(); }, []);

  // While a creation or re-record is in flight the server may already have charged the recording,
  // and a pop would drop its answer (above). So the screen cannot be left until the request ends,
  // nor while the recording is being saved.
  // Expo's Stack is a native stack, so the removal is refused with React Navigation's usePreventRemove
  // (re-exported by expo-router), which Native Stack honours for the back arrow, the swipe, a
  // hardware back and a pop from anywhere (the Create tab pops its stack). The header and gesture
  // options below hide the exits as well. The failure and paywall states that follow are left as before.
  const noop = useCallback(() => {
    if (__DEV__) console.warn("ReviewScript: navigation blocked while creating or saving");
  }, []);
  usePreventRemove(c.making || busy !== null, noop);

  if (c.savedId && !busy) return <LandOnHome id={c.savedId} />;

  if (c.making || (c.made && !c.made.recording)) {
    const failure = c.making ? null : c.made;
    return (
      <>
        <Stack.Screen options={{ title: c.making ? "Creating…" : "Creation failed", gestureEnabled: !c.making, headerBackVisible: !c.making }} />
        {!c.making && c.gate && !signedIn ? (
          <Screen title="Creation failed">
            <Gate signedIn={signedIn} />
          </Screen>
        ) : <GeneratingScreen
          wish={c.want}
          making={c.making}
          failedNote={failure?.note}
          supportCode={failure?.supportCode}
          attemptId={failure?.attemptId}
          build={failure?.build}
          creditReturned={!!failure?.creditReturned && !failure.note.includes("No credit was used.")}
          onRetry={() => { newVariation(); }}
        />}
      </>
    );
  }

  // Paywall errors are shown inline on Script — no router.back() to Wish.
  if (PAYWALL_ENABLED && c.paywallError) {
    return (
      <>
        <Stack.Screen options={{ title: "Creating…", gestureEnabled: true, headerBackVisible: true }} />
        <Screen
          title="Couldn't create your recording"
          footer={
            <>
              {c.paywallError.type === "sign_in" ? (
                <>
                  <Text style={s.muted}>Sign in to continue recording. Your wish is kept.</Text>
                  <Button small label="Sign in" onPress={() => { clearPaywallError(); leave(); router.navigate("/account"); }} />
                </>
              ) : null}
              {c.paywallError.type === "timeout" ? (
                <>
                  <Text style={s.muted}>
                    {c.paywallError.creditReturned
                      ? "Recording timed out. Your recording balance was restored."
                      : "Recording timed out."}
                  </Text>
                  <Button small label="Try again" onPress={() => { clearPaywallError(); newVariation(); }} />
                </>
              ) : null}
              {c.paywallError.type === "no_credits" && (credits === null || !shouldShowPaywall(credits)) ? (
                <>
                  <Text style={s.muted}>
                    No recordings available.{" "}
                    {credits === null
                      ? creditsError ? "Could not check your balance." : "Checking your balance…"
                      : "Sign in or get recordings to continue."}
                  </Text>
                  <Button small label="Try again" onPress={() => { clearPaywallError(); }} />
                </>
              ) : null}
              <Button small label="← Change my wish" onPress={() => { clearPaywallError(); leave(); router.back(); }} />
            </>
          }
        >
          <WaitingPhrases />
        </Screen>
        {PAYWALL_ENABLED && c.paywallError.type === "no_credits" && credits !== null && shouldShowPaywall(credits) ? (
          <PaywallSheet
            credits={credits}
            purchaseClient={purchaseClient}
            onClose={clearPaywallError}
            onPurchased={() => {
              clearPaywallError();
              void settleCreditsAfterPurchase(credits?.balance ?? 0);
              newVariation();
            }}
          />
        ) : null}
      </>
    );
  }

  // No result, not in-flight, no paywall error → direct navigation without go(); send to Wish.
  if (!c.made) return <Redirect href="/create" />;

  const scriptDiffers = editEnablesRerecord(c.made.lines, editScript);
  const recording = c.made.recording;
  const fixedVoice = recording?.voiceRoute === "adult";
  const audible = deliveryCapabilities(fixedVoice ? recording.voiceId : c.voiceId);
  const capabilities = fixedVoice ? audible : { tone: true, speed: true };
  const deliveryDiffers = ((audible.tone || c.made.lines.length > 1) && c.tone !== (c.made.tone ?? DEFAULT_TONE_ID)) ||
    (capabilities.speed && c.speedStep !== (c.made.speedStep ?? DEFAULT_SPEED_STEP)) ||
    ((!fixedVoice || c.made.lines.length > 1) && c.cadenceStep !== (c.made.cadenceStep ?? DEFAULT_CADENCE_STEP));
  const voiceChanged = !!recording && !fixedVoice && c.voiceId !== recording.voiceId;
  const canRetryVoice = voiceChanged && c.voiceId === recording.requestedVoiceId && !scriptDiffers && !deliveryDiffers;
  const needsRerecord = scriptDiffers || deliveryDiffers || (voiceChanged && !canRetryVoice);
  const over = charOverage(editScript);
  const saving = busy === "saving";
  // Compared with the failed save, not with `needsRerecord`: that stays true when the server replaced the
  // requested voice, so a retry through it would pay for the same recording twice.
  const retrySave = !!unsaved && unsaved.audio === recording?.audio && !scriptDiffers &&
    unsaved.voiceId === c.voiceId && unsaved.tone === c.tone &&
    unsaved.speedStep === c.speedStep && unsaved.cadenceStep === c.cadenceStep;
  // The save-failed message has no code of its own: a later failed re-record's code must not show under it.
  const rrShown = retrySave && !saving ? { message: SAVE_FAILED, refused: false, supportCode: undefined, attemptId: undefined } : rrStatus;
  const rrMessage = rrShown?.message ?? "";

  // Fix #301: derive a single status from the current state.
  const status = deriveReviewStatus({
    rrMessage,
    rrCode: rrShown?.supportCode ?? rrShown?.attemptId,
    rrRefused: rrShown?.refused ?? false,
    scriptDiffers,
    over,
  });

  // Fix #301: top note shown only when it describes the current content of the box.
  const topNote = showTopNote(c.made.note, rrMessage, scriptDiffers)
    ? c.made.note
    : null;

  const recordThis = async (recordEdits: boolean) => {
    if (rrLock.current) return;
    const lines = linesFromText(editScript);
    if (recordEdits && (!lines.length || over > 0)) return;
    rrLock.current = true;
    // Before the save: a Library change restarts a playlist that is still playing.
    // A player that cannot stop must not stop the recording being saved.
    try { nowPlaying.stop(); } catch (e) { console.warn("ReviewScript: could not stop playback", e); }
    setRrStatus(null);
    let audio = recording?.audio;
    try {
      if (recordEdits) {
        setBusy("recording");
        audio = await rerecord(lines);
        if (!audio) return;
      }
      setBusy("saving");
      // iOS has no live regions; Android and the web announce the region around the button.
      AccessibilityInfo.announceForAccessibility?.("Saving…");
      await save().catch(() => setUnsaved({ audio, voiceId: c.voiceId, tone: c.tone, speedStep: c.speedStep, cadenceStep: c.cadenceStep }));
    } finally {
      rrLock.current = false;
      setBusy(null);
    }
  };

  /** One paid request. Gives the new audio, or nothing with the failure on screen. */
  const rerecord = async (lines: string[]): Promise<ArrayBuffer | undefined> => {
    // This re-record's own attempt id, sent with the request: a failure with no answer (network, timeout)
    // is still copied under the id of this attempt, not the generation's.
    const voiceId = c.made?.recording?.voiceRoute === "adult" ? c.made.recording.voiceId : c.voiceId;
    const options = { originalVoiceId: c.made?.recording?.voiceId, originalLines: c.made?.lines, speedStep: c.speedStep, cadenceStep: c.cadenceStep, tone: c.tone };
    const request = JSON.stringify([lines, voiceId, options]);
    const attempt = unresolved.current?.request === request ? unresolved.current : { request, attemptId: newAttemptId(), firstSentAt: Date.now() };
    unresolved.current = null;
    const { attemptId } = attempt;
    try {
      const r = await api.rerecord(lines, voiceId, { ...options, attemptId });
      updateMade(r.audio, r.mime, r.voiceId, lines, r.starts, r.lineEnds, r.requestedVoiceId ?? c.voiceId, r.voiceRoute);
      return r.audio;
    } catch (e) {
      if (keepsAttempt(e, attempt.firstSentAt)) unresolved.current = attempt;
      const apiCode = e instanceof ApiError ? e.code : undefined;
      setRrStatus({
        message: rrErrorMessage(apiCode, e instanceof ApiError ? e.message : undefined),
        ...failureRef(e, { attemptId }),
        refused: apiCode === "not_recordable",
      });
    }
  };

  const toCreate = () => { leave(); router.dismissTo("/create"); };

  if (busy === "recording") {
    return (
      <Screen title="Recording your edits…">
        <Stack.Screen options={{ title: "Re-recording…", gestureEnabled: false, headerBackVisible: false }} />
        <Text style={s.muted}>This takes up to half a minute. Keep this screen open.</Text>
        <WaitingPhrases />
      </Screen>
    );
  }

  return (
    <Screen
      title="Review your script"
      footer={
        <>
          <View accessibilityLiveRegion="polite">
            <Button
              label={saving ? "Saving…" : retrySave ? "Try saving again" : "Record"}
              onPress={() => void recordThis(needsRerecord && !retrySave)}
              disabled={saving || over > 0 || !editScript.trim()}
              busy={saving}
            />
          </View>
          {canRetryVoice && !retrySave ? (
            <Button small label="Re-record with selected voice" onPress={() => void recordThis(true)} disabled={saving} />
          ) : null}
          <View style={{ alignItems: "center" }}>
            <Button small label="Cancel" onPress={toCreate} disabled={saving} />
          </View>
          {isActive(np) ? <PlaybackBar np={np} /> : null}
        </>
      }
    >
      <Stack.Screen options={{ title: "Review your script", gestureEnabled: !saving, headerBackVisible: !saving }} />
      {/* Fix #301: top note only when it truthfully describes the box contents. */}
      {topNote ? <Text style={s.muted}>{topNote}</Text> : null}
      {/* #315: show support code with Copy when the initial generation was refused at the gate. */}
      {topNote && c.made?.supportCode ? (
        <CopyCode
          prefix="Code"
          code={c.made.supportCode.slice(0, 8)}
          text={referenceText(c.made)}
        />
      ) : null}
      <Text style={[s.muted, { fontSize: 12 }]}>✏ Tap to edit any word.</Text>
      <ScriptBox
        accessibilityLabel="Script"
        editable={!saving}
        value={editScript}
        onChangeText={(t) => { setEditScript(t); setRrStatus(null); }}
        onClear={() => { edit({ want: "" }); toCreate(); }}
        multiline
        style={[s.card, { color: colors.text, minHeight: 120, textAlignVertical: "top", lineHeight: 22, padding: space.md, ...(scriptDiffers ? { borderColor: colors.accent } : {}) }]}
      />
      {over > 0 ? (
        <Text style={[s.muted, { color: colors.warn, fontSize: 12 }]}>{over} character{over !== 1 ? "s" : ""} to cut.</Text>
      ) : null}
      {/* Fix #301: single status slot — one message, never two contradicting ones. */}
      {status.message ? (
        <View>
          <Text
            accessibilityRole="alert"
            style={[s.muted, { fontSize: 12 }, status.isError ? { color: colors.warn } : {}]}
          >
            {status.message}
          </Text>
          {status.code ? (
            <CopyCode
              prefix="Code"
              code={codeRef(status.code)}
              text={referenceText(rrStatus ?? {})}
            />
          ) : null}
        </View>
      ) : null}
      <DeliverySection
        voiceId={fixedVoice ? recording.voiceId : c.voiceId}
        voiceName={c.voiceName}
        fixedVoiceName={fixedVoice ? recording?.voiceName : undefined}
        toneId={c.tone}
        speedStep={c.speedStep}
        cadenceStep={c.cadenceStep}
        disabled={saving}
        chips
        onPickVoice={(id) => void pickVoice(id)}
        onPickTone={(id) => void pickTone(id)}
        onPickSpeed={(id) => void pickSpeed(id, false)}
        onPickCadence={(id) => void pickCadence(id, false)}
      />
      {c.gate || !canCreate(signedIn, c.used) ? <Gate signedIn={signedIn} /> : null}
    </Screen>
  );
}
