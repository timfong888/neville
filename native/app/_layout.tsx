import { useEffect } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import "../src/player/musicStore"; // The music player follows the stored choice from launch (#184).
import { audio } from "../src/seams/audio";
import { useBrandFonts } from "../src/fonts";
import { useSettings } from "../src/seams/settings";
import { AppearanceProvider, useTheme } from "../src/appearanceContext";

SplashScreen.preventAutoHideAsync();

// A screen opened cold (a deep link, a browser refresh) still gets the tabs underneath, so Back works.
export const unstable_settings = { initialRouteName: "(tabs)" };

function ThemedStack() {
  const { colors, scheme } = useTheme();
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
    </GestureHandlerRootView>
  );
}

export default function Layout() {
  const fontsLoaded = useBrandFonts();
  const { settings, ready: settingsReady } = useSettings();

  // The background and lock-screen audio mode is set once at launch, before any screen plays (#153).
  useEffect(() => {
    audio.configure().catch(() => {});
  }, []);

  useEffect(() => {
    if (fontsLoaded && settingsReady) SplashScreen.hideAsync().catch(() => {});
  }, [fontsLoaded, settingsReady]);

  if (!fontsLoaded || !settingsReady) return null;

  return (
    <AppearanceProvider mode={settings.appearance}>
      <ThemedStack />
    </AppearanceProvider>
  );
}
