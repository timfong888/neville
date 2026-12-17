import { useEffect, useRef } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { Observe, ObserveRoot, useObserve } from "expo-observe";
import "../src/player/musicStore"; // The music player follows the stored choice from launch (#184).
import { audio } from "../src/seams/audio";
import { useBrandFonts } from "../src/fonts";
import { useAccountView } from "../src/accountStore";
import { clearCredits, refreshCredits } from "../src/creditsStore";
import { checkFirstOpen, closeOnboarding, openOnboarding, useOnboardingOpen } from "../src/onboardingStore";
import { OnboardingSheet } from "../src/ui/OnboardingSheet";
import { configureRevenueCat, loginRevenueCat, logoutRevenueCat } from "../src/paywall/revenueCatSetup";
import { replayPendingSaves } from "../src/create/saveRecovery";
import { useSettings } from "../src/seams/settings";
import { AppearanceProvider, useTheme } from "../src/appearanceContext";
import { startWatchSync } from "../src/watchSync";

Observe.configure({ integrations: { "expo-router": true } });

SplashScreen.preventAutoHideAsync();

// A screen opened cold (a deep link, a browser refresh) still gets the tabs underneath, so Back works.
export const unstable_settings = { initialRouteName: "(tabs)" };

// The root stack. The four tabs live in (tabs). Create and Library each hold their own stack,
// so their detail screens keep the tab bar.
function ThemedStack() {
  const { colors, scheme } = useTheme();
  const { account, checked } = useAccountView();
  const userId = account?.user?.id ?? null;
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  // RevenueCat's customer id is our account id (#444). Sign-in logs in; sign-out goes back to anonymous, so
  // the next account on this device can never buy as the last one. The purchase client checks the id again
  // before every buy, so a failed call here only delays a purchase, it cannot misdirect one.
  useEffect(() => {
    if (!checked) return;
    if (userId) loginRevenueCat(userId).catch(() => {});
    else logoutRevenueCat().catch(() => {});
  }, [checked, userId]);

  // Clear the credits cache whenever the signed-in user changes (sign-out or account switch).
  // This is a belt-and-suspenders guard: account.tsx already calls clearCredits() on sign-out,
  // but any in-flight refreshCredits() that resolves after the clear would restore a stale
  // balance without this — the generation counter in creditsStore discards those, and this
  // effect ensures the cache is null for any code path that doesn't go through account.tsx.
  useEffect(() => {
    if (!checked) return;
    if (prevUserIdRef.current === undefined) {
      // First time checked becomes true: record the current userId, don't clear.
      prevUserIdRef.current = userId;
      return;
    }
    if (prevUserIdRef.current !== userId) {
      prevUserIdRef.current = userId;
      clearCredits();
      if (userId) refreshCredits().catch(() => {});
    }
  }, [checked, userId]);

  // Show onboarding on the very first app open on this device (#646).
  useEffect(() => {
    void checkFirstOpen().then((first) => { if (first) openOnboarding(); });
  }, []);

  // A paid Deepen result kept on the device but not yet in the library (the app quit or the save
  // failed) is saved now; what still fails is offered again from the Library banner (#672).
  useEffect(() => {
    void replayPendingSaves();
  }, []);

  const onboardingOpen = useOnboardingOpen();

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <StatusBar style={scheme === "light" ? "dark" : "light"} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.night },
          headerTintColor: colors.text,
          headerShadowVisible: false,
          headerBackButtonDisplayMode: "minimal",
          contentStyle: { backgroundColor: colors.night },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="player/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="spike" options={{ title: "Audio spike" }} />
      </Stack>
      <OnboardingSheet visible={onboardingOpen} onClose={closeOnboarding} />
    </GestureHandlerRootView>
  );
}

function Layout() {
  const fontsLoaded = useBrandFonts();
  const { settings, ready: settingsReady } = useSettings();
  const { markInteractive } = useObserve();

  // The background and lock-screen audio mode is set once at launch, before any screen plays (#153).
  // RevenueCat is configured once too; it is a no-op in a build without EXPO_PUBLIC_RC_IOS_KEY and on the web.
  // The newest recording goes to a paired Apple Watch on its own (#664 spike); a no-op off iOS.
  useEffect(() => {
    audio.configure().catch(() => {});
    configureRevenueCat();
    startWatchSync();
  }, []);

  // Hide the splash and record TTI once fonts and settings are both ready.
  useEffect(() => {
    if (fontsLoaded && settingsReady) {
      SplashScreen.hideAsync().catch(() => {});
      markInteractive();
    }
  }, [fontsLoaded, settingsReady, markInteractive]);

  if (!fontsLoaded || !settingsReady) return null;

  return (
    <AppearanceProvider mode={settings.appearance}>
      <ThemedStack />
    </AppearanceProvider>
  );
}

export default ObserveRoot.wrap(Layout);
