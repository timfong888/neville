import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Easing,
  Image,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import { gapClip } from "@/lib/playerQueue";
import { audio } from "../../src/seams/audio";
import { library } from "../../src/seams/library";
import { kv } from "../../src/seams/kv";
import { nowPlaying, playAll, useNowPlaying } from "../../src/player/nowPlayingStore";
import { selectHomeJob } from "../../src/player/homePlayback";
import { applyOrder, readOrder } from "../../src/player/playlistOrder";
import { useLibrary } from "../../src/seams/useLibrary";
import { MUSIC_ENABLED } from "../../src/player/musicStore";
import { LOOP_GAP_MS, loopQueue, playerGapName, makeLoopStore, parseLoop, LOOP_KEY, type LoopMode } from "../../src/player/loop";
import { space } from "../../src/theme";
import { QUOTES, nextQuote, emptyQuoteState, type QuoteState } from "@/lib/waitingQuotes";
import { FADE_MS, QUOTE_WRAP_HEIGHT, QUOTE_LINE_HEIGHT } from "@/lib/quoteStyle";
import { startQuoteCycle } from "@/lib/quoteCycle";
import { selectHeroItem } from "../../src/homeHero";
import { useTheme } from "../../src/appearanceContext";
import type { ThemeColors } from "../../src/appearanceContext";
import { streakStore } from "../../src/player/streakStore";
import type { Manifestation } from "@/lib/library/model";

export { selectHeroItem };

type PlaylistColors = Pick<ThemeColors, "text" | "accent" | "accentFaint" | "border">;

/** Scrollable playlist of all recordings shown below the hero card. */
export function HomePlaylist({ items, playingId, isPlaying, onPlay, colors }: {
  items: Manifestation[];
  playingId: string;
  isPlaying: boolean;
  onPlay: (item: Manifestation) => void;
  colors: PlaylistColors;
}) {
  if (items.length === 0) return null;
  return (
    <View style={ps.list}>
      {items.map((item) => {
        const active = isPlaying && playingId === item.id;
        return (
          <Pressable
            key={item.id}
            testID="home-playlist-row"
            accessibilityRole="button"
            accessibilityLabel={item.title}
            style={[ps.row, { borderBottomColor: colors.border, backgroundColor: active ? colors.accentFaint : "transparent" }]}
            onPress={() => onPlay(item)}
          >
            <Text style={[ps.title, { color: active ? colors.accent : colors.text }]} numberOfLines={1}>
              {item.title}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const ps = StyleSheet.create({
  list: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  row: { paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { fontSize: 15, fontWeight: "500" },
});

const loopStore = makeLoopStore(kv);

export default function HomeScreen() {
  const { colors: tc, scheme } = useTheme();
  const router = useRouter();
  const { lib, ready } = useLibrary();
  const np = useNowPlaying();

  // ── hero follows playback ──────────────────────────────────────────────────
  const lastPlayedIdRef = useRef("");
  useEffect(() => {
    if (np.itemId) lastPlayedIdRef.current = np.itemId;
  }, [np.itemId]);

  const heroId = np.itemId || lastPlayedIdRef.current;
  const hero: Manifestation | null = useMemo(() => {
    if (heroId) {
      const found = lib.manifestations.find((m) => m.id === heroId && m.hasAudio);
      if (found) return found;
    }
    return selectHeroItem(lib.manifestations);
  }, [heroId, lib.manifestations]);

  // Ordered list for prev/next navigation — same order as playAll (Library's custom or newest-first).
  const [savedOrder, setSavedOrder] = useState<string[]>([]);
  useEffect(() => { void readOrder(kv).then(setSavedOrder); }, []);

  const itemsWithAudio = useMemo(
    () => applyOrder(lib.manifestations.filter((m) => m.hasAudio), savedOrder),
    [lib.manifestations, savedOrder],
  );

  const heroIdx = useMemo(() => itemsWithAudio.findIndex((m) => m.id === hero?.id), [hero?.id, itemsWithAudio]);

  const isPlaying = np.status === "playing";
  const isStopped = np.status === "stopped-mid";
  const progress = hero && np.itemId === hero.id ? np.progress : 0;

  // ── hero audio pre-load ────────────────────────────────────────────────────
  const heroRef = useRef<{ src: string; seconds: number } | null>(null);
  const [heroReady, setHeroReady] = useState(false);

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

  // ── loop mode ──────────────────────────────────────────────────────────────
  const [loopMode, setLoopMode] = useState<LoopMode>("off");

  useEffect(() => {
    if (!ready) return;
    void kv.get(LOOP_KEY).then((raw) => {
      if (raw !== null) {
        setLoopMode(parseLoop(raw));
      } else {
        // Smart default: loop all when multiple recordings, else loop one.
        const n = itemsWithAudio.length;
        setLoopMode(n > 1 ? "all" : "one");
      }
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  // Ref so cycleLoop can call the latest playItemWithMode without a forward reference.
  const playItemWithModeRef = useRef<((item: Manifestation, mode: LoopMode) => Promise<void>) | null>(null);

  const cycleLoop = useCallback(() => {
    const next: LoopMode = loopMode === "off" ? "all" : loopMode === "all" ? "one" : "off";
    setLoopMode(next);
    void loopStore.write(next);
    // Apply to active session so the new mode takes effect immediately without pause/resume.
    if (isPlaying && hero) void playItemWithModeRef.current?.(hero, next);
  }, [loopMode, isPlaying, hero]);

  // ── streak ─────────────────────────────────────────────────────────────────
  const [streak, setStreak] = useState({ days: 0, todayDone: false });
  useFocusEffect(
    useCallback(() => {
      void streakStore.read().then(setStreak);
      void readOrder(kv).then(setSavedOrder);
    }, []),
  );
  // Refresh streak badge when a new play starts (covers first-listen and daily increment).
  useEffect(() => {
    if (np.status === "playing" && np.itemId) {
      void streakStore.read().then(setStreak);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [np.status, np.itemId]);

  // ── play button animation ──────────────────────────────────────────────────
  const pulseScale = useRef(new Animated.Value(1)).current;
  const pulseOpacity = useRef(new Animated.Value(0)).current;

  const [reduceMotion, setReduceMotion] = useState(true);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (isPlaying && !reduceMotion) {
      const anim = Animated.loop(
        Animated.parallel([
          Animated.sequence([
            Animated.timing(pulseScale, { toValue: 1.6, duration: 900, easing: Easing.out(Easing.ease), useNativeDriver: true }),
            Animated.timing(pulseScale, { toValue: 1, duration: 900, easing: Easing.in(Easing.ease), useNativeDriver: true }),
          ]),
          Animated.sequence([
            Animated.timing(pulseOpacity, { toValue: 0.5, duration: 450, useNativeDriver: true }),
            Animated.timing(pulseOpacity, { toValue: 0, duration: 1350, useNativeDriver: true }),
          ]),
        ]),
      );
      anim.start();
      return () => { anim.stop(); pulseOpacity.setValue(0); pulseScale.setValue(1); };
    }
    pulseOpacity.setValue(0);
    pulseScale.setValue(1);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, reduceMotion]);

  // ── transport handlers ─────────────────────────────────────────────────────
  const playItemWithMode = useCallback(async (item: Manifestation, mode: LoopMode = loopMode) => {
    const heroIdx = itemsWithAudio.findIndex((m) => m.id === item.id);
    const queueJob = selectHomeJob(mode, heroIdx, itemsWithAudio, playAll.job, (prevId) => playAll.jobFrom(prevId));
    if (queueJob) {
      void nowPlaying.play(queueJob);
      return;
    }
    // mode === "one": loop this item only
    const uri = await library.audioUri(item.id).catch(() => null);
    if (!uri) return;
    void nowPlaying.play({
      id: item.id,
      title: item.title || "Neville",
      route: `/library/${item.id}`,
      empty: "No audio for this recording.",
      prepare: async () => {
        await audio.configure().catch(() => {});
        const gap = await audio.save(playerGapName(true, true), gapClip(true, LOOP_GAP_MS), "audio/wav");
        const clips = loopQueue("one", [], item.id, gap, { id: item.id, src: uri, title: item.title }).clips;
        return { clips, loop: true, music: MUSIC_ENABLED, at: () => ({ title: item.title, position: 1, total: 1, itemId: item.id }) };
      },
    });
  }, [loopMode, itemsWithAudio]);
  // Keep ref current so cycleLoop can call it without a forward reference in its deps.
  playItemWithModeRef.current = playItemWithMode;

  const handlePlayPause = useCallback(() => {
    if (isPlaying) { nowPlaying.pause(); return; }
    // Only resume if the stopped item is the displayed hero — otherwise start fresh.
    if (isStopped && np.itemId === hero?.id) { nowPlaying.resume(); return; }
    if (!hero) return;
    void playItemWithMode(hero);
  }, [isPlaying, isStopped, np.itemId, hero, playItemWithMode]);

  const handleNext = useCallback(() => {
    if (itemsWithAudio.length <= 1) return;
    const baseIdx = heroIdx >= 0 ? heroIdx : 0;
    const next = itemsWithAudio[(baseIdx + 1) % itemsWithAudio.length];
    void playItemWithMode(next);
  }, [heroIdx, itemsWithAudio, playItemWithMode]);

  const handlePrev = useCallback(() => {
    if (itemsWithAudio.length <= 1) return;
    const baseIdx = heroIdx >= 0 ? heroIdx : 0;
    const prev = itemsWithAudio[(baseIdx - 1 + itemsWithAudio.length) % itemsWithAudio.length];
    void playItemWithMode(prev);
  }, [heroIdx, itemsWithAudio, playItemWithMode]);

  // ── swipe gesture ──────────────────────────────────────────────────────────
  // PanResponder callbacks are captured at creation; use refs to call the latest version.
  const handleNextRef = useRef(handleNext);
  const handlePrevRef = useRef(handlePrev);
  useEffect(() => { handleNextRef.current = handleNext; }, [handleNext]);
  useEffect(() => { handlePrevRef.current = handlePrev; }, [handlePrev]);

  const swipePanDynamic = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, gs) =>
        Math.abs(gs.dx) > 15 && Math.abs(gs.dx) > Math.abs(gs.dy) * 1.5,
      onPanResponderRelease: (_, gs) => {
        if (gs.dx < -60) handleNextRef.current();
        else if (gs.dx > 60) handlePrevRef.current();
      },
    }),
  ).current;

  // ── Neville quote cycling ──────────────────────────────────────────────────
  const [quote, setQuote] = useState(() => QUOTES[Math.floor(Math.random() * QUOTES.length)]);
  const quoteStateRef = useRef<QuoteState>(emptyQuoteState());
  const fadeAnim = useRef(new Animated.Value(1)).current;
  const quoteRef = useRef(quote);
  useEffect(() => { quoteRef.current = quote; }, [quote]);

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
    nextTick: (fn) => { setTimeout(fn, 0); },
    fadeIn: (onDone) => {
      if (reduceMotion) { onDone(); return () => {}; }
      const anim = Animated.timing(fadeAnim, { toValue: 1, duration: FADE_MS, easing: Easing.inOut(Easing.ease), useNativeDriver: true });
      anim.start(({ finished }) => { if (finished) onDone(); });
      return () => anim.stop();
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [reduceMotion]);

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

  // ── theme ──────────────────────────────────────────────────────────────────
  const bgBase = tc.bg;
  const bgTint = tc.bgTint;
  const heroBg = tc.heroBg;
  const canNav = itemsWithAudio.length > 1;

  return (
    <View style={s.root}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: bgBase }]} />
      <View style={[s.tintLayer, { backgroundColor: bgTint }]} />

      <SafeAreaView style={s.safe} edges={["top", "left", "right"]}>
        <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
          <View style={s.headRow}>
            <Text style={[s.heading, { color: tc.text, fontFamily: "CormorantGaramond_700Bold" }]}>Neville</Text>
            {streak.days > 0 && (
              <View style={[s.streakBadge, { backgroundColor: tc.accentFaint, borderColor: tc.accent }]}>
                <Text style={[s.streakText, { color: tc.accentText }]}>
                  {streak.days} day{streak.days > 1 ? "s" : ""}{streak.todayDone ? " ✓" : ""}
                </Text>
              </View>
            )}
          </View>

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
              <View
                style={[s.heroCard, { backgroundColor: heroBg, borderColor: tc.border }]}
                accessibilityLabel={`Now playing: ${hero.title}`}
                {...swipePanDynamic.panHandlers}
              >
                {/* Title + Open */}
                <View style={s.heroTitleRow}>
                  <Text
                    style={[s.heroTitle, { color: tc.text, fontFamily: "CormorantGaramond_700Bold", flex: 1 }]}
                    numberOfLines={2}
                  >
                    {hero.title}
                  </Text>
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel="Open recording"
                    style={s.openBtn}
                    onPress={() => router.push(`/library/${hero.id}`)}
                  >
                    <Text style={[s.openText, { color: tc.accentText }]}>Open →</Text>
                  </Pressable>
                </View>

                {/* Progress bar */}
                <View
                  style={[s.progressTrack, { backgroundColor: tc.border }]}
                  accessibilityRole="progressbar"
                  accessibilityValue={{ min: 0, max: 1, now: progress }}
                >
                  <View style={[s.progressFill, { width: `${Math.round(progress * 100)}%`, backgroundColor: tc.accent }]} />
                </View>

                {/* Transport row: [loop] [prev] [play/pause] [next] */}
                <View style={s.transport}>
                  {/* Loop button */}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Loop: ${loopMode}`}
                    onPress={cycleLoop}
                    style={s.transportBtn}
                    hitSlop={12}
                  >
                    <View>
                      <Text style={[s.transportGlyph, { color: loopMode === "off" ? tc.muted : tc.accent }]}>↺</Text>
                      {loopMode === "one" && (
                        <View style={[s.loopBadge, { backgroundColor: tc.accent }]}>
                          <Text style={[s.loopBadgeText, { color: tc.accentInk }]}>1</Text>
                        </View>
                      )}
                    </View>
                  </Pressable>

                  {/* Previous */}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Previous"
                    onPress={handlePrev}
                    disabled={!canNav}
                    style={[s.transportBtn, !canNav && s.transportDim]}
                    hitSlop={12}
                  >
                    <Text style={[s.transportGlyph, { color: canNav ? tc.text : tc.muted }]}>⏮</Text>
                  </Pressable>

                  {/* Play / Pause — big button with pulse ring */}
                  <View style={s.playBtnWrap}>
                    <Animated.View
                      style={[
                        s.pulseRing,
                        { backgroundColor: tc.accent, transform: [{ scale: pulseScale }], opacity: pulseOpacity },
                      ]}
                      pointerEvents="none"
                    />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={isPlaying ? "Pause" : isStopped ? "Resume" : "Play"}
                      style={[s.playBtn, { backgroundColor: tc.accent }, !heroReady && !isPlaying && s.playBtnDisabled]}
                      onPress={handlePlayPause}
                      disabled={!heroReady && !isPlaying && !isStopped}
                    >
                      <Text style={[s.playGlyph, { color: tc.accentInk }]}>{isPlaying ? "⏸" : "▶"}</Text>
                    </Pressable>
                  </View>

                  {/* Next */}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Next"
                    onPress={handleNext}
                    disabled={!canNav}
                    style={[s.transportBtn, !canNav && s.transportDim]}
                    hitSlop={12}
                  >
                    <Text style={[s.transportGlyph, { color: canNav ? tc.text : tc.muted }]}>⏭</Text>
                  </Pressable>

                  {/* Spacer to balance loop icon */}
                  <View style={s.transportBtn} />
                </View>
              </View>
            ) : (
              <View style={[s.heroCard, { backgroundColor: heroBg, borderColor: tc.border }]} accessibilityLabel="No recordings yet">
                <Text style={[s.heroEmpty, { color: tc.text }]}>No recordings yet.</Text>
                <Text style={[s.heroSub, { color: tc.muted }]}>Create your first manifestation below.</Text>
              </View>
            )}
          </View>

          {/* Playlist */}
          <HomePlaylist
            items={itemsWithAudio}
            playingId={np.itemId}
            isPlaying={isPlaying}
            onPlay={(item) => void playItemWithMode(item)}
            colors={tc}
          />

          {/* Neville quote */}
          <Animated.View style={[s.quoteWrap, { opacity: fadeAnim }]}>
            <Text
              style={[s.quoteText, { color: tc.muted, fontFamily: scheme === "light" ? "serif" : undefined }]}
              numberOfLines={3}
              ellipsizeMode="tail"
            >
              &ldquo;{quote.text}&rdquo;
            </Text>
          </Animated.View>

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
  headRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  heading: { fontSize: 28, fontWeight: "700", letterSpacing: 0.5 },
  streakBadge: { borderRadius: 12, borderWidth: 1, paddingHorizontal: space.sm, paddingVertical: 3 },
  streakText: { fontSize: 12, fontWeight: "600" },
  heroWrap: { position: "relative", minHeight: 200 },
  watermark: { position: "absolute", width: 220, height: 220, alignSelf: "center", top: -10, opacity: 0.07, zIndex: 0 },
  watermarkLight: { opacity: 0.05 },
  heroCard: { borderRadius: 16, borderWidth: 1, padding: space.xl, gap: space.md, zIndex: 1 },
  heroTitleRow: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
  heroTitle: { fontSize: 22, fontWeight: "700", lineHeight: 28 },
  openBtn: { paddingTop: 3 },
  openText: { fontSize: 13, fontWeight: "600" },
  heroEmpty: { fontSize: 18, fontWeight: "600", textAlign: "center", marginTop: space.lg },
  heroSub: { fontSize: 14, textAlign: "center" },
  progressTrack: { height: 3, borderRadius: 2, overflow: "hidden" },
  progressFill: { height: 3, borderRadius: 2 },
  transport: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: space.sm },
  transportBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  transportDim: { opacity: 0.3 },
  transportGlyph: { fontSize: 20 },
  loopBadge: { position: "absolute", top: -4, right: -6, width: 14, height: 14, borderRadius: 7, alignItems: "center", justifyContent: "center" },
  loopBadgeText: { fontSize: 9, fontWeight: "700", lineHeight: 14 },
  playBtnWrap: { width: 72, height: 72, alignItems: "center", justifyContent: "center" },
  pulseRing: { position: "absolute", width: 72, height: 72, borderRadius: 36 },
  playBtn: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center" },
  playBtnDisabled: { opacity: 0.4 },
  playGlyph: { fontSize: 22 },
  quoteWrap: { height: QUOTE_WRAP_HEIGHT, paddingVertical: space.md, alignItems: "center", justifyContent: "center" },
  quoteText: { fontSize: 15, lineHeight: QUOTE_LINE_HEIGHT, textAlign: "center", fontStyle: "italic", paddingHorizontal: space.lg },
  cta: { borderRadius: 12, borderWidth: 1, paddingVertical: space.lg, alignItems: "center" },
  ctaText: { fontSize: 15, fontWeight: "600" },
});
