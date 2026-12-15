import { Stack } from "expo-router";
import { useTheme } from "../../../src/appearanceContext";

// A cold open of /create/script still gets Create underneath, so Back works.
export const unstable_settings = { initialRouteName: "index" };

// The Create tab is a stack: Create, then Script, Voice and Recording push on top of it.
// They must not be hidden tab screens (`href: null`): the tabs navigator sends a focused
// hidden tab back to the first visible tab, so Create did nothing (#435). A stack inside
// the tab keeps the tab bar on every step (#348).
export default function CreateLayout() {
  const { colors } = useTheme();
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.bg },
        headerTintColor: colors.text,
        headerShadowVisible: false,
        headerBackButtonDisplayMode: "minimal",
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="script" options={{ title: "Review your script" }} />
      <Stack.Screen name="voice" options={{ title: "Voice" }} />
      <Stack.Screen name="recording" options={{ title: "Your recording" }} />
    </Stack>
  );
}
