import { useEffect } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import "../src/player/musicStore"; // The music player follows the stored choice from launch (#184).
import { audio } from "../src/seams/audio";
import { colors } from "../src/theme";
import { useBrandFonts } from "../src/fonts";
import { useAccountView } from "../src/accountStore";
import { configureRevenueCat, loginRevenueCat, logoutRevenueCat } from "../src/paywall/revenueCatSetup";

SplashScreen.preventAutoHideAsync();

// A screen opened cold (a deep link, a browser refresh) still gets the tabs underneath, so Back works.
export const unstable_settings = { initialRouteName: "(tabs)" };

// The root stack. The four tabs live in (tabs). Create and Library each hold their own stack,
// so their detail screens keep the tab bar.
export default function Layout() {
  const fontsLoaded = useBrandFonts();
  const { account, checked } = useAccountView();
  const userId = account?.user?.id ?? null;

  // The background and lock-screen audio mode is set once at launch, before any screen plays (#153).
  // RevenueCat is configured once too; it is a no-op in a build without EXPO_PUBLIC_RC_IOS_KEY and on the web.
  useEffect(() => {
    audio.configure().catch(() => {});
    configureRevenueCat();
  }, []);

  // RevenueCat's customer id is our account id (#444). Sign-in logs in; sign-out goes back to anonymous, so
  // the next account on this device can never buy as the last one. The purchase client checks the id again
  // before every buy, so a failed call here only delays a purchase, it cannot misdirect one.
  useEffect(() => {
    if (!checked) return;
    if (userId) loginRevenueCat(userId).catch(() => {});
    else logoutRevenueCat().catch(() => {});
  }, [checked, userId]);

  useEffect(() => {
    if (fontsLoaded) SplashScreen.hideAsync().catch(() => {});
  }, [fontsLoaded]);

  if (!fontsLoaded) return null;

  return (
    <>
      <StatusBar style="light" />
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
    </>
  );
}
