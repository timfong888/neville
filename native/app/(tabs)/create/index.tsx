import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, Share, Text, TextInput, View } from "react-native";
import { Link, useFocusEffect, useRouter, useSegments } from "expo-router";
import { EXAMPLES, MAX_WANT } from "@/lib/create";
import { createAccess, createButtonProps, createDisabledWhileCreditsLoading, freeNoteFor, isSignedIn, nameHintInfo, showResetDemo } from "@/lib/createGate";
import { refreshAccount, useAccountView } from "../../../src/accountStore";
import { create, clearPaywallError, edit, load, pickCadence, pickSpeed, pickVoice, reset, setScriptMode, useCreate } from "../../../src/create/session";
import { loadProfileName, useFirstName } from "../../../src/profileNameStore";
import { VoiceSection } from "../../../src/ui/VoiceSection";
import { PAYWALL_ENABLED } from "../../../src/config";
import { needsRecordingFirst, shouldShowPaywall } from "@/lib/paywall";
import { fetchCredits, refreshCredits, settleCreditsAfterPurchase, useCredits } from "../../../src/creditsStore";
import { purchaseClient } from "../../../src/paywall/purchaseClient";
import { PaywallSheet } from "../../../src/paywall/PaywallSheet";
import { isActive } from "../../../src/player/nowPlaying";
import { useNowPlaying } from "../../../src/player/nowPlayingStore";
import { useTheme } from "../../../src/appearanceContext";
import { Button, Gate, useCreateStyles } from "../../../src/create/ui";
import { PlaybackBar } from "../../../src/ui/PlaybackBar";
import { Screen } from "../../../src/ui/Screen";

// Create, step 1: the wish. One tap makes the script and the recording (step 2 shows progress).
export default function Wish() {
  const c = useCreate();
  const router = useRouter();
  const np = useNowPlaying();
  // The same sign-in state the Account tab keeps; it updates here when that changes (#164).
  const { account, checked } = useAccountView();
  const signedIn = isSignedIn(account);
  const access = createAccess(account, checked, c.used);
  const checking = access === "checking";
  const note = freeNoteFor(access, signedIn, c.used);
  // Always call hook unconditionally; ignore result when paywall is off.
  const credits = useCredits();
  const { colors } = useTheme();
  const s = useCreateStyles();
  const firstName = useFirstName();
  const nameHint = nameHintInfo(firstName);
  const [gateCopyLabel, setGateCopyLabel] = useState("Copy");
  const [creditsError, setCreditsError] = useState(false);
  const [preflightPaywall, setPreflightPaywall] = useState(false);
  // Tracks whether go() has eagerly navigated to Script and a result is still expected.
  // Set to true in go() when we push; reset when a gate block or paywall error navigates
  // us back, or when the user manually returns to Wish (via useFocusEffect below).
  const navigatingRef = useRef(false);
  // Guard: only navigate back when we are still inside the Create tab.
  // useSegments()[1] === 'create' is true whether Wish or Script is on top; it is false
  // when the user switched to a different tab (Account, etc.) while Script was showing.
  // Without this guard, a delayed gate-block or paywall result fires router.back() from
  // the wrong tab and pops the user out of wherever they landed.
  const segments: string[] = useSegments() as string[];
  const inCreateTab = segments[1] === 'create';
  // Gate blocks and paywall errors (402/sign_in/timeout) must show their inline UI on
  // this screen, not on Script. If we eagerly navigated, pop back so the user sees the
  // reason here before Script's fallback redirect can fire.
  useEffect(() => {
    if (!PAYWALL_ENABLED || !navigatingRef.current || !inCreateTab) return;
    if (c.made?.gateBlock || c.paywallError) {
      navigatingRef.current = false;
      router.back();
    } else if (c.made) {
      // Success: clear the marker so a subsequent variation gate block or paywall error
      // does not pop Script — the variation flow is Script's responsibility from here.
      navigatingRef.current = false;
    }
  }, [c.made, c.paywallError, router, inCreateTab]);
  // When a 402 arrives before refreshCredits() completes, credits is still null and the
  // PaywallSheet condition is false — the screen appears silent. Kick off a fresh fetch
  // so credits loads and the sheet (or a meaningful message) can render.
  useEffect(() => {
    if (PAYWALL_ENABLED && c.paywallError?.type === "no_credits" && credits === null) {
      setCreditsError(false);
      fetchCredits().catch(() => setCreditsError(true));
    }
  }, [c.paywallError, credits]);
  // Each visit: the draft, the count, the voice, and who is signed in may have changed.
  // Also clears navigatingRef so a gate-block or paywall result that arrives after the user
  // has manually backed out of Script does not call router.back() a second time.
  useFocusEffect(
    useCallback(() => {
      navigatingRef.current = false;
      void load();
      void loadProfileName();
      refreshAccount().catch(() => undefined);
      if (PAYWALL_ENABLED) { setCreditsError(false); fetchCredits().catch(() => setCreditsError(true)); }
    }, []),
  );

  const handleGateCopy = async (code: string) => {
    await Share.share({ message: `Code: ${code}` });
    setGateCopyLabel("Copied");
    setTimeout(() => setGateCopyLabel("Copy"), 2000);
  };
  const go = () => {
    // Never proceed while credits are still loading for a signed-in user.
    // Signed-out users bypass this — their 401 from /api/credits leaves credits null but the
    // gate/sign-in flow must remain reachable. The button is also disabled in this state.
    if (createDisabledWhileCreditsLoading(credits, signedIn, PAYWALL_ENABLED, creditsError)) return;
    // Pre-flight: open the upgrade sheet before any API call when the user has no recordings left.
    // Guard with signedIn: a signed-out user may have stale credits from the previous session;
    // they should reach the sign-in flow, not the purchase sheet.
    if (PAYWALL_ENABLED && signedIn && needsRecordingFirst(credits)) {
      setPreflightPaywall(true);
      return;
    }
    // Start the progress screen as soon as generation is accepted. Waiting for
    // the result leaves the form visibly stuck while the request is in flight.
    if (create()) {
      navigatingRef.current = true;
      router.push("/create/script");
    }
  };
  // Retry: clear the paywall error state and re-submit. The user should not have to
  // scroll past the error to find the Create button — a local Retry is clearer.
  const retry = () => {
    clearPaywallError();
    setCreditsError(false);
    if (PAYWALL_ENABLED) fetchCredits().catch(() => setCreditsError(true));
    go();
  };

  return (
    <>
      {/* The Create button is the footer: it stays in sight and sits just above the keyboard (#149).
          The gate shows with it, so a tap that is refused is answered where the tap was. */}
      <Screen
        title="Type what you want. Hear it as already yours."
        footer={
          <>
            {PAYWALL_ENABLED && c.paywallError?.type === "sign_in" ? (
              <Text style={s.muted}>Sign in to continue recording.</Text>
            ) : null}
            {PAYWALL_ENABLED && c.paywallError?.type === "timeout" ? (
              <>
                <Text style={s.muted}>
                  {c.paywallError.creditReturned ? "Recording timed out. Your recording balance was restored." : "Recording timed out."}
                </Text>
                <Button small label="Try again" onPress={retry} />
              </>
            ) : null}
            {/* When credits haven't loaded yet, the PaywallSheet condition below is false and
                the screen would appear frozen with no feedback. Show a fallback text so the
                user knows a credit issue blocked the request and can retry once credits load. */}
            {PAYWALL_ENABLED && c.paywallError?.type === "no_credits" && (credits === null || !shouldShowPaywall(credits)) ? (
              <>
                <Text style={s.muted}>No recordings available. {credits === null ? (creditsError ? "Could not check your balance." : "Checking your balance…") : "Sign in or get recordings to continue."}</Text>
                <Button small label="Try again" onPress={retry} />
              </>
            ) : null}
            {c.gate ? <Gate signedIn={signedIn} /> : null}
            {checking ? <Text accessibilityLiveRegion="polite" style={s.muted}>Checking your account…</Text> : null}
            <Button {...createButtonProps(c.want, checking || createDisabledWhileCreditsLoading(credits, signedIn, PAYWALL_ENABLED, creditsError), c.making)} onPress={go} />
            {isActive(np) ? <PlaybackBar np={np} /> : null}
          </>
        }
      >
        <Text style={s.muted}>No sign-up. One tap. A short affirmation written and recorded for you.</Text>
        <View style={s.card}>
          {PAYWALL_ENABLED && credits?.paywallEnabled ? (
            <View style={s.row}>
              <Text style={s.muted} accessibilityLabel="recordings balance">
                {credits.unlimited ? "Unlimited" : `${credits.balance} recording${credits.balance !== 1 ? "s" : ""} left`}
              </Text>
            </View>
          ) : null}
          <Text nativeID="want" style={s.muted}>What is already yours?</Text>
          <Text style={[s.muted, { fontStyle: "italic", fontSize: 12 }]}>
            {"To feel I will be is to confess I am not. — Neville Goddard, Feeling Is the Secret."}
          </Text>
          <TextInput
            accessibilityLabelledBy="want"
            aria-labelledby="want"
            style={[s.input, s.area]}
            multiline
            // Return ends typing and puts the keyboard away; a wish is one thought, not paragraphs.
            returnKeyType="done"
            submitBehavior="blurAndSubmit"
            value={c.want}
            maxLength={MAX_WANT}
            placeholder={EXAMPLES[0]}
            placeholderTextColor={colors.muted}
            onChangeText={(want) => edit({ want })}
          />
          {/* Name hint: tells the user the app adds their name, so they don't type it themselves (#315). */}
          <View style={s.row}>
            <Text style={[s.muted, { fontSize: 12, flex: 1 }]}>{nameHint.hint}</Text>
          </View>
          <View style={s.row}>
            {nameHint.nameLabel ? (
              <>
                <Text style={[s.muted, { fontSize: 12 }]}>{nameHint.nameLabel}</Text>
                <Link href="/(tabs)/account" style={[s.link, { fontSize: 12 }]}>Edit</Link>
              </>
            ) : (
              <Link href="/(tabs)/account" style={[s.link, { fontSize: 12 }]}>Set your name in Profile</Link>
            )}
          </View>
          {/* Inline gate block error (#315): stays on this screen instead of navigating away. */}
          {c.made?.gateBlock && c.made.note ? (
            <View>
              <Text
                accessibilityRole="alert"
                style={[s.muted, { fontSize: 12, color: colors.warn }]}
              >
                {c.made.note}{c.made.supportCode ? `  Code: ${c.made.supportCode}` : ""}
              </Text>
              {c.made.supportCode ? (
                <Button small label={gateCopyLabel} onPress={() => void handleGateCopy(c.made!.supportCode!)} />
              ) : null}
            </View>
          ) : null}
          <View style={s.row} accessibilityLabel="Examples">
            {EXAMPLES.map((e) => (
              <Button key={e} small label={e} onPress={() => edit({ want: e })} />
            ))}
          </View>
          <View style={s.scriptRow}>
            <Text style={s.muted}>Script</Text>
            <Button small label="Enhance with AI" style={{ flex: 1, minWidth: 0 }} active={c.scriptMode === "enhance"} onPress={() => setScriptMode("enhance")} />
            <Button small label="Exactly my words" style={{ flex: 1, minWidth: 0 }} active={c.scriptMode === "exact"} onPress={() => setScriptMode("exact")} />
          </View>
          <VoiceSection
            voiceId={c.voiceId}
            voiceName={c.voiceName}
            speedStep={c.speedStep}
            cadenceStep={c.cadenceStep}
            onPickVoice={(id) => void pickVoice(id)}
            onPickSpeed={(id) => void pickSpeed(id)}
            onPickCadence={(id) => void pickCadence(id)}
          />
          <View style={s.row}>
            {note ? <Text style={s.muted}>{note}</Text> : null}
            {showResetDemo(__DEV__, c.used) ? <Button small label="Reset demo" onPress={reset} /> : null}
          </View>
        </View>
      </Screen>
      {PAYWALL_ENABLED && c.paywallError?.type === "no_credits" && credits !== null && shouldShowPaywall(credits) ? (
        <PaywallSheet
          credits={credits}
          purchaseClient={purchaseClient}
          onClose={clearPaywallError}
          onPurchased={() => { clearPaywallError(); void settleCreditsAfterPurchase(credits?.balance ?? 0); }}
        />
      ) : null}
      {PAYWALL_ENABLED && preflightPaywall && credits !== null ? (
        <PaywallSheet
          credits={credits}
          purchaseClient={purchaseClient}
          onClose={() => setPreflightPaywall(false)}
          onPurchased={() => { setPreflightPaywall(false); void settleCreditsAfterPurchase(credits?.balance ?? 0); }}
        />
      ) : null}
    </>
  );
}
