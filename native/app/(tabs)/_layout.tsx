import { Tabs } from "expo-router";
import { Platform, Text, View } from "react-native";
import { isActive } from "../../src/player/nowPlaying";
import { useNowPlaying } from "../../src/player/nowPlayingStore";
import { useTheme } from "../../src/appearanceContext";

const TABS = [
  { name: "create", title: "Create", glyph: "＋" },
  { name: "library", title: "Library", glyph: "≡" },
  { name: "settings", title: "Settings", glyph: "◐" },
  { name: "account", title: "Profile", glyph: "○" },
] as const;

const HOME_GLYPH = "⌂";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function LibraryGlyph({ color }: { color: any }) {
  const { colors } = useTheme();
  const c: string | undefined = typeof color === "string" ? color : undefined;
  const np = useNowPlaying();
  return (
    <View>
      <Text style={{ color: c, fontSize: 17, lineHeight: 20 }}>≡</Text>
      {isActive(np) && (
        <View style={{ position: "absolute", top: -2, right: -4, width: 7, height: 7, borderRadius: 4, backgroundColor: colors.violet }} />
      )}
    </View>
  );
}

// Only real tabs are declared here. Detail screens live in a stack inside their tab
// (create/_layout.tsx, library/_layout.tsx). Never add a detail screen as a hidden tab
// (`href: null`): the navigator redirects a focused hidden tab to the first tab (#435, #516).
export default function TabsLayout() {
  const { colors } = useTheme();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.night },
        tabBarStyle: {
          backgroundColor: colors.nightRaised,
          borderTopColor: colors.border,
          borderTopWidth: 1,
          ...(Platform.OS === "web" ? { height: 60, paddingBottom: 6 } : null),
        },
        tabBarActiveTintColor: colors.violet,
        tabBarInactiveTintColor: colors.muted,
        tabBarLabelStyle: { fontSize: 11, lineHeight: 14 },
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
            tabBarIcon: t.name === "library"
              ? ({ color }) => <LibraryGlyph color={color} />
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
            : ({ color }: { color: any }) => <Text style={{ color: typeof color === "string" ? color : undefined, fontSize: 17, lineHeight: 20 }}>{t.glyph}</Text>,
          }}
        />
      ))}
    </Tabs>
  );
}
