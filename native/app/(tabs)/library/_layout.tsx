import { Stack } from "expo-router";
import { useTheme } from "../../../src/appearanceContext";

// Keep the Library index underneath a cold-opened recording for system Back.
export const unstable_settings = { initialRouteName: "index" };

// The Library tab is a stack: the list, then one recording pushes on top of it.
// The recording must not be a hidden tab screen (`href: null`): the tabs navigator sends a
// focused hidden tab back to the first visible tab, so a row tap opened Create (#516).
// A stack inside the tab keeps the tab bar on the Recording screen (#341).
export default function LibraryLayout() {
  const { colors } = useTheme();
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.bg },
        headerTintColor: colors.text,
        headerShadowVisible: false,
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen
        name="[id]"
        options={{
          title: "Edit Recording",
          headerBackVisible: false,
          // The web stack ignores headerBackVisible and falls back to its own back link.
          headerLeft: () => null,
        }}
      />
    </Stack>
  );
}
