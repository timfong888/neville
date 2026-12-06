import { useEffect, useRef, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { audio } from "../../src/seams/audio";
import { library } from "../../src/seams/library";
import { nowPlaying, useNowPlaying } from "../../src/player/nowPlayingStore";
import { useLibrary } from "../../src/seams/useLibrary";
import { space } from "../../src/theme";
import { hc, hg } from "../../src/homeTokens";
import { selectHeroItem } from "../../src/homeHero";

export { selectHeroItem };

export default function HomeScreen() {
  const router = useRouter();
  const { lib, ready } = useLibrary();
  const np = useNowPlaying();
  const hero = selectHeroItem(lib.manifestations);
  const recent = lib.manifestations
    .filter((m) => m.hasAudio && m.id !== hero?.id)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 4);

  const isHeroPlaying = hero && (np.id === hero.id) && (np.status === "playing" || np.status === "stopped-mid");
  const progress = isHeroPlaying ? np.progress : 0;

  // Load audio URI for hero so Play is instant on tap.
  const heroAudioRef = useRef<string | null>(null);
  const [heroReady, setHeroReady] = useState(false);
  useEffect(() => {
    if (!hero?.id) { heroAudioRef.current = null; setHeroReady(false); return; }
    let live = true;
    setHeroReady(false);
    void audio.configure().catch(() => {});
    void library.audioUri(hero.id).then((uri) => {
      if (!live) return;
      heroAudioRef.current = uri;
      setHeroReady(!!uri);
    });
    return () => { live = false; };
  }, [hero?.id]);

  const handlePlay = () => {
    if (!hero) return;
    if (isHeroPlaying) { nowPlaying.pause(); return; }
    if (np.id === hero.id && np.status === "stopped-mid") { nowPlaying.resume(); return; }
    const src = heroAudioRef.current;
    if (!src) return;
    const item = hero;
    void nowPlaying.play({
      id: item.id,
      title: item.title || "Neville",
      route: `/library/${item.id}`,
      empty: "No audio for this recording.",
      prepare: async () => ({ clips: [src], loop: true, at: () => ({ title: item.title, position: 1, total: 1 }) }),
    });
  };

  return (
    <View style={s.root}>
      {/* gradient layers: deep indigo → night */}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: hg.bg0 }]} />
      <View style={s.indigoLayer} />

      <SafeAreaView style={s.safe} edges={["top", "left", "right"]}>
        <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
          <Text style={s.heading}>Neville</Text>

          {/* Hero card */}
          <View style={s.heroWrap}>
            {/* moustache watermark */}
            <Image
              source={require("../../assets/icon.png")}
              style={s.watermark}
              resizeMode="contain"
              accessibilityElementsHidden
              importantForAccessibility="no"
            />
            {!ready ? (
              <View style={s.heroCard} accessibilityLabel="Loading…">
                <Text style={s.heroEmpty}>Loading…</Text>
              </View>
            ) : hero ? (
              <View style={s.heroCard} accessibilityLabel={`Hero: ${hero.title}`}>
                <Text style={s.heroTitle} numberOfLines={2}>{hero.title}</Text>
                {/* progress bar */}
                <View style={s.progressTrack} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 1, now: progress }}>
                  <View style={[s.progressFill, { width: `${Math.round(progress * 100)}%` }]} />
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={isHeroPlaying ? "Pause" : "Play"}
                  style={[s.playBtn, !heroReady && s.playBtnDisabled]}
                  onPress={handlePlay}
                  disabled={!heroReady && !isHeroPlaying}
                >
                  <Text style={s.playGlyph}>{isHeroPlaying ? "⏸" : "▶"}</Text>
                </Pressable>
              </View>
            ) : (
              <View style={s.heroCard} accessibilityLabel="No recordings yet">
                <Text style={s.heroEmpty}>No recordings yet.</Text>
                <Text style={s.heroSub}>Create your first manifestation below.</Text>
              </View>
            )}
          </View>

          {/* Recent list */}
          {recent.length > 0 && (
            <View style={s.section}>
              <Text style={s.sectionLabel}>Recent</Text>
              {recent.map((m) => (
                <Pressable
                  key={m.id}
                  style={s.recentRow}
                  accessibilityRole="button"
                  accessibilityLabel={m.title}
                  onPress={() => router.push(`/library/${m.id}`)}
                >
                  <View style={s.recentDot} />
                  <Text style={s.recentTitle} numberOfLines={1}>{m.title}</Text>
                </Pressable>
              ))}
            </View>
          )}

          {/* CTA */}
          <Pressable
            style={s.cta}
            accessibilityRole="button"
            accessibilityLabel="Create a new manifestation"
            onPress={() => router.push("/create")}
          >
            <Text style={s.ctaText}>＋ Create a new manifestation</Text>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  indigoLayer: { ...StyleSheet.absoluteFillObject, backgroundColor: hg.bg1, opacity: 0.55, height: "55%" },
  safe: { flex: 1 },
  scroll: { padding: space.xl, paddingBottom: 40, gap: space.lg },
  heading: { color: hc.text, fontSize: 26, fontWeight: "700", letterSpacing: 0.5 },
  heroWrap: { position: "relative", minHeight: 200 },
  watermark: { position: "absolute", width: 220, height: 220, alignSelf: "center", top: -10, opacity: 0.07, zIndex: 0 },
  heroCard: { borderRadius: 16, borderWidth: 1, borderColor: hc.border, backgroundColor: hg.hero0, padding: space.xl, gap: space.md, zIndex: 1 },
  heroTitle: { color: hc.text, fontSize: 20, fontWeight: "700", lineHeight: 26 },
  heroEmpty: { color: hc.text, fontSize: 18, fontWeight: "600", textAlign: "center", marginTop: space.lg },
  heroSub: { color: hc.muted, fontSize: 14, textAlign: "center" },
  progressTrack: { height: 3, borderRadius: 2, backgroundColor: hc.border, overflow: "hidden" },
  progressFill: { height: 3, borderRadius: 2, backgroundColor: hc.violet },
  playBtn: { width: 64, height: 64, borderRadius: 32, backgroundColor: hc.violet, alignItems: "center", justifyContent: "center", alignSelf: "center", marginTop: space.sm },
  playBtnDisabled: { opacity: 0.4 },
  playGlyph: { color: hc.text, fontSize: 22 },
  section: { gap: space.sm },
  sectionLabel: { color: hc.muted, fontSize: 12, fontWeight: "600", letterSpacing: 1, textTransform: "uppercase" },
  recentRow: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.sm, borderBottomWidth: 1, borderBottomColor: hc.border },
  recentDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: hc.violet },
  recentTitle: { color: hc.text, fontSize: 15, flex: 1 },
  cta: { borderRadius: 12, borderWidth: 1, borderColor: hc.border, paddingVertical: space.lg, alignItems: "center", backgroundColor: hc.nightRaised },
  ctaText: { color: hc.muted, fontSize: 15, fontWeight: "600" },
});
