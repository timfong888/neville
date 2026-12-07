import { Stack } from "expo-router";
import { useTheme } from "../../../src/appearanceContext";

// A cold open of /library/:id still gets the Library list underneath, so Back works.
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
        headerBackButtonDisplayMode: "minimal",
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="[id]" options={{ title: "Recording" }} />
    </Stack>
  );
}
