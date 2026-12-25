import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Alert,
  Animated,
  AppState,
  Easing,
  Image,
  Modal,
  PanResponder,
  Pressable,
  type PressableInstance,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  useWindowDimensions,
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
import { applyOrder, readOrder, reorder, writeOrder } from "../../src/player/playlistOrder";
import { useLibrary } from "../../src/seams/useLibrary";
import { MUSIC_ENABLED } from "../../src/player/musicStore";
import { LOOP_GAP_MS, loopQueue, playerGapName, makeLoopStore, homeLoop, LOOP_KEY, type LoopMode } from "../../src/player/loop";
import { fixedTimeStop } from "@/lib/session/fixedTimeStop";
import { radius, space } from "../../src/theme";
import { QUOTES, nextQuote, emptyQuoteState, type QuoteState } from "@/lib/waitingQuotes";
import { FADE_MS, QUOTE_WRAP_HEIGHT, QUOTE_LINE_HEIGHT } from "@/lib/quoteStyle";
import { startQuoteCycle } from "@/lib/quoteCycle";
import { selectHeroItem } from "../../src/homeHero";
import { useTheme } from "../../src/appearanceContext";
import type { ThemeColors } from "../../src/appearanceContext";
import { streakStore } from "../../src/player/streakStore";
import { makeSessionStore, DEFAULT_SESSION_MODE, DEFAULT_TIME, MAX_LOOPS, TIME_OPTIONS, type SessionMode } from "../../src/player/sessionStore";
import { setBell, useBell } from "../../src/player/bellStore";
import { replayPendingSaves, usePendingSaves } from "../../src/create/saveRecovery";
import { playingItemId } from "@/lib/playingItemId";
import { LibraryRow } from "../../src/ui/LibraryRow";
import { SortableList } from "../../src/ui/SortableList";
import { PlayOptions } from "../../src/ui/PlayOptions";
import { Button } from "../../src/ui/Button";
import { makeReplanWatcher } from "../../src/player/replanWatcher";
import { lineForProgress, resolveLineStarts } from "@/lib/create";
import { CurrentLinePanel } from "../../src/ui/CurrentLinePanel";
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
const sessionStore = makeSessionStore(kv);
// All full-playlist jobs (buildSessionJob) carry this id; used to distinguish them from
// single-item repeat-one jobs in handlePlayPause and the session-change effect.
const SESSION_JOB_ID = playAll.job.id; // "all"
// Prevents "Duration unavailable" alert from firing on every Next/Prev press for the same item.
// Capped at 200 entries: stops adding new entries at the cap; older suppressions remain intact.
const _durationAlertShown = new Set<string>();
// Prevents "Recording longer than your time limit" alert from firing on every Next/Prev press.
// Also guards the session-job time-limit warn via SESSION_JOB_ID key.
// Capped at 200 entries: stops adding new entries at the cap; older suppressions remain intact.
const _warnAlertShown = new Set<string>();

/** Build a session-limited playlist job.
 *  Pass `fromPrevId` to start the playlist from the item after that id (keeps the current
 *  recording when cycling from repeat-one while playing with loops mode). */
function buildSessionJob(mode: SessionMode, loops: number, target: number, fromPrevId?: string | null, atId?: string) {
  // jobAt and jobFrom keep id:"all" so SESSION_JOB_ID checks remain valid.
  const base = atId != null ? playAll.jobAt(atId) : fromPrevId != null ? playAll.jobFrom(fromPrevId) : playAll.job;
  return {
    ...base,
    prepare: async () => {
      if (mode === "loops") {
        const p = await base.prepare();
        if (!p) return null;
        const allClips = Array.from({ length: loops }, () => p.clips).flat();
        const clips = allClips.length > 0 ? allClips.slice(0, -1) : allClips;
        const M = p.at(0).total;
        const totalRec = loops * M;
        const at = (i: number) => {
          const k = Math.floor(i / 2);
          const item = p.at(k % M * 2);
          return { title: item.title, position: k + 1, total: totalRec, itemId: item.itemId };
        };
        return { clips, loop: false, music: MUSIC_ENABLED, at };
      }
      if (mode === "time") {
        // jobFixed now rotates itemDurations to match clip order when startId is provided.
        const p = await playAll.jobFixed(target * 60, fromPrevId, atId).prepare();
        if (!p) return null;
        if (p.warn && !_warnAlertShown.has(SESSION_JOB_ID)) {
          if (_warnAlertShown.size < 200) _warnAlertShown.add(SESSION_JOB_ID);
          Alert.alert(
            "Recording longer than your time limit",
            "Your first recording is longer than your chosen time, so it will play in full.",
          );
        }
        return { ...p, music: MUSIC_ENABLED };
      }
      const p = await base.prepare();
      return p ? { ...p, music: MUSIC_ENABLED } : null;
    },
  };
}

function buildRepeatOneJob(
  item: Manifestation,
  mode: Exclude<SessionMode, "until-stopped">,
  loops: number,
  target: number,
  bell: boolean,
) {
  return {
    id: item.id,
    title: item.title || "Neville",
    route: `/library/${item.id}`,
    empty: "No audio for this recording.",
    prepare: async () => {
      await audio.configure().catch(() => {});
      const uri = await library.audioUri(item.id).catch(() => null);
      if (!uri) return null;
      const gap = await audio.save(playerGapName(true, bell), gapClip(bell, LOOP_GAP_MS), "audio/wav");
      if (mode === "loops") {
        const repeatClips = Array.from({ length: loops }, () => [uri, gap]).flat();
        const clips = repeatClips.length > 0 ? repeatClips.slice(0, -1) : repeatClips;
        return {
          clips,
          loop: false,
          music: MUSIC_ENABLED,
          at: (i: number) => ({ title: item.title || "Neville", position: Math.floor(i / 2) + 1, total: loops, itemId: item.id }),
        };
      }
      // mode === "time"
      const limitSec = target * 60;
      const gapSec = LOOP_GAP_MS / 1000;
      const itemDuration = await audio.duration(uri).catch(() => 0);
      if (!itemDuration || !isFinite(itemDuration)) {
        // Duration unavailable: notify and fall back to indefinite single-item loop.
        if (!_durationAlertShown.has(item.id)) {
          if (_durationAlertShown.size < 200) _durationAlertShown.add(item.id);
          Alert.alert(
            "Duration unavailable",
            "Could not read the recording length. Playing until stopped instead of your time limit.",
          );
        }
        const clips = loopQueue("one", [], item.id, gap, { id: item.id, src: uri, title: item.title }).clips;
        return { clips, loop: true, music: MUSIC_ENABLED, at: () => ({ title: item.title || "Neville", position: 1, total: 1, itemId: item.id }) };
      }
      const { count, warn } = fixedTimeStop([itemDuration], gapSec, limitSec);
      if (warn && !_warnAlertShown.has(item.id)) {
        if (_warnAlertShown.size < 200) _warnAlertShown.add(item.id);
        Alert.alert(
          "Recording longer than your time limit",
          "Your recording is longer than your chosen time, so it will play in full.",
        );
      }
      const repeatClips = Array.from({ length: count }, () => [uri, gap]).flat();
      const clips = repeatClips.length > 0 ? repeatClips.slice(0, -1) : repeatClips;
      return {
        clips,
        loop: false,
        ...(warn && { warn }),
        music: MUSIC_ENABLED,
        at: (i: number) => ({ title: item.title || "Neville", position: Math.floor(i / 2) + 1, total: count, itemId: item.id }),
      };
    },
  };
}

/** One recording again and again, until stopped. */
function buildLoopOneJob(item: Manifestation, bell: boolean) {
  return {
    id: item.id,
    title: item.title || "Neville",
    route: `/library/${item.id}`,
    empty: "No audio for this recording.",
    prepare: async () => {
      await audio.configure().catch(() => {});
      const uri = await library.audioUri(item.id).catch(() => null);
      if (!uri) return null;
      const gap = await audio.save(playerGapName(true, bell), gapClip(bell, LOOP_GAP_MS), "audio/wav");
      const clips = loopQueue("one", [], item.id, gap, { id: item.id, src: uri, title: item.title }).clips;
      return { clips, loop: true, music: MUSIC_ENABLED, at: () => ({ title: item.title, position: 1, total: 1, itemId: item.id }) };
    },
  };
}

export default function HomeScreen() {
  const { height: windowHeight } = useWindowDimensions();
  // On iPhone SE 1st gen (568pt) reduce padding instead of hiding content, so CurrentLinePanel stays visible (AC-1, AC-7).
  const isCompactScreen = windowHeight <= 568;
  const { colors: tc, scheme } = useTheme();
  const router = useRouter();
  const { lib, ready, error, reload } = useLibrary();
  const np = useNowPlaying();
  const bell = useBell();
  const pending = usePendingSaves();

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

  // ── ordered lists ──────────────────────────────────────────────────────────
  const [savedOrder, setSavedOrder] = useState<string[]>([]);
  useEffect(() => { void readOrder(kv).then(setSavedOrder); }, []);

  // All items for the full playlist (sortable list shows everything, like Library)
  const allItems = useMemo(
    () => applyOrder(lib.manifestations, savedOrder),
    [lib.manifestations, savedOrder],
  );

  // Items with audio for transport prev/next navigation
  const itemsWithAudio = useMemo(
    () => applyOrder(lib.manifestations.filter((m) => m.hasAudio), savedOrder),
    [lib.manifestations, savedOrder],
  );

  const heroIdx = useMemo(() => itemsWithAudio.findIndex((m) => m.id === hero?.id), [hero?.id, itemsWithAudio]);

  const isPlaying = np.status === "playing";
  const isStopped = np.status === "stopped-mid";
  const progress = hero && np.itemId === hero.id ? np.progress : 0;

  // ── line tracking for CurrentLinePanel ────────────────────────────────────
  const heroLines = hero?.lines ?? [];
  const heroStarts = useMemo(
    () => resolveLineStarts(hero?.lineStarts, hero?.lines ?? []),
    [hero?.lineStarts, hero?.lines],
  );
  const lastHeroLineRef = useRef(0);
  const prevHeroActiveRef = useRef(false);
  const heroActive = (isPlaying || isStopped) && hero != null && np.itemId === hero.id;
  // reset on new play session (false → true); ref update during render is safe for bookkeeping refs
  if (heroActive && !prevHeroActiveRef.current) lastHeroLineRef.current = 0;
  prevHeroActiveRef.current = heroActive;
  // compute synchronously during render — no effect lag; ref used only as gap-clip fallback
  const heroCurrentLine: number | null = useMemo(
    () => heroActive ? (lineForProgress(np.index, np.progress, heroStarts) ?? lastHeroLineRef.current) : null,
    [heroActive, np.index, np.progress, heroStarts],
  );
  // keep ref fresh for the next gap-clip render
  useEffect(() => {
    if (!heroActive) return;
    const l = lineForProgress(np.index, np.progress, heroStarts);
    if (l !== null) lastHeroLineRef.current = l;
  }, [heroActive, np.index, np.progress, heroStarts]);
  const heroLineText = heroCurrentLine !== null
    ? (heroLines[heroCurrentLine] ?? heroLines[0] ?? "Ready when you are.")
    : (heroLines[0] ?? "Ready when you are.");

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
  const [loopMode, setLoopMode] = useState<LoopMode | null>(null);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    void kv.get(LOOP_KEY)
      .then((raw) => { if (!cancelled) setLoopMode(homeLoop(raw)); })
      .catch(() => { if (!cancelled) setLoopMode("all"); });
    return () => { cancelled = true; };
  }, [ready]);

  // ── session mode (from playback options sheet) ─────────────────────────────
  const [sessionMode, setSessionMode] = useState<SessionMode>(DEFAULT_SESSION_MODE);
  const [sessionLoops, setSessionLoops] = useState(3);
  const [sessionTarget, setSessionTarget] = useState(DEFAULT_TIME);
  const [showSheet, setShowSheet] = useState(false);

  // ── playlist drag / scroll ─────────────────────────────────────────────────
  const isDraggingRef = useRef(false);
  // scrollRef scopes to the playlist sub-ScrollView only, not the full page.
  // Drag-to-reorder is handled entirely by react-native-sortables (SortableList)
  // and does NOT use this ref. The only consumer is the auto-scroll useEffect
  // below, which calls measureLayout relative to the ScrollView's inner view —
  // so coordinate math is consistent with the new container origin.
  const scrollRef = useRef<ScrollViewInstance>(null);
  const rowRefs = useRef(new Map<string, PressableInstance | null>());

  const playingId = playingItemId(np);
  const prevPlayingId = useRef<string | null>(null);
  useEffect(() => {
    if (playingId === prevPlayingId.current) return;
    prevPlayingId.current = playingId;
    if (!playingId || isDraggingRef.current) return;
    const row = rowRefs.current.get(playingId);
    const sv = scrollRef.current;
    if (!row || !sv) return;
    const innerView = sv.getInnerViewRef();
    if (!innerView) return;
    row.measureLayout(
      innerView,
      (_x, y) => sv.scrollTo({ y: Math.max(0, y - 80), animated: true }),
      () => {},
    );
  }, [playingId]);

  // Ref so the session-config effect can call the latest playItemWithMode without a forward reference.
  const playItemWithModeRef = useRef<((item: Manifestation, mode: LoopMode) => Promise<void>) | null>(null);
  // Set by the session-config effect when the config changes while audio is not playing. Forces
  // handlePlayPause to build a fresh job instead of resuming the stale one.
  const shouldRebuildOnResumeRef = useRef(false);
  // The retarget still being prepared, 0 when none. Resume carries on the paused session meanwhile.
  const retargetPendingRef = useRef(0);
  const retargetSeqRef = useRef(0);

  // #828: the button changes what follows. It never starts, stops or restarts what is playing.
  const cycleLoop = useCallback(() => {
    if (loopMode === null) return;
    const order: LoopMode[] = ["off", "all", "one"];
    const next = order[(order.indexOf(loopMode) + 1) % order.length];
    setLoopMode(next);
    void loopStore.write(next).catch(() => setLoopMode(loopMode));
    if (np.status === "idle" || !hero) return;
    // Built for whichever recording is audible when the job is ready, which may not be the hero.
    const jobFor = (itemId: string) => {
      const item = itemsWithAudio.find((m) => m.id === itemId) ?? hero;
      if (next === "one") {
        return sessionMode === "until-stopped"
          ? buildLoopOneJob(item, bell)
          : buildRepeatOneJob(item, sessionMode, sessionLoops, sessionTarget, bell);
      }
      // The list carries on from that recording.
      const start = itemsWithAudio.findIndex((m) => m.id === item.id);
      // Item removed from library during retarget: fall back to full playlist in the target mode.
      if (start < 0) {
        return sessionMode === "until-stopped"
          ? playAll.job
          : buildSessionJob(sessionMode, sessionLoops, sessionTarget);
      }
      return sessionMode === "until-stopped"
        ? selectHomeJob(next, start, itemsWithAudio, playAll.job, () => playAll.jobAt(item.id))!
        : buildSessionJob(sessionMode, sessionLoops, sessionTarget, null, item.id);
    };
    const ticket = ++retargetSeqRef.current;
    retargetPendingRef.current = ticket;
    void nowPlaying.retarget(jobFor).then((applied) => {
      if (retargetSeqRef.current !== ticket) return;
      retargetPendingRef.current = 0;
      // Preserve a pending rebuild set by a concurrent session-config change.
      shouldRebuildOnResumeRef.current = !applied || shouldRebuildOnResumeRef.current;
    }).catch(() => {
      if (retargetSeqRef.current !== ticket) return;
      retargetPendingRef.current = 0;
      shouldRebuildOnResumeRef.current = true;
    });
  }, [loopMode, np.status, hero, itemsWithAudio, sessionMode, sessionLoops, sessionTarget, bell]);

  // ── streak ─────────────────────────────────────────────────────────────────
  const [streak, setStreak] = useState({ days: 0, todayDone: false });
  useFocusEffect(
    useCallback(() => {
      void streakStore.read().then(setStreak);
      void readOrder(kv).then(setSavedOrder);
      void sessionStore.readMode().then((m) => {
        setSessionMode(m);
        void sessionStore.readTarget(m).then((t) => {
          if (m === "loops") setSessionLoops(t);
          else if (m === "time") setSessionTarget(t);
        });
      });
      void playAll.prepare();
    }, []),
  );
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
  const playItemWithMode = useCallback(async (item: Manifestation, mode: LoopMode = loopMode ?? "all") => {
    const heroIdx = itemsWithAudio.findIndex((m) => m.id === item.id);
    // The start is found by id in the saved order, not by the neighbour the screen shows.
    const queueJob = selectHomeJob(mode, heroIdx, itemsWithAudio, playAll.job, () => playAll.jobAt(item.id));
    if (queueJob) {
      if (heroIdx < 0) return; // no longer in the list: never start from the top instead
      void nowPlaying.play(queueJob);
      return;
    }
    void nowPlaying.play(buildLoopOneJob(item, bell));
  }, [loopMode, itemsWithAudio, bell]);
  playItemWithModeRef.current = playItemWithMode;

  const handlePlayPause = useCallback(() => {
    if (isPlaying) { nowPlaying.pause(); return; }
    // Resume only when the stopped job still matches the current repeat mode.
    // Skip when: (a) repeat-one is active but the stopped job is a full-playlist job,
    //            (b) repeat-one was active but the user cycled away while paused (session-limited), or
    //            (c) the loop mode changed while paused (shouldRebuildOnResumeRef) — covers
    //                until-stopped sessions where all modes produce a single-item job id.
    if (
      isStopped && loopMode !== null && np.itemId === hero?.id &&
      (retargetPendingRef.current !== 0 || (
        !shouldRebuildOnResumeRef.current &&
        !(loopMode === "one" && np.id === SESSION_JOB_ID) &&
        !(loopMode !== "one" && np.id !== SESSION_JOB_ID && sessionMode !== "until-stopped")
      ))
    ) { nowPlaying.resume(); return; }
    if (!hero || loopMode === null) return;
    shouldRebuildOnResumeRef.current = false;  // Clear — building a fresh job

    if (loopMode === "one" && sessionMode !== "until-stopped") {
      // Repeat-one with session limits: repeat this item within the chosen loops/time bound.
      void nowPlaying.play(buildRepeatOneJob(hero, sessionMode, sessionLoops, sessionTarget, bell));
      return;
    }

    if (sessionMode === "until-stopped") {
      void playItemWithMode(hero);
      return;
    }

    // Session-length modes (loops / time) in off/all: use the full playlist job.
    void nowPlaying.play(buildSessionJob(sessionMode, sessionLoops, sessionTarget));
  }, [isPlaying, isStopped, np.itemId, np.id, hero, loopMode, playItemWithMode, sessionMode, sessionLoops, sessionTarget, bell]);

  // AT-4: changing session mode during play takes effect at the next recording boundary.
  const playJob = buildSessionJob(sessionMode, sessionLoops, sessionTarget);
  const playJobRef = useRef(playJob);
  playJobRef.current = playJob;
  const replanWatcherRef = useRef<ReturnType<typeof makeReplanWatcher> | null>(null);
  useEffect(() => {
    const watcher = makeReplanWatcher(nowPlaying);
    replanWatcherRef.current = watcher;
    return watcher.dispose;
  }, []);
  const stRef = useRef(np.status);
  stRef.current = np.status;
  const npIdRef = useRef(np.id);
  npIdRef.current = np.id;
  const loopModeRef = useRef(loopMode);
  loopModeRef.current = loopMode;
  const heroManifRef = useRef<Manifestation | null>(hero);
  heroManifRef.current = hero;
  const bellRef = useRef(bell);
  bellRef.current = bell;
  // Set to true only by the three UI handlers (chip press, loops stepper, time option).
  // Prevents useFocusEffect storage restores from triggering a restart.
  const userChangedSessionRef = useRef(false);
  useEffect(() => {
    if (!userChangedSessionRef.current) return;
    userChangedSessionRef.current = false;
    if (stRef.current === "playing") {
      if (npIdRef.current === SESSION_JOB_ID) {
        // Playlist job — replan at the next recording boundary.
        replanWatcherRef.current?.setPending(playJobRef.current);
      } else {
        // Single-item job.
        const lm = loopModeRef.current;
        const h = heroManifRef.current;
        if (lm === "one" && sessionMode !== "until-stopped" && h) {
          // Bounded repeat-one playing — rebuild with the new session config.
          void nowPlaying.play(buildRepeatOneJob(h, sessionMode, sessionLoops, sessionTarget, bellRef.current));
        } else if (lm === "one" && h) {
          // Switched to until-stopped while repeat-one is active — keep repeating this item indefinitely.
          void playItemWithModeRef.current?.(h, "one");
        } else {
          void nowPlaying.play(playJobRef.current);
        }
      }
    } else if (stRef.current === "stopped-mid") {
      if (npIdRef.current === SESSION_JOB_ID) {
        // Paused playlist job — replan so the new config takes effect at the next boundary.
        replanWatcherRef.current?.setPending(playJobRef.current);
      } else {
        // Paused single-item repeat-one — defer rebuild to the next Play press.
        shouldRebuildOnResumeRef.current = true;
      }
    } else {
      // Not playing — flag a rebuild so the next Play press uses the new config.
      shouldRebuildOnResumeRef.current = true;
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionMode, sessionLoops, sessionTarget]);

  const handleNext = useCallback(() => {
    if (itemsWithAudio.length <= 1) return;
    const baseIdx = heroIdx >= 0 ? heroIdx : 0;
    const next = itemsWithAudio[(baseIdx + 1) % itemsWithAudio.length];
    // A new job is starting — clear any pending rebuild that cycleLoop set while paused.
    shouldRebuildOnResumeRef.current = false;
    if (loopMode === "one" && sessionMode !== "until-stopped") {
      void nowPlaying.play(buildRepeatOneJob(next, sessionMode, sessionLoops, sessionTarget, bell));
    } else {
      void playItemWithMode(next);
    }
  }, [heroIdx, itemsWithAudio, playItemWithMode, loopMode, sessionMode, sessionLoops, sessionTarget, bell]);

  const handlePrev = useCallback(() => {
    if (itemsWithAudio.length <= 1) return;
    const baseIdx = heroIdx >= 0 ? heroIdx : 0;
    const prev = itemsWithAudio[(baseIdx - 1 + itemsWithAudio.length) % itemsWithAudio.length];
    // A new job is starting — clear any pending rebuild that cycleLoop set while paused.
    shouldRebuildOnResumeRef.current = false;
    if (loopMode === "one" && sessionMode !== "until-stopped") {
      void nowPlaying.play(buildRepeatOneJob(prev, sessionMode, sessionLoops, sessionTarget, bell));
    } else {
      void playItemWithMode(prev);
    }
  }, [heroIdx, itemsWithAudio, playItemWithMode, loopMode, sessionMode, sessionLoops, sessionTarget, bell]);

  // ── tap a row: play the list from there (#829) ─────────────────────────────
  const playFrom = (m: Manifestation) => {
    // Nothing to play: the recording screen is where it gets recorded.
    if (!m.hasAudio) { router.navigate(`/library/${m.id}`); return; }
    // The row already audible is left alone, not started over.
    if (playingId === m.id && isPlaying) return;
    const isPaused = playingId === m.id && isStopped;
    if (isPaused) {
      // Mode still loading: resume directly since no session settings are available yet.
      if (loopMode === null) { if (!shouldRebuildOnResumeRef.current) nowPlaying.resume(); return; }
      // Route through the same handler as the play button: it checks job-type mismatches and
      // shouldRebuildOnResumeRef so a changed session setting is applied even on a row tap.
      handlePlayPause(); return;
    }
    if (sessionMode === "until-stopped") { shouldRebuildOnResumeRef.current = false; void playItemWithMode(m); return; }
    if (loopMode === null) return; // loop mode still loading from storage — wait for it
    const mode = loopMode;
    // Cancel any in-flight retarget: a row tap is a new play intent, not a continuation.
    if (retargetPendingRef.current !== 0) { retargetSeqRef.current++; retargetPendingRef.current = 0; }
    if (mode === "one") { shouldRebuildOnResumeRef.current = false; void nowPlaying.play(buildRepeatOneJob(m, sessionMode, sessionLoops, sessionTarget, bell)); }
    else {
      const at = itemsWithAudio.findIndex((x) => x.id === m.id);
      if (at < 0) return; // item no longer in list (concurrent library sync)
      shouldRebuildOnResumeRef.current = false;
      void nowPlaying.play(buildSessionJob(sessionMode, sessionLoops, sessionTarget, null, m.id));
    }
  };
  // Rows are memoised, so they reach the latest handler through a ref.
  const playFromRef = useRef(playFrom);
  playFromRef.current = playFrom;

  // ── drag-to-reorder ────────────────────────────────────────────────────────
  const allItemsRef = useRef(allItems);
  allItemsRef.current = allItems;

  const handleDragEnd = useCallback(({ order }: { order: (arr: Manifestation[]) => Manifestation[] }) => {
    isDraggingRef.current = false;
    const next = order(allItemsRef.current);
    const ids = next.map((m) => m.id);
    if (ids.join(",") === allItemsRef.current.map((m) => m.id).join(",")) return;
    setSavedOrder(ids);
    // Chain reset so it always sees the persisted order, even if the store write is async.
    void writeOrder(kv, ids).then(() => playAll.reset());
  }, []);

  const renderRow = useCallback((m: Manifestation, index: number, dragHandle?: ReactNode) => {
    const isRowPlaying = playingId === m.id;
    const isRowPaused = isRowPlaying && np.status === "stopped-mid";
    const moveUp = () => {
      if (index === 0) return;
      const next = reorder(allItemsRef.current, index, index - 1);
      const ids = next.map((x) => x.id);
      setSavedOrder(ids);
      void writeOrder(kv, ids).then(() => playAll.reset());
    };
    const moveDown = () => {
      if (index === allItemsRef.current.length - 1) return;
      const next = reorder(allItemsRef.current, index, index + 1);
      const ids = next.map((x) => x.id);
      setSavedOrder(ids);
      void writeOrder(kv, ids).then(() => playAll.reset());
    };
    return (
      <LibraryRow
        m={m}
        isPlaying={isRowPlaying}
        isPaused={isRowPaused}
        onPress={() => playFromRef.current(m)}
        onOpen={() => router.navigate(`/library/${m.id}`)}
        onMoveUp={moveUp}
        onMoveDown={moveDown}
        rowRef={(r) => { rowRefs.current.set(m.id, r); }}
        dragHandle={dragHandle}
      />
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playingId, np.status, router]);

  // ── swipe gesture ──────────────────────────────────────────────────────────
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
  const heroWatermark = (
    <Image
      source={require("../../assets/icon.png")}
      style={[s.watermark, scheme === "light" && s.watermarkLight]}
      resizeMode="contain"
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
  return (
    <View style={s.root}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: bgBase }]} />
      <View style={[s.tintLayer, { backgroundColor: bgTint }]} />

      <SafeAreaView style={s.safe} edges={["top", "left", "right"]}>
        {/* ── Pinned header + hero card (outside scroll) ──────────────── */}
        <View style={[s.pinnedSection, isCompactScreen && s.pinnedSectionCompact]}>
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

          {/* Pending saves banner */}
          {pending.failed > 0 ? (
            <View style={[s.pendingCard, { borderColor: tc.danger, backgroundColor: tc.nightRaised }]} testID="pending-save-banner" accessibilityLiveRegion="polite">
              <Text style={[s.pendingText, { color: tc.text }]}>
                {pending.failed === 1
                  ? "A paid recording could not be saved to your Library."
                  : `${pending.failed} paid recordings could not be saved to your Library.`}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Retry saving"
                testID="btn-retry-pending"
                disabled={pending.busy}
                onPress={() => void replayPendingSaves()}
              >
                <Text style={{ color: tc.accent, fontSize: 14, fontWeight: "600" }}>{pending.busy ? "Retrying…" : "Tap to retry"}</Text>
              </Pressable>
            </View>
          ) : null}

          {/* Hero card — pinned at top so it stays visible while playlist scrolls */}
          {(!ready || error || hero) ? (
            <View testID={hero ? "pinned-player" : undefined} style={s.heroWrap}>
              {heroWatermark}
              {!ready ? (
                <View style={[s.heroCard, { backgroundColor: heroBg, borderColor: tc.border }, isCompactScreen && s.heroCardCompact]} accessibilityLabel="Loading…">
                  <Text style={[s.heroEmpty, { color: tc.text }]}>Loading…</Text>
                </View>
              ) : error ? (
                <View style={[s.heroCard, { backgroundColor: heroBg, borderColor: tc.border }, isCompactScreen && s.heroCardCompact]} accessibilityLabel="Load error">
                  <Text style={[s.heroEmpty, { color: tc.text }]}>{error}</Text>
                  <Button label="Try again" onPress={reload} />
                </View>
              ) : hero ? (
              <View
                style={[s.heroCard, { backgroundColor: heroBg, borderColor: tc.border }, isCompactScreen && s.heroCardCompact]}
                accessibilityLabel={`Now playing: ${hero.title}`}
                {...swipePanDynamic.panHandlers}
              >
                {/* Title + Playback options */}
                <View style={s.heroTitleRow}>
                  <Text
                    testID="home-current-recording-title"
                    style={[s.heroTitle, { color: tc.text, fontFamily: "CormorantGaramond_700Bold", flex: 1 }]}
                    numberOfLines={isCompactScreen ? 1 : 2}
                  >
                    {hero.title}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Playback options"
                    style={s.openBtn}
                    onPress={() => setShowSheet(true)}
                  >
                    <Text style={[s.slidersGlyph, { color: tc.muted }]}>⊟</Text>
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

                {heroActive && (
                  <CurrentLinePanel
                    line={heroLineText}
                    railFill={progress}
                    phase={isPlaying ? "speaking" : "done"}
                    reducedMotion={reduceMotion}
                  />
                )}

                {/* Transport row: [loop] [prev] [play/pause] [next] [spacer] */}
                <View style={[s.transport, isCompactScreen && s.transportCompact]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={loopMode === null ? "Repeat: loading" : `Repeat: ${loopMode}`}
                    onPress={cycleLoop}
                    style={s.loopBtn}
                    hitSlop={12}
                    disabled={loopMode === null}
                  >
                    <View style={{ overflow: "visible", alignItems: "center" }}>
                      <Text testID="loop-glyph" style={[s.transportGlyph, loopMode === "all" || loopMode === "one" ? { color: tc.accent } : loopMode === null ? [{ color: tc.muted }, s.loopLoading] : [{ color: tc.muted }, s.loopOff]]}>↺</Text>
                      {loopMode === "one" && (
                        <Text testID="loop-one-badge" style={[s.loopOneBadge, { color: tc.accent }]}>1</Text>
                      )}
                    </View>
                  </Pressable>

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
                      style={[s.playBtn, { backgroundColor: tc.accent }, (!heroReady || loopMode === null) && !isPlaying && s.playBtnDisabled]}
                      onPress={handlePlayPause}
                      disabled={(!heroReady || loopMode === null) && !isPlaying && !isStopped}
                    >
                      <Text style={[s.playGlyph, { color: tc.accentInk }]}>{isPlaying ? "⏸" : "▶"}</Text>
                    </Pressable>
                  </View>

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

                  <View style={s.transportBtn} />
                </View>
              </View>
              ) : null}
            </View>
          ) : null}
        </View>

        {/* ── Scrollable playlist area ────────────────────────────────── */}
        <ScrollView
          ref={scrollRef}
          testID="playlist-scroll"
          style={s.playlistScroll}
          contentContainerStyle={[s.playlistContent, isCompactScreen && s.playlistContentCompact]}
          showsVerticalScrollIndicator={false}
          onScrollBeginDrag={() => { isDraggingRef.current = true; }}
          onScrollEndDrag={() => { isDraggingRef.current = false; }}
        >
          {/* Playlist — full Library rows with drag-to-reorder, tap-to-play and a chevron to open */}
          {allItems.length > 0 && (
            <View accessibilityRole="list">
              <SortableList
                items={allItems}
                renderRow={renderRow}
                gap={space.sm}
                onDragStart={() => { isDraggingRef.current = true; }}
                onDragEnd={handleDragEnd}
              />
            </View>
          )}

          {/* Empty state — rendered here (not pinned) so it doesn't consume viewport on small screens */}
          {ready && !error && allItems.length === 0 && (
            <View style={s.emptyState} accessible accessibilityLabel="No recordings yet. Create your first manifestation below.">
              <Text style={[s.heroEmpty, { color: tc.text, marginTop: 0 }]}>No recordings yet.</Text>
              <Text style={[s.heroSub, { color: tc.muted }]}>Create your first manifestation below.</Text>
            </View>
          )}
          {/* Processing state — items exist but none have audio yet; hero is null */}
          {ready && !error && !hero && allItems.length > 0 && (
            <Text style={[s.heroSub, { color: tc.muted, textAlign: "center", paddingVertical: space.xl }]}>
              Your recordings are still processing…
            </Text>
          )}

          {/* Neville quote — always below the list */}
          <Animated.View style={[s.quoteWrap, { opacity: fadeAnim }]}>
            <Text
              style={[s.quoteText, { color: tc.muted, fontFamily: scheme === "light" ? "serif" : undefined }]}
              numberOfLines={3}
              ellipsizeMode="tail"
            >
              &ldquo;{quote.text}&rdquo;
            </Text>
          </Animated.View>

          {/* CTA — always below the list */}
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

      {/* Playback options sheet */}
      <Modal
        visible={showSheet}
        transparent
        animationType="slide"
        onRequestClose={() => setShowSheet(false)}
      >
        <Pressable style={[ms.sheetOverlay, { backgroundColor: tc.overlay }]} onPress={() => setShowSheet(false)}>
          <Pressable style={[ms.sheet, { backgroundColor: tc.nightRaised, borderColor: tc.border }]} onPress={(e) => e.stopPropagation()}>
            <View style={[ms.sheetGrabber, { backgroundColor: tc.border }]} />
            <Text style={[ms.sheetTitle, { color: tc.text }]}>Playback options</Text>
            <Text style={{ color: tc.muted, fontSize: 14, lineHeight: 20, marginBottom: space.xs }}>Session length</Text>
            <View style={ms.optRow}>
              {(["loops", "time"] as const).map((m) => (
                <Pressable
                  key={m}
                  accessibilityRole="radio"
                  accessibilityLabel={m === "loops" ? "Loops" : "Time"}
                  accessibilityState={{ selected: m === "time" ? sessionMode !== "loops" : sessionMode === m }}
                  style={[ms.chip, { borderColor: tc.line }, (m === "time" ? sessionMode !== "loops" : sessionMode === m) && { borderColor: tc.violet, backgroundColor: tc.accentFaint }]}
                  onPress={() => {
                    if (m === "time" && sessionMode === "until-stopped") return;
                    if (m !== sessionMode) userChangedSessionRef.current = true;
                    setSessionMode(m);
                    void sessionStore.writeMode(m);
                    if (m === "loops") void sessionStore.writeTarget(sessionLoops);
                    else void sessionStore.writeTarget(sessionTarget);
                  }}
                >
                  <Text style={[ms.chipText, { color: tc.text }]}>{m === "loops" ? "Loops" : "Time"}</Text>
                </Pressable>
              ))}
            </View>
            {sessionMode === "loops" && (
              <View style={[ms.between, { marginTop: space.sm }]}>
                <Text style={{ color: tc.muted, fontSize: 14, lineHeight: 20 }}>Loops</Text>
                <View style={ms.optRow}>
                  <Pressable style={[ms.chip, { borderColor: tc.line }]} accessibilityLabel="Fewer loops" onPress={() => { const v = Math.max(1, sessionLoops - 1); if (v !== sessionLoops) userChangedSessionRef.current = true; setSessionLoops(v); void sessionStore.writeTarget(v); }}>
                    <Text style={[ms.chipText, { color: tc.text }]}>−</Text>
                  </Pressable>
                  <Text style={{ color: tc.text, fontSize: 15, lineHeight: 20 }}>{sessionLoops}</Text>
                  <Pressable style={[ms.chip, { borderColor: tc.line }]} accessibilityLabel="More loops" onPress={() => { const v = Math.min(MAX_LOOPS, sessionLoops + 1); if (v !== sessionLoops) userChangedSessionRef.current = true; setSessionLoops(v); void sessionStore.writeTarget(v); }}>
                    <Text style={[ms.chipText, { color: tc.text }]}>+</Text>
                  </Pressable>
                </View>
              </View>
            )}
            {sessionMode !== "loops" && (
              <View style={[ms.optRow, { marginTop: space.sm }]}>
                <Pressable
                  accessibilityRole="radio"
                  accessibilityLabel="Infinite playback"
                  accessibilityState={{ selected: sessionMode === "until-stopped" }}
                  style={[ms.chip, { borderColor: tc.line }, sessionMode === "until-stopped" && { borderColor: tc.violet, backgroundColor: tc.accentFaint }]}
                  onPress={() => {
                    if (sessionMode !== "until-stopped") userChangedSessionRef.current = true;
                    setSessionMode("until-stopped");
                    void sessionStore.writeMode("until-stopped");
                  }}
                >
                  <Text style={[ms.chipText, { color: tc.text }]}>∞</Text>
                </Pressable>
                {TIME_OPTIONS.map((t) => (
                  <Pressable
                    key={t}
                    accessibilityRole="radio"
                    accessibilityLabel={`${t} minutes`}
                    accessibilityState={{ selected: sessionMode === "time" && sessionTarget === t }}
                    style={[ms.chip, { borderColor: tc.line }, sessionMode === "time" && sessionTarget === t && { borderColor: tc.violet, backgroundColor: tc.accentFaint }]}
                    onPress={() => {
                      if (sessionMode !== "time" || t !== sessionTarget) userChangedSessionRef.current = true;
                      setSessionMode("time");
                      setSessionTarget(t);
                      void sessionStore.writeMode("time");
                      void sessionStore.writeTarget(t);
                    }}
                  >
                    <Text style={[ms.chipText, { color: tc.text }]}>{t}m</Text>
                  </Pressable>
                ))}
              </View>
            )}
            <View style={{ marginTop: space.md }}>
              <PlayOptions bell={{ value: bell, onChange: (v) => void setBell(v) }} disabled={false} />
            </View>
            <Pressable style={[ms.doneBtn, { borderColor: tc.border }]} onPress={() => setShowSheet(false)} accessibilityRole="button" accessibilityLabel="Done">
              <Text style={[ms.doneBtnText, { color: tc.text }]}>Done</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  tintLayer: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, opacity: 0.55, height: "55%" },
  safe: { flex: 1 },
  pinnedSection: { paddingHorizontal: space.xl, paddingTop: space.xl, gap: space.lg, flexShrink: 0 },
  pinnedSectionCompact: { paddingTop: space.sm, gap: space.sm },
  heroCardCompact: { padding: space.lg, gap: space.sm },
  playlistScroll: { flex: 1 },
  playlistContent: { paddingHorizontal: space.xl, paddingBottom: 40, paddingTop: space.lg, gap: space.lg },
  playlistContentCompact: { paddingTop: space.sm },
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
  slidersGlyph: { fontSize: 20 },
  heroEmpty: { fontSize: 18, fontWeight: "600", textAlign: "center", marginTop: space.lg },
  heroSub: { fontSize: 14, textAlign: "center" },
  emptyState: { paddingVertical: space.xl, alignItems: "center", gap: space.sm },
  progressTrack: { height: 3, borderRadius: 2, overflow: "hidden" },
  progressFill: { height: 3, borderRadius: 2 },
  transport: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: space.sm },
  transportCompact: { marginTop: 0 },
  transportBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  transportDim: { opacity: 0.3 },
  transportGlyph: { fontSize: 20 },
  loopBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  loopLoading: { opacity: 0.2 },
  loopOff: { opacity: 0.4 },
  loopOneBadge: { position: "absolute", bottom: -2, right: -4, fontSize: 9, fontWeight: "700" },
  playBtnWrap: { width: 72, height: 72, alignItems: "center", justifyContent: "center" },
  pulseRing: { position: "absolute", width: 72, height: 72, borderRadius: 36 },
  playBtn: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center" },
  playBtnDisabled: { opacity: 0.4 },
  playGlyph: { fontSize: 22 },
  pendingCard: { borderRadius: radius.md, borderWidth: 1, padding: space.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md },
  pendingText: { fontSize: 14, flex: 1 },
  quoteWrap: { height: QUOTE_WRAP_HEIGHT, paddingVertical: space.md, alignItems: "center", justifyContent: "center" },
  quoteText: { fontSize: 15, lineHeight: QUOTE_LINE_HEIGHT, textAlign: "center", fontStyle: "italic", paddingHorizontal: space.lg },
  cta: { borderRadius: 12, borderWidth: 1, paddingVertical: space.lg, alignItems: "center" },
  ctaText: { fontSize: 15, fontWeight: "600" },
});

const ms = StyleSheet.create({
  sheetOverlay: { flex: 1, justifyContent: "flex-end" },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: space.xl,
    paddingBottom: 40,
    gap: space.md,
    borderTopWidth: 1,
  },
  sheetGrabber: { width: 36, height: 4, borderRadius: 2, alignSelf: "center", marginBottom: space.sm },
  sheetTitle: { fontSize: 17, fontWeight: "600" },
  doneBtn: {
    marginTop: space.sm,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: "center",
  },
  doneBtnText: { fontSize: 15 },
  optRow: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md },
  chip: { borderWidth: 1, borderRadius: radius.sm, paddingVertical: 8, paddingHorizontal: space.md },
  chipText: { fontSize: 14 },
});
