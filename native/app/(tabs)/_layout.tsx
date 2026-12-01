import { Tabs } from "expo-router";
import { Platform, Text, View } from "react-native";
import { colors } from "../../src/theme";
import { isActive } from "../../src/player/nowPlaying";
import { useNowPlaying } from "../../src/player/nowPlayingStore";

const TABS = [
  { name: "create", title: "Create", glyph: "＋" },
  { name: "library", title: "Library", glyph: "≡" },
  { name: "settings", title: "Settings", glyph: "◐" },
  { name: "account", title: "Profile", glyph: "○" },
] as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function LibraryGlyph({ color }: { color: any }) {
  const c: string | undefined = typeof color === "string" ? color : undefined;
  const np = useNowPlaying();
  return (
    <View>
      <Text style={{ color: c, fontSize: 17, lineHeight: 20 }}>≡</Text>
      {isActive(np) && (
        <View style={{ position: "absolute", top: -2, right: -4, width: 7, height: 7, borderRadius: 4, backgroundColor: colors.accent }} />
      )}
    </View>
  );
}

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.bg },
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.line, ...(Platform.OS === "web" ? { height: 60, paddingBottom: 6 } : null) },
        tabBarActiveTintColor: colors.accentText,
        tabBarInactiveTintColor: colors.muted,
        tabBarLabelStyle: { fontSize: 11, lineHeight: 14 },
      }}
    >
      <Tabs.Screen name="index" options={{ href: null }} />
      <Tabs.Screen
        name="player/[id]"
        options={{
          href: null,
          headerShown: true,
          title: "Player",
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.text,
          headerShadowVisible: false,
          headerBackButtonDisplayMode: "minimal",
        }}
      />
      <Tabs.Screen
        name="library/[id]"
        options={{
          href: null,
          headerShown: true,
          title: "Library",
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.text,
          headerShadowVisible: false,
          headerBackButtonDisplayMode: "minimal",
        }}
      />
      <Tabs.Screen
        name="create/script"
        options={{
          href: null,
          headerShown: true,
          title: "Review your script",
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.text,
          headerShadowVisible: false,
          headerBackButtonDisplayMode: "minimal",
        }}
      />
      <Tabs.Screen
        name="create/voice"
        options={{
          href: null,
          headerShown: true,
          title: "Voice",
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.text,
          headerShadowVisible: false,
          headerBackButtonDisplayMode: "minimal",
        }}
      />
      <Tabs.Screen
        name="create/recording"
        options={{
          href: null,
          headerShown: true,
          title: "Your recording",
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.text,
          headerShadowVisible: false,
          headerBackButtonDisplayMode: "minimal",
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
