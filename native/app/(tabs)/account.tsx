import { useCallback, useEffect, useRef, useState } from "react";
import * as AppleAuthentication from "expo-apple-authentication";
import { FlatList, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { ACCOUNT_DELETED, type DeviceData, deleteAccountPrompt } from "@/lib/deviceDataCopy";
import { validateFirstName, MAX_FIRST_NAME } from "@/lib/firstName";
import { FREE_ANON_GENERATIONS } from "@/lib/architecture";
import { CREDITS } from "@/lib/credits";
import { shouldShowPaywall } from "@/lib/paywall";
import type { PurchaseItem } from "@/lib/api/client";
import { api } from "../../src/api";
import { clearUser, refreshAccount, useAccount } from "../../src/accountStore";
import { appleCodeForDeletion, authClient, signInWithApple, signInWithAppleOnWeb } from "../../src/auth";
import { openOnboarding } from "../../src/onboardingStore";
import { deviceData } from "../../src/deviceData";
import { clearCredits, refreshCredits, settleCreditsAfterPurchase, useCredits } from "../../src/creditsStore";
import { purchaseClient } from "../../src/paywall/purchaseClient";
import { PaywallSheet } from "../../src/paywall/PaywallSheet";
import { loadProfileName, saveProfileName, useFirstName } from "../../src/profileNameStore";
import { appVersion, gitSha, nativeBuildVersion, PAYWALL_ENABLED } from "../../src/config";
import { isActive } from "../../src/player/nowPlaying";
import { useNowPlaying } from "../../src/player/nowPlayingStore";
import { radius, space } from "../../src/theme";
import { useTheme, type ThemeColors, type ThemeType } from "../../src/appearanceContext";
import { PlaybackBar } from "../../src/ui/PlaybackBar";
import { Screen } from "../../src/ui/Screen";
import { SettingsFooter } from "../../src/ui/SettingsFooter";

const WEB = Platform.OS === "web";

export default function Profile() {
  const { colors, type } = useTheme();
  const s = makeProfileStyles(colors, type, radius, space);
  const account = useAccount();
  const firstName = useFirstName();
  const credits = useCredits();
  const np = useNowPlaying();

  const [nameInput, setNameInput] = useState(firstName);
  const [nameError, setNameError] = useState("");
  const [nameSaving, setNameSaving] = useState(false);

  // Keep the text input in sync when the store loads after mount.
  const loaded = useRef(false);
  useEffect(() => {
    if (!loaded.current) {
      setNameInput(firstName);
    }
  }, [firstName]);


  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const [sheet, setSheet] = useState(false);
  const [confirming, setConfirming] = useState<{ device?: DeviceData } | null>(null);

  const refresh = useCallback(
    () =>
      refreshAccount().catch((e: Error) => setNote(`Could not reach the server: ${e.message}`)),
    [],
  );

  useFocusEffect(
    useCallback(() => {
      void loadProfileName().then(() => { loaded.current = true; });
      void refresh();
      refreshCredits().catch(() => undefined);
      if (!WEB) AppleAuthentication.isAvailableAsync().then(setSheet).catch(() => setSheet(false));
    }, [refresh]),
  );

  // Keep local input in sync after the store loads.
  useEffect(() => {
    if (loaded.current) return;
  }, [firstName]);

  const saveName = async () => {
    const trimmed = nameInput.trim();
    const err = validateFirstName(trimmed);
    if (err) { setNameError(err); return; }
    setNameError("");
    setNameSaving(true);
    await saveProfileName(trimmed).catch(() => setNameError("Could not save. Try again."));
    setNameSaving(false);
  };

  const signIn = async () => {
    setBusy("Opening Apple…");
    const r = await (WEB ? signInWithAppleOnWeb() : signInWithApple());
    setBusy("");
    setNote(!r.ok && !r.cancelled ? r.message : "");
    await refresh();
    // Bring across the device name on sign-in.
    void loadProfileName();
  };

  const signOut = async () => {
    setBusy("Signing out…");
    const r = await authClient.signOut().catch(() => null);
    setBusy("");
    const out = !!r && !r.error;
    if (out) { clearUser(); clearCredits(); }
    setNote(out ? "" : "Could not sign out just now. Try again.");
    await refresh();
  };

  const askDelete = async () => setConfirming({ device: await deviceData().catch(() => undefined) });

  const deleteAccount = async () => {
    setConfirming(null);
    const apple = await appleCodeForDeletion();
    if (!apple.proceed) return setNote("Nothing was deleted.");
    setBusy("Deleting your account…");
    try {
      await api.deleteAccount(apple.code ? { appleAuthorizationCode: apple.code } : {});
    } catch {
      setBusy("");
      return setNote("Your account could not be deleted just now. Nothing was removed.");
    }
    await authClient.signOut().catch(() => undefined);
    clearUser();
    clearCredits();
    setBusy("");
    setNote(ACCOUNT_DELETED);
    await refresh();
  };

  const user = account?.enabled ? account.user : null;
  const canSignIn = !!account?.enabled && !!account.providers?.includes("apple") && (WEB || sheet);
  const signedIn = !!user;

  return (
    <Screen title="Profile" footer={isActive(np) ? <PlaybackBar np={np} /> : undefined}>

      {/* First name */}
      <View style={s.card}>
        <Text accessibilityRole="header" style={s.h2}>Your name</Text>
        <TextInput
          accessibilityLabel="First name"
          style={s.input}
          value={nameInput}
          maxLength={MAX_FIRST_NAME}
          autoComplete="given-name"
          returnKeyType="done"
          placeholder="Your first name"
          placeholderTextColor={colors.muted}
          onChangeText={(v) => { setNameInput(v); setNameError(""); }}
          onSubmitEditing={saveName}
        />
        {nameError ? <Text style={s.error}>{nameError}</Text> : null}
        <Pressable
          accessibilityRole="button"
          onPress={saveName}
          disabled={nameSaving}
          style={[s.btn, nameSaving && s.btnDisabled]}
        >
          <Text style={s.btnText}>{nameSaving ? "Saving…" : "Save"}</Text>
        </Pressable>
        <Text style={s.hint}>New recordings will use this name.</Text>
      </View>

      {/* Plan and entitlements */}
      <PlanCard signedIn={signedIn} credits={credits} />

      {/* Purchase history */}
      {signedIn ? <PurchasesCard purchases={credits?.purchases ?? null} /> : null}

      {/* Sign-in / sign-out */}
      {!account ? null : user ? (
        <View style={s.card}>
          <Text style={s.p}>Signed in as <Text style={s.b}>{user.email}</Text></Text>
          <Pressable accessibilityRole="button" onPress={signOut} disabled={!!busy} style={s.btn}>
            <Text style={s.btnText}>Sign out</Text>
          </Pressable>
        </View>
      ) : (
        <View style={s.card}>
          <Text style={s.p}>Sign in to keep your name and recordings on every device.</Text>
          {!account.enabled ? (
            <Text style={s.muted}>Sign-in is not switched on here yet.</Text>
          ) : !canSignIn ? (
            <Text style={s.muted}>Sign in with Apple is not available on this device.</Text>
          ) : WEB ? (
            <Pressable accessibilityRole="button" onPress={signIn} disabled={!!busy} style={[s.btn, s.appleWeb]}>
              <Text style={s.appleWebText}>Continue with Apple</Text>
            </Pressable>
          ) : (
            <AppleAuthentication.AppleAuthenticationButton
              buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
              buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
              cornerRadius={8}
              style={s.apple}
              onPress={signIn}
            />
          )}
        </View>
      )}

      {busy ? <Text accessibilityLiveRegion="polite" style={s.muted}>{busy}</Text> : null}
      {note ? <Text accessibilityLiveRegion="polite" style={s.muted}>{note}</Text> : null}

      {/* Onboarding — always visible so users can revisit the walkthrough */}
      <View style={s.card}>
        <Text accessibilityRole="header" style={s.h2}>How Neville works</Text>
        <Pressable accessibilityRole="button" onPress={openOnboarding} style={s.btn}>
          <Text style={s.btnText}>Onboarding</Text>
        </Pressable>
      </View>

      {user ? (
        <View style={s.card}>
          <Text accessibilityRole="header" style={s.h2}>Delete my account</Text>
          {confirming ? (
            <>
              <Text style={s.p}>{deleteAccountPrompt(confirming.device)}</Text>
              <Pressable accessibilityRole="button" onPress={deleteAccount} style={[s.btn, s.danger]}>
                <Text style={s.dangerText}>Delete my account</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => setConfirming(null)} style={s.btn}>
                <Text style={s.btnText}>Keep my account</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={s.muted}>Removes your account and everything saved in it.</Text>
              <Pressable accessibilityRole="button" onPress={askDelete} disabled={!!busy} style={[s.btn, s.dangerOutline]}>
                <Text style={s.dangerOutlineText}>Delete my account…</Text>
              </Pressable>
            </>
          )}
        </View>
      ) : null}

      <SettingsFooter
        version={appVersion}
        buildNumber={nativeBuildVersion}
        sha={gitSha}
        style={s.version}
      />

    </Screen>
  );
}

type PlanCardProps = {
  signedIn: boolean;
  credits: ReturnType<typeof useCredits>;
};

function PlanCard({ signedIn, credits }: PlanCardProps) {
  const { colors, type } = useTheme();
  const s = makeProfileStyles(colors, type, radius, space);
  const freeCreations = FREE_ANON_GENERATIONS;
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  if (!signedIn) {
    return (
      <View style={s.card}>
        <Text accessibilityRole="header" style={s.h2}>Free on this device</Text>
        <EntitlementRow label="Recordings" value={`${freeCreations} to try, then sign in`} />
        <EntitlementRow label="Voices" value="Standard" />
        <EntitlementRow label="Music" value="Included" />
        <EntitlementRow label="Speed and cadence" value="Included" />
        <EntitlementRow label="Library" value="On this device only" />
        <Text style={[s.muted, { marginTop: space.sm }]}>Sign in to keep your work and name across devices.</Text>
      </View>
    );
  }

  const paywallOn = PAYWALL_ENABLED && credits?.paywallEnabled;
  const balance = paywallOn && credits && !credits.unlimited ? credits.balance : null;
  const madeCount = credits?.madeCount ?? 0;
  const planLabel = credits?.unlimited ? "Unlimited" : (balance !== null ? `${balance} recording${balance !== 1 ? "s" : ""} left` : "Free");

  return (
    <>
      <View style={s.card}>
        <Text accessibilityRole="header" style={s.h2}>Plan: {planLabel}</Text>
        {balance !== null ? (
          <EntitlementRow label="Recordings left" value={String(balance)} />
        ) : credits?.unlimited ? (
          <EntitlementRow label="Recordings" value="Unlimited" />
        ) : (
          <EntitlementRow label="Recordings" value={`${CREDITS.freeCredits} included`} />
        )}
        {paywallOn && !credits?.unlimited ? <EntitlementRow label="Recordings made" value={String(madeCount)} /> : null}
        <EntitlementRow label="Voices" value="Standard" />
        <EntitlementRow label="Music" value="Included" />
        <EntitlementRow label="Speed and cadence" value="Included" />
        <EntitlementRow label="Library" value="Saved to your account" />
        {paywallOn && shouldShowPaywall(credits) ? (
          <Pressable
            accessibilityRole="button"
            style={[s.btn, { marginTop: space.sm }]}
            onPress={() => setUpgradeOpen(true)}
          >
            <Text style={s.btnText}>Get recordings</Text>
          </Pressable>
        ) : null}
      </View>
      {upgradeOpen && credits !== null ? (
        <PaywallSheet
          credits={credits}
          purchaseClient={purchaseClient}
          onClose={() => setUpgradeOpen(false)}
          onPurchased={() => { setUpgradeOpen(false); void settleCreditsAfterPurchase(credits.balance); }}
        />
      ) : null}
    </>
  );
}

function formatPurchaseDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  } catch {
    return iso;
  }
}

function productLabel(product: string): string {
  if (product === "first_recording") return "First Recording";
  if (product === "pack5") return "Pack of 5";
  return product;
}

type PurchasesCardProps = { purchases: PurchaseItem[] | null };

function PurchasesCard({ purchases }: PurchasesCardProps) {
  const { colors, type } = useTheme();
  const s = makeProfileStyles(colors, type, radius, space);

  return (
    <View style={s.card}>
      <Text accessibilityRole="header" style={s.h2}>Purchases</Text>
      {purchases === null ? (
        <Text style={s.muted}>Loading…</Text>
      ) : purchases.length === 0 ? (
        <Text style={s.muted}>No purchases yet. Recordings you buy will appear here.</Text>
      ) : (
        <FlatList
          data={purchases}
          keyExtractor={(item) => item.id}
          scrollEnabled={false}
          renderItem={({ item }) => (
            <View style={s.row}>
              <View style={{ flex: 2 }}>
                <Text style={s.entLabel}>{productLabel(item.product)}</Text>
                <Text style={[s.entLabel, { fontSize: 12 }]}>{formatPurchaseDate(item.date)}</Text>
              </View>
              <Text style={s.entValue}>{item.price}</Text>
            </View>
          )}
        />
      )}
    </View>
  );
}

function EntitlementRow({ label, value }: { label: string; value: string }) {
  const { colors, type } = useTheme();
  const s = makeProfileStyles(colors, type, radius, space);
  return (
    <View style={s.row}>
      <Text style={s.entLabel}>{label}</Text>
      <Text style={s.entValue}>{value}</Text>
    </View>
  );
}

function makeProfileStyles(colors: ThemeColors, type: ThemeType, radius: { sm: number; md: number; lg: number; pill: number }, space: { xs: number; sm: number; md: number; lg: number; xl: number }) {
  return StyleSheet.create({
    card: { gap: space.md, padding: space.lg, borderRadius: radius.md, backgroundColor: colors.card, borderColor: colors.line, borderWidth: 1 },
    h2: type.h2,
    p: type.body,
    b: { fontWeight: "600" as const },
    muted: type.muted,
    version: { ...type.muted, textAlign: "center" as const, marginTop: space.sm },
    hint: { ...type.muted, fontSize: 12 },
    error: { color: colors.warn, fontSize: 14 },
    apple: { height: 48, width: "100%" as const },
    appleWeb: { backgroundColor: colors.appleBg, borderColor: colors.appleBg },
    appleWebText: { color: colors.appleInk, fontSize: 17, fontWeight: "600" as const },
    input: { borderColor: colors.line, borderWidth: 1, borderRadius: radius.sm, padding: space.md, color: colors.text, fontSize: 16, minHeight: 48 },
    btn: { minHeight: 48, borderColor: colors.line, borderWidth: 1, borderRadius: radius.sm, padding: space.md, alignItems: "center" as const, justifyContent: "center" as const },
    btnDisabled: { opacity: 0.5 },
    btnText: { color: colors.text, fontSize: 16 },
    danger: { backgroundColor: colors.warn, borderColor: colors.warn },
    dangerText: { color: colors.text, fontSize: 16, fontWeight: "600" as const },
    dangerOutline: { borderColor: colors.warn },
    dangerOutlineText: { color: colors.warn, fontSize: 16 },
    row: { flexDirection: "row" as const, justifyContent: "space-between" as const, alignItems: "center" as const, gap: space.sm },
    entLabel: { ...type.muted, flex: 1 },
    entValue: { ...type.body, flex: 1, textAlign: "right" as const },
  });
}
