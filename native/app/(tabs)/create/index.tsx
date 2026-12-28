import { useCallback, useEffect, useState } from "react";
import { Pressable, Share, Text, View } from "react-native";
import { Link, useFocusEffect, useRouter } from "expo-router";
import { EXAMPLES, MAX_WANT } from "@/lib/create";
import { createAccess, createButtonProps, createDisabledWhileCreditsLoading, freeNoteFor, isSignedIn, nameHintInfo, showResetDemo } from "@/lib/createGate";
import { refreshAccount, useAccountView } from "../../../src/accountStore";
import { create, edit, load, pickCadence, pickSpeed, pickTone, pickVoice, reset, setScriptMode, useCreate } from "../../../src/create/session";
import { loadProfileName, useFirstName } from "../../../src/profileNameStore";
import { DeliverySection } from "../../../src/ui/DeliverySection";
import { PAYWALL_ENABLED } from "../../../src/config";
import { needsRecordingFirst } from "@/lib/paywall";
import { fetchCredits, settleCreditsAfterPurchase, useCredits } from "../../../src/creditsStore";
import { purchaseClient } from "../../../src/paywall/purchaseClient";
import { PaywallSheet } from "../../../src/paywall/PaywallSheet";
import { isActive } from "../../../src/player/nowPlaying";
import { useNowPlaying } from "../../../src/player/nowPlayingStore";
import { useTheme } from "../../../src/appearanceContext";
import { Button, Gate, useCreateStyles } from "../../../src/create/ui";
import { PlaybackBar } from "../../../src/ui/PlaybackBar";
import { Screen } from "../../../src/ui/Screen";
import { ScriptBox } from "../../../src/ui/ScriptBox";
import { api } from "../../../src/api";
import { adultVoiceOff, setAdultVoiceOff } from "../../../src/adultVoice";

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

  const accountId = account?.user?.id ?? null;
  const [voiceRefresh, setVoiceRefresh] = useState(0);
  const [accountVoice, setAccountVoice] = useState<{
    accountId: string | null; status: "loading" | "ready" | "error";
    fixedVoice?: { id: string; name: string };
    adultOff?: boolean;
  }>({ accountId, status: "loading" });
  const voiceReady = accountVoice.accountId === accountId && accountVoice.status === "ready";
  // The account's fixed voice applies until Adult voice is turned off here.
  const lockedVoice = accountVoice.adultOff ? undefined : accountVoice.fixedVoice;
  const toggleAdultVoice = async () => {
    const adultOff = !accountVoice.adultOff;
    await setAdultVoiceOff(adultOff);
    setAccountVoice((v) => ({ ...v, adultOff }));
  };
  const retryVoice = () => {
    setAccountVoice({ accountId, status: "loading" });
    setVoiceRefresh((v) => v + 1);
  };
  useEffect(() => {
    let live = true;
    setAccountVoice({ accountId, status: "loading" });
    void Promise.all([api.voices(), adultVoiceOff()]).then(([d, adultOff]) => {
      if (!Array.isArray(d.voices) || (d.voiceRoute === "adult" && !d.fixedVoice?.name)) throw new Error("Missing voice metadata");
      if (live) setAccountVoice({ accountId, status: "ready", fixedVoice: d.voiceRoute === "adult" ? d.fixedVoice : undefined, adultOff });
    }).catch(() => { if (live) setAccountVoice({ accountId, status: "error" }); });
    return () => { live = false; };
  }, [accountId, voiceRefresh]);

  // Each visit: reload the draft, count, voice, and account state.
  useFocusEffect(
    useCallback(() => {
      setAccountVoice((v) => ({ ...v, status: "loading" }));
      setVoiceRefresh((v) => v + 1);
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
    if (!voiceReady) return;
    // Never proceed while credits are still loading for a signed-in user.
    if (createDisabledWhileCreditsLoading(credits, signedIn, PAYWALL_ENABLED, creditsError)) return;
    // Pre-flight: open the upgrade sheet before any API call when the user has no recordings left.
    if (PAYWALL_ENABLED && signedIn && needsRecordingFirst(credits)) {
      setPreflightPaywall(true);
      return;
    }
    // Start the progress screen as soon as generation is accepted.
    if (create(lockedVoice?.id ?? "standard")) {
      router.push("/create/script");
    }
  };

  return (
    <>
      {/* The Create button is the footer: it stays in sight and sits just above the keyboard (#149). */}
      <Screen
        title="Write Your I AM"
        footer={
          <>
            {c.gate ? <Gate signedIn={signedIn} /> : null}
            {checking ? <Text accessibilityLiveRegion="polite" style={s.muted}>Checking your account…</Text> : null}
            <Button {...createButtonProps(c.want, !voiceReady || checking || createDisabledWhileCreditsLoading(credits, signedIn, PAYWALL_ENABLED, creditsError), c.making, PAYWALL_ENABLED && signedIn && needsRecordingFirst(credits))} onPress={go} />
            {isActive(np) ? <PlaybackBar np={np} /> : null}
          </>
        }
      >
        <View style={s.card}>
          {PAYWALL_ENABLED && credits?.paywallEnabled ? (
            <View style={s.row}>
              <Text style={s.muted} accessibilityLabel="recordings balance">
                {credits.unlimited ? "Unlimited" : `${credits.balance} recording${credits.balance !== 1 ? "s" : ""} left`}
              </Text>
            </View>
          ) : null}
          <Text style={[s.muted, { fontStyle: "italic", fontSize: 12 }]}>
            {"To feel I will be is to confess I am not. — Neville Goddard, Feeling Is the Secret."}
          </Text>
          <ScriptBox
            accessibilityLabel="Write Your I AM"
            style={[s.input, s.area]}
            multiline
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
          {!voiceReady ? (
            <View>
              <Text style={s.muted}>{accountVoice.status === "error" ? "Could not check your recording voice." : "Checking your recording voice…"}</Text>
              {accountVoice.status === "error" ? <Button small label="Retry voice lookup" onPress={retryVoice} /> : null}
            </View>
          ) : <>
          {accountVoice.fixedVoice ? (
            <View>
              <Text style={s.muted}>
                {lockedVoice
                  ? `Adult voice is on for your account, so new recordings use ${lockedVoice.name} and can include adult content.`
                  : "Adult voice is off, so new recordings use the voice you choose."}
              </Text>
              <Button small label={lockedVoice ? "Turn off Adult voice" : "Turn on Adult voice"} onPress={() => void toggleAdultVoice()} />
            </View>
          ) : null}
          <DeliverySection
            chips
            voiceId={lockedVoice?.id ?? c.voiceId}
            voiceName={c.voiceName}
            fixedVoiceName={lockedVoice?.name}
            toneId={c.tone}
            speedStep={c.speedStep}
            cadenceStep={c.cadenceStep}
            onPickVoice={(id) => void pickVoice(id)}
            onPickTone={(id) => void pickTone(id)}
            onPickSpeed={(id) => void pickSpeed(id)}
            onPickCadence={(id) => void pickCadence(id)}
          />
          </>}
          <View style={s.row}>
            {note ? <Text style={s.muted}>{note}</Text> : null}
            {showResetDemo(__DEV__, c.used) ? <Button small label="Reset demo" onPress={reset} /> : null}
          </View>
        </View>
      </Screen>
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
