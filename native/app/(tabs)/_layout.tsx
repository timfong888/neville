import { Tabs } from "expo-router";
import { Platform, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../../src/appearanceContext";

const TABS = [
  { name: "create", title: "Create", glyph: "＋" },
  { name: "settings", title: "Settings", glyph: "◐" },
  { name: "account", title: "Profile", glyph: "○" },
] as const;

const HOME_GLYPH = "⌂";

// Only real tabs are declared here. Detail screens live in a stack inside their tab
// (create/_layout.tsx, library/_layout.tsx). Never add a detail screen as a hidden tab
// (`href: null`): the navigator redirects a focused hidden tab to the first tab (#435, #516).
export default function TabsLayout() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.night },
        tabBarStyle: {
          backgroundColor: colors.nightRaised,
          borderTopColor: colors.border,
          borderTopWidth: 1,
          ...(Platform.OS === "web"
            ? { height: 60, paddingBottom: 6 }
            : { height: 60 + insets.bottom }),
        },
        tabBarActiveTintColor: colors.violet,
        tabBarInactiveTintColor: colors.muted,
        tabBarLabelStyle: {
          fontSize: 11,
          lineHeight: 14,
          ...(Platform.OS === "web" ? null : { position: "absolute", bottom: 0 }),
        },
        ...(Platform.OS === "web" ? null : {
          tabBarIconStyle: { position: "absolute", top: 0, height: "100%" },
        }),
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Home",
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          tabBarIcon: ({ color }: { color: any }) => <Text style={{ color: typeof color === "string" ? color : undefined, fontSize: 17, lineHeight: 20 }}>{HOME_GLYPH}</Text>,
        }}
      />
      {TABS.map((t) => (
        <Tabs.Screen
          key={t.name}
          name={t.name}
          options={{
            title: t.title,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            tabBarIcon: ({ color }: { color: any }) => <Text style={{ color: typeof color === "string" ? color : undefined, fontSize: 17, lineHeight: 20 }}>{t.glyph}</Text>,
          }}
        />
      ))}
      {/* Library tab hidden — its index is merged into Home. The stack and
          /library/[id] detail screen remain so row taps open recordings. */}
      <Tabs.Screen
        name="library"
        options={{
          tabBarButton: () => null,
          ...(Platform.OS === "web" ? null : { tabBarItemStyle: { display: "none" } }),
        }}
      />
    </Tabs>
  );
}
