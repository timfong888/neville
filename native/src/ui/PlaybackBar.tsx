import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { nowPlaying } from "../player/nowPlayingStore";
import { MUSIC_ENABLED, useMusicView } from "../player/musicStore";
import { musicTrack } from "@/lib/music";
import type { NowPlayingState } from "../player/nowPlaying";
import { radius, space } from "../theme";
import { useTheme } from "../appearanceContext";

/** Compact bar for screens that don't have the large playback card.
 *  Pass `np` only when `isActive(np)` is true; the parent decides when to render this. */
export function PlaybackBar({ np }: { np: NowPlayingState }) {
  const router = useRouter();
  const music = useMusicView();
  const { colors, type } = useTheme();
  const isPlaying = np.status === "playing";
  const label = isPlaying ? "Stop" : "Resume";
  const onPress = isPlaying ? () => nowPlaying.pause() : () => nowPlaying.resume();
  const title = np.title + (np.total > 0 ? ` · ${np.position} of ${np.total}` : "");
  const track = MUSIC_ENABLED && music.active && music.choice !== "none" ? musicTrack(music.choice)?.title : null;
  return (
    <View style={s.bar}>
      <Pressable
        style={s.name}
        onPress={() => router.navigate(np.route as never, { withAnchor: true })}
        accessibilityRole="link"
        accessibilityLabel={`Now playing: ${np.title}`}
      >
        <Text style={type.muted} numberOfLines={1}>{title}</Text>
        {track ? <Text style={{ color: colors.muted, fontSize: 11 }}>♪ {track}</Text> : null}
      </Pressable>
      <Pressable
        style={[s.btn, { borderColor: colors.line }]}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={label}
      >
        <Text style={{ color: colors.text, fontSize: 14, fontWeight: "600" }}>{label}</Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", gap: space.sm },
  name: { flex: 1, gap: 2 },
  btn: { paddingHorizontal: space.md, paddingVertical: space.xs, borderWidth: 1, borderRadius: radius.sm, minHeight: 36, alignItems: "center", justifyContent: "center" },
});
