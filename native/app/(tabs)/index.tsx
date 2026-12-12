import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, AppState, Easing, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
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
import { QUOTES, nextQuote, emptyQuoteState, type QuoteState } from "@/lib/waitingQuotes";
import { FADE_MS, QUOTE_WRAP_HEIGHT, QUOTE_LINE_HEIGHT } from "@/lib/quoteStyle";
import { startQuoteCycle } from "@/lib/quoteCycle";
import { selectHeroItem } from "../../src/homeHero";
import { useTheme } from "../../src/appearanceContext";

export { selectHeroItem };

const sessionStore = makeSessionStore(kv);


export default function HomeScreen() {
  const { colors: tc, scheme } = useTheme();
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

  // Neville quote cycling state
  const [quote, setQuote] = useState(() => QUOTES[Math.floor(Math.random() * QUOTES.length)]);
  const quoteStateRef = useRef<QuoteState>(emptyQuoteState());
  const fadeAnim = useRef(new Animated.Value(1)).current;
  // quoteRef mirrors quote state so the loop can read it without re-running.
  const quoteRef = useRef(quote);
  useEffect(() => { quoteRef.current = quote; }, [quote]);

  // Conservative default: assume reduce motion is on until the async pref resolves.
  // isReduceMotionEnabled() returns in < 1 ms; the first animation timer fires after
  // durationMs + 2000 ms (≥ 6 s), so makeLoop restarts with the correct preference
  // well before any animation would have played.
  const [reduceMotion, setReduceMotion] = useState(true);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => sub.remove();
  }, []);

  // Load audio URI + duration for hero so Play is instant on tap.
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

  // Read saved session preferences.
  useEffect(() => {
    let live = true;
    void sessionStore.readMode().then((mode) => {
      if (!live) return;
      setSessionMode(mode);
      void sessionStore.readTarget(mode).then((t) => live && setSessionTarget(t));
    });
    return () => { live = false; };
  }, []);

  // Neville quote cycling — one loop, ease in-out, pauses off-screen.
  // isFocusedRef lets AppState restart the loop only when the screen is visible.
  const isFocusedRef = useRef(false);
  const stopLoopRef = useRef<(() => void) | null>(null);

  const makeLoop = useCallback(() => startQuoteCycle({
    getDuration: () => quoteRef.current.durationMs,
    fadeOut: (onDone) => {
      if (reduceMotion) { onDone(); return () => {}; }
      const anim = Animated.timing(fadeAnim, { toValue: 0, duration: FADE_MS, easing: Easing.inOut(Easing.ease), useNativeDriver: true });
      anim.start(({ finished }) => { if (finished) onDone(); });
      return () => anim.stop();
    },
    swapQuote: () => {
      const { quote: next, nextState } = nextQuote(quoteStateRef.current, Math.random);
      quoteStateRef.current = nextState;
      quoteRef.current = next;
      setQuote(next);
    },
    // One macrotask delay lets React render the new text before opacity rises.
    nextTick: (fn) => { setTimeout(fn, 0); },
    fadeIn: (onDone) => {
      if (reduceMotion) { onDone(); return () => {}; }
      const anim = Animated.timing(fadeAnim, { toValue: 1, duration: FADE_MS, easing: Easing.inOut(Easing.ease), useNativeDriver: true });
      anim.start(({ finished }) => { if (finished) onDone(); });
      return () => anim.stop();
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [reduceMotion]);

  // Start loop on focus; stop on blur (tab switch or navigate away).
  useFocusEffect(useCallback(() => {
    isFocusedRef.current = true;
    stopLoopRef.current?.();
    stopLoopRef.current = makeLoop();
    return () => {
      isFocusedRef.current = false;
      stopLoopRef.current?.();
      stopLoopRef.current = null;
    };
  }, [makeLoop]));

  // Pause when the app goes to the background; resume without a burst.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState: string) => {
      if (nextState === "active" && isFocusedRef.current) {
        stopLoopRef.current?.();
        stopLoopRef.current = makeLoop();
      } else if (nextState !== "active") {
        stopLoopRef.current?.();
        stopLoopRef.current = null;
      }
    });
    return () => sub.remove();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [makeLoop]);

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
        return { clips, loop: looping, music: MUSIC_ENABLED, at: (i) => ({ title: item.title, position: roundAt(i).round, total, itemId: item.id }) };
      },
    });
  };

  // Background gradient layers from named theme tokens
  const bgBase = tc.bg;
  const bgTint = tc.bgTint;
  const heroBg = tc.heroBg;

  return (
    <View style={s.root}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: bgBase }]} />
      <View style={[s.tintLayer, { backgroundColor: bgTint }]} />

      <SafeAreaView style={s.safe} edges={["top", "left", "right"]}>
        <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
          <Text style={[s.heading, { color: tc.text, fontFamily: "CormorantGaramond_700Bold" }]}>Neville</Text>

          {/* Hero card */}
          <View style={s.heroWrap}>
            <Image
              source={require("../../assets/icon.png")}
              style={[s.watermark, scheme === "light" && s.watermarkLight]}
              resizeMode="contain"
              accessibilityElementsHidden
              importantForAccessibility="no"
            />
            {!ready ? (
              <View style={[s.heroCard, { backgroundColor: heroBg, borderColor: tc.border }]} accessibilityLabel="Loading…">
                <Text style={[s.heroEmpty, { color: tc.text }]}>Loading…</Text>
              </View>
            ) : hero ? (
              <View style={[s.heroCard, { backgroundColor: heroBg, borderColor: tc.border }]} accessibilityLabel={`Hero: ${hero.title}`}>
                <Text style={[s.heroTitle, { color: tc.text, fontFamily: "CormorantGaramond_700Bold" }]} numberOfLines={2}>{hero.title}</Text>
                <View style={[s.progressTrack, { backgroundColor: tc.border }]} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 1, now: progress }}>
                  <View style={[s.progressFill, { width: `${Math.round(progress * 100)}%`, backgroundColor: tc.accent }]} />
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={isHeroPlaying ? "Pause" : "Play"}
                  style={[s.playBtn, { backgroundColor: tc.accent }, !heroReady && s.playBtnDisabled]}
                  onPress={handlePlay}
                  disabled={!heroReady && !isHeroPlaying}
                >
                  <Text style={[s.playGlyph, { color: tc.accentInk }]}>{isHeroPlaying ? "⏸" : "▶"}</Text>
                </Pressable>
              </View>
            ) : (
              <View style={[s.heroCard, { backgroundColor: heroBg, borderColor: tc.border }]} accessibilityLabel="No recordings yet">
                <Text style={[s.heroEmpty, { color: tc.text }]}>No recordings yet.</Text>
                <Text style={[s.heroSub, { color: tc.muted }]}>Create your first manifestation below.</Text>
              </View>
            )}
          </View>

          {/* Neville quote — fades in and out, fixed 3-line height */}
          <Animated.View style={[s.quoteWrap, { opacity: fadeAnim }]}>
            <Text style={[s.quoteText, { color: tc.muted, fontFamily: scheme === "light" ? "serif" : undefined }]} numberOfLines={3} ellipsizeMode="tail">
              &ldquo;{quote.text}&rdquo;
            </Text>
          </Animated.View>

          {/* Recent list */}
          {recent.length > 0 && (
            <View style={s.section}>
              <Text style={[s.sectionLabel, { color: tc.muted }]}>Recent</Text>
              {recent.map((m) => (
                <Pressable
                  key={m.id}
                  style={[s.recentRow, { borderBottomColor: tc.border }]}
                  accessibilityRole="button"
                  accessibilityLabel={m.title}
                  onPress={() => router.push(`/library/${m.id}`)}
                >
                  <View style={[s.recentDot, { backgroundColor: tc.accent }]} />
                  <Text style={[s.recentTitle, { color: tc.text }]} numberOfLines={1}>{m.title}</Text>
                </Pressable>
              ))}
            </View>
          )}

          {/* CTA */}
          <Pressable
            style={[s.cta, { borderColor: tc.border, backgroundColor: tc.nightRaised }]}
            accessibilityRole="button"
            accessibilityLabel="Create a new manifestation"
            onPress={() => router.push("/create")}
          >
            <Text style={[s.ctaText, { color: tc.muted }]}>＋ Create a new manifestation</Text>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  tintLayer: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, opacity: 0.55, height: "55%" },
  safe: { flex: 1 },
  scroll: { padding: space.xl, paddingBottom: 40, gap: space.lg },
  heading: { fontSize: 28, fontWeight: "700", letterSpacing: 0.5 },
  heroWrap: { position: "relative", minHeight: 200 },
  watermark: { position: "absolute", width: 220, height: 220, alignSelf: "center", top: -10, opacity: 0.07, zIndex: 0 },
  watermarkLight: { opacity: 0.05 },
  heroCard: { borderRadius: 16, borderWidth: 1, padding: space.xl, gap: space.md, zIndex: 1 },
  heroTitle: { fontSize: 22, fontWeight: "700", lineHeight: 28 },
  heroEmpty: { fontSize: 18, fontWeight: "600", textAlign: "center", marginTop: space.lg },
  heroSub: { fontSize: 14, textAlign: "center" },
  progressTrack: { height: 3, borderRadius: 2, overflow: "hidden" },
  progressFill: { height: 3, borderRadius: 2 },
  playBtn: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center", alignSelf: "center", marginTop: space.sm },
  playBtnDisabled: { opacity: 0.4 },
  playGlyph: { fontSize: 22 },
  quoteWrap: { height: QUOTE_WRAP_HEIGHT, paddingVertical: space.md, alignItems: "center", justifyContent: "center" },
  quoteText: { fontSize: 15, lineHeight: QUOTE_LINE_HEIGHT, textAlign: "center", fontStyle: "italic", paddingHorizontal: space.lg },
  section: { gap: space.sm },
  sectionLabel: { fontSize: 12, fontWeight: "600", letterSpacing: 1, textTransform: "uppercase" },
  recentRow: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.sm, borderBottomWidth: 1 },
  recentDot: { width: 6, height: 6, borderRadius: 3 },
  recentTitle: { fontSize: 15, flex: 1 },
  cta: { borderRadius: 12, borderWidth: 1, paddingVertical: space.lg, alignItems: "center" },
  ctaText: { fontSize: 15, fontWeight: "600" },
});
