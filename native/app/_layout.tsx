import { useEffect } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import "../src/player/musicStore"; // The music player follows the stored choice from launch (#184).
import { audio } from "../src/seams/audio";
import { colors } from "../src/theme";
import { configureRevenueCat, loginRevenueCat } from "../src/paywall/revenueCatSetup";
import { useAccountView } from "../src/accountStore";

// A screen opened cold (a deep link, a browser refresh) still gets the tabs underneath, so Back works.
export const unstable_settings = { initialRouteName: "(tabs)" };

// The root stack. The four tabs live in (tabs); Player and Library detail push on top of them.
export default function Layout() {
  const { account } = useAccountView();

  useEffect(() => {
    audio.configure().catch(() => {});
    configureRevenueCat();
  }, []);

  useEffect(() => {
    if (account?.user?.id) {
      loginRevenueCat(account.user.id).catch(() => {});
    }
  }, [account?.user?.id]);
  return (
    <>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.text,
          headerShadowVisible: false,
          headerBackButtonDisplayMode: "minimal",
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="spike" options={{ title: "Audio spike" }} />
      </Stack>
    </>
  );
}
