import { useEffect, useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { Redirect, Stack, usePreventRemove, useRouter } from "expo-router";
import { canCreate, isSignedIn } from "@/lib/createGate";
import { useAccount } from "../../../src/accountStore";
import { clearPaywallError, leave, newVariation, pickCadence, pickSpeed, pickTone, pickVoice, useCreate, updateMade } from "../../../src/create/session";
import { DeliverySection } from "../../../src/ui/DeliverySection";
import { isActive } from "../../../src/player/nowPlaying";
import { useNowPlaying } from "../../../src/player/nowPlayingStore";
import { Button, Gate, useCreateStyles } from "../../../src/create/ui";
import { PlaybackBar } from "../../../src/ui/PlaybackBar";
import { WaitingPhrases } from "../../../src/create/WaitingPhrases";
import { Screen } from "../../../src/ui/Screen";
import { GeneratingScreen } from "../../../src/create/GeneratingScreen";
import { DEFAULT_TONE_ID } from "@/lib/delivery";
import { DEFAULT_CADENCE_STEP, DEFAULT_SPEED_STEP } from "@/lib/voice/options";
import { charOverage, editEnablesRerecord, editScriptFromMade, linesFromText, rrErrorMessage } from "@/lib/scriptEdit";
import { deriveReviewStatus, showTopNote } from "@/lib/reviewStatus";
import { api } from "../../../src/api";
import { ApiError } from "@/lib/api/client";
import { type FailureRef, failureRef } from "@/lib/failureRef";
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
  const [rerecording, setRerecording] = useState(false);
  const [rrStatus, setRrStatus] = useState<RrStatus>(null);
  // Reset to show GeneratingFailedScreen whenever a new failed result arrives
  const [showFailed, setShowFailed] = useState(true);
  useEffect(() => { if (!c.made?.recording) setShowFailed(true); }, [c.made]);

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

  // Guards the cleanup below: when the 90 s watchdog fires leave() first, the unmount cleanup
  // must not fire a second leave() — that would increment run past the counter of any new creation
  // the user starts after the watchdog releases the screen, causing their response to be dropped.
  const watchdogFiredRef = useRef(false);

  // Cancel any in-flight request when Script is popped so stale results never surface.
  useEffect(() => () => { if (!watchdogFiredRef.current) leave(); }, []);

  // While the creation is in flight the server may already have charged the recording, and a pop
  // would drop its answer (above). So the screen cannot be left until the request ends. Expo's
  // Stack is a native stack, so the removal is refused with React Navigation's usePreventRemove
  // (re-exported by expo-router), which Native Stack honours for the back arrow, the swipe, a
  // hardware back and a pop from anywhere (the Create tab pops its stack). The header and gesture
  // options below hide the exits as well. The failure and paywall states that follow are left as before.
  usePreventRemove(c.making, () => {});

  // Belt-and-suspenders: if the session watchdog somehow fails to clear making (unhandled
  // exception, frozen store), force leave() after the same 90 s ceiling so the lock releases.
  useEffect(() => {
    if (!c.making) return;
    const id = setTimeout(() => { watchdogFiredRef.current = true; leave(); }, 90_000);
    return () => clearTimeout(id);
  }, [c.making, leave]);

  if (c.making || (c.made && !c.made.recording && !c.made.gateBlock && showFailed)) {
    return (
      <>
        <Stack.Screen options={{ title: c.making ? "Creating…" : "Creation failed", gestureEnabled: !c.making, headerBackVisible: !c.making }} />
        <GeneratingScreen
          wish={c.want}
          making={c.making}
          failedNote={!c.making && c.made ? (c.made.note ?? undefined) : undefined}
          supportCode={!c.making && c.made ? (c.made.supportCode ?? undefined) : undefined}
          attemptId={!c.making && c.made ? (c.made.attemptId ?? undefined) : undefined}
          build={!c.making && c.made ? (c.made.build ?? undefined) : undefined}
          creditReturned={!c.making && c.made ? (c.made.creditReturned ?? false) : false}
          onRetry={() => { newVariation(); }}
          onEditScript={() => setShowFailed(false)}
        />
      </>
    );
  }

  // Paywall errors are shown inline on Script — no router.back() to Wish.
  if (PAYWALL_ENABLED && c.paywallError) {
    return (
      <>
        <Stack.Screen options={{ title: "Creating…" }} />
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
  const deliveryDiffers = c.tone !== (c.made.tone ?? DEFAULT_TONE_ID) ||
    c.speedStep !== (c.made.speedStep ?? DEFAULT_SPEED_STEP) ||
    c.cadenceStep !== (c.made.cadenceStep ?? DEFAULT_CADENCE_STEP) ||
    c.voiceId !== (c.made.recording?.voiceId ?? c.voiceId);
  const needsRerecord = scriptDiffers || deliveryDiffers;
  const over = charOverage(editScript);

  // Fix #301: derive a single status from the current state.
  const status = deriveReviewStatus({
    rrMessage: rrStatus?.message ?? "",
    rrCode: rrStatus?.supportCode ?? rrStatus?.attemptId,
    rrRefused: rrStatus?.refused ?? false,
    scriptDiffers,
    over,
  });

  // Fix #301: top note shown only when it describes the current content of the box.
  const topNote = showTopNote(c.made.note, rrStatus?.message ?? "", scriptDiffers)
    ? c.made.note
    : null;

  const recordThis = async () => {
    if (rerecording) return;
    const lines = linesFromText(editScript);
    if (!needsRerecord) {
      router.push("/create/recording");
      return;
    }
    if (!lines.length || over > 0) return;
    setRerecording(true);
    setRrStatus(null);
    // This re-record's own attempt id, sent with the request: a failure with no answer (network, timeout)
    // is still copied under the id of this attempt, not the generation's.
    const attemptId = newAttemptId();
    try {
      const r = await api.rerecord(lines, c.voiceId, { speedStep: c.speedStep, cadenceStep: c.cadenceStep, tone: c.tone, attemptId });
      await updateMade(r.audio, r.mime, r.voiceId, lines);
      router.push("/create/recording");
    } catch (e) {
      const apiCode = e instanceof ApiError ? e.code : undefined;
      setRrStatus({
        message: rrErrorMessage(apiCode, e instanceof ApiError ? e.message : undefined),
        ...failureRef(e, { attemptId }),
        refused: apiCode === "not_recordable",
      });
    } finally {
      setRerecording(false);
    }
  };

  if (rerecording) {
    return (
      <Screen title="Recording your edits…">
        <Stack.Screen options={{ title: "Review your script" }} />
        <Text style={s.muted}>This takes up to half a minute. Keep this screen open.</Text>
        <WaitingPhrases />
      </Screen>
    );
  }

  return (
    <Screen title="Review your script" footer={isActive(np) ? <PlaybackBar np={np} /> : undefined}>
      <Stack.Screen options={{ title: "Review your script" }} />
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
      <TextInput
        accessibilityLabel="Script"
        value={editScript}
        onChangeText={(t) => { setEditScript(t); setRrStatus(null); }}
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
        voiceId={c.voiceId}
        voiceName={c.voiceName}
        toneId={c.tone}
        speedStep={c.speedStep}
        cadenceStep={c.cadenceStep}
        initiallyOpen
        onPickVoice={(id) => void pickVoice(id)}
        onPickTone={(id) => void pickTone(id)}
        onPickSpeed={(id) => void pickSpeed(id, false)}
        onPickCadence={(id) => void pickCadence(id, false)}
      />
      <View style={s.row}>
        <Button
          label={needsRerecord ? "Re-record with my edits" : "Record this"}
          onPress={() => void recordThis()}
          disabled={over > 0}
        />
        <Button small label="Write a new script" onPress={newVariation} />
      </View>
      <View style={s.row}>
        <Button small label="← Create another" onPress={() => { leave(); router.dismissTo("/create"); }} />
      </View>
      {c.gate || !canCreate(signedIn, c.used) ? <Gate signedIn={signedIn} /> : null}
    </Screen>
  );
}
