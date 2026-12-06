import { useEffect, useMemo, useRef, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { buildQueue, gapClip, roundAt } from "@/lib/playerQueue";
import { planSession } from "@/lib/session/planSession";
import { audio } from "../../src/seams/audio";
import { library } from "../../src/seams/library";
import { kv } from "../../src/seams/kv";
import { nowPlaying, useNowPlaying } from "../../src/player/nowPlayingStore";
import { useLibrary } from "../../src/seams/useLibrary";
import { MUSIC_ENABLED } from "../../src/player/musicStore";
import { DEFAULT_SESSION_MODE, DEFAULT_TIME, makeSessionStore, type SessionMode } from "../../src/player/sessionStore";
import { LOOP_GAP_MS, loopQueue, playerGapName } from "../../src/player/loop";
import { space } from "../../src/theme";
import { useTheme, type ThemeColors } from "../../src/appearanceContext";
import { selectHeroItem } from "../../src/homeHero";

const sessionStore = makeSessionStore(kv);

export { selectHeroItem };

export default function HomeScreen() {
  const { colors } = useTheme();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const router = useRouter();
  const { lib, ready } = useLibrary();
  const np = useNowPlaying();
  const hero = selectHeroItem(lib.manifestations);
  const recent = lib.manifestations
    .filter((m) => m.hasAudio && m.id !== hero?.id)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 4);

  const isHeroPlaying = hero && (np.id === hero.id) && np.status === "playing";
  const progress = isHeroPlaying ? np.progress : 0;

  const heroRef = useRef<{ src: string; seconds: number } | null>(null);
  const [heroReady, setHeroReady] = useState(false);
  const [sessionMode, setSessionMode] = useState<SessionMode>(DEFAULT_SESSION_MODE);
  const [sessionTarget, setSessionTarget] = useState<number>(DEFAULT_TIME);

  // Load audio URI + duration for hero so Play is instant on tap.
  // Also depends on `lib` so web re-fetches after library.web.ts revokes object URLs on CHANGED events.
  useEffect(() => {
    if (!hero?.id) { heroRef.current = null; setHeroReady(false); return; }
    let live = true;
    setHeroReady(false);
    void audio.configure().catch(() => {});
    void library.audioUri(hero.id).then(async (uri) => {
      if (!live || !uri) return;
      const seconds = await audio.duration(uri).catch(() => 0);
      if (!live) return;
      heroRef.current = { src: uri, seconds };
      setHeroReady(true);
    });
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hero?.id, lib]);

  // Read saved session preferences so playback matches the recording screen's settings.
  useEffect(() => {
    let live = true;
    void sessionStore.readMode().then((mode) => {
      if (!live) return;
      setSessionMode(mode);
      void sessionStore.readTarget(mode).then((t) => live && setSessionTarget(t));
    });
    return () => { live = false; };
  }, []);

  const plan = (() => {
    const v = heroRef.current;
    if (!v || sessionMode === "until-stopped") return null;
    const gapSec = LOOP_GAP_MS / 1000;
    return planSession([v.seconds + gapSec], sessionMode, sessionTarget, undefined, gapSec);
  })();

  const handlePlay = () => {
    if (!hero) return;
    if (isHeroPlaying) { nowPlaying.pause(); return; }
    if (np.id === hero.id && np.status === "stopped-mid") { nowPlaying.resume(); return; }
    const v = heroRef.current;
    if (!v) return;
    const item = hero;
    const looping = sessionMode === "until-stopped";
    const repeats = plan?.loops != null ? plan.loops - 1 : 0;
    void nowPlaying.play({
      id: item.id,
      title: item.title || "Neville",
      route: `/library/${item.id}`,
      empty: "No audio for this recording.",
      prepare: async () => {
        const hasGap = looping || repeats > 0;
        const gap = hasGap ? await audio.save(playerGapName(looping, true), gapClip(true, LOOP_GAP_MS), "audio/wav") : "";
        const clips = looping
          ? loopQueue("one", [], item.id, gap, { id: item.id, src: v.src, title: item.title }).clips
          : buildQueue(v.src, gap, repeats);
        const total = plan?.loops ?? 1;
        return { clips, loop: looping, music: MUSIC_ENABLED, at: (i) => ({ title: item.title, position: roundAt(i).round, total }) };
      },
    });
  };

  return (
    <View style={s.root}>
      {/* gradient layers: deep indigo → night */}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.night }]} />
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

function makeStyles(c: ThemeColors) {
  return StyleSheet.create({
    root: { flex: 1 },
    indigoLayer: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: c.nightRaised, opacity: 0.55, height: "55%" },
    safe: { flex: 1 },
    scroll: { padding: space.xl, paddingBottom: 40, gap: space.lg },
    heading: { color: c.text, fontSize: 26, fontWeight: "700", letterSpacing: 0.5 },
    heroWrap: { position: "relative", minHeight: 200 },
    watermark: { position: "absolute", width: 220, height: 220, alignSelf: "center", top: -10, opacity: 0.07, zIndex: 0 },
    heroCard: { borderRadius: 16, borderWidth: 1, borderColor: c.border, backgroundColor: c.card, padding: space.xl, gap: space.md, zIndex: 1 },
    heroTitle: { color: c.text, fontSize: 20, fontWeight: "700", lineHeight: 26 },
    heroEmpty: { color: c.text, fontSize: 18, fontWeight: "600", textAlign: "center", marginTop: space.lg },
    heroSub: { color: c.muted, fontSize: 14, textAlign: "center" },
    progressTrack: { height: 3, borderRadius: 2, backgroundColor: c.border, overflow: "hidden" },
    progressFill: { height: 3, borderRadius: 2, backgroundColor: c.accent },
    playBtn: { width: 64, height: 64, borderRadius: 32, backgroundColor: c.accent, alignItems: "center", justifyContent: "center", alignSelf: "center", marginTop: space.sm },
    playBtnDisabled: { opacity: 0.4 },
    playGlyph: { color: c.accentInk, fontSize: 22 },
    section: { gap: space.sm },
    sectionLabel: { color: c.muted, fontSize: 12, fontWeight: "600", letterSpacing: 1, textTransform: "uppercase" },
    recentRow: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.sm, borderBottomWidth: 1, borderBottomColor: c.border },
    recentDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: c.accent },
    recentTitle: { color: c.text, fontSize: 15, flex: 1 },
    cta: { borderRadius: 12, borderWidth: 1, borderColor: c.border, paddingVertical: space.lg, alignItems: "center", backgroundColor: c.nightRaised },
    ctaText: { color: c.muted, fontSize: 15, fontWeight: "600" },
  });
}
