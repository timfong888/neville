import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useFocusEffect, useRouter } from "expo-router";
import {
  AccessibilityInfo,
  Alert,
  Animated,
  PanResponder,
  Platform,
  Pressable,
  type PressableInstance,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { type Manifestation } from "@/lib/library/model";
import { playingItemId } from "@/lib/playingItemId";
import { displayTitle } from "@/lib/script";
import { setBell, useBell } from "../../src/player/bellStore";
import { MUSIC_ENABLED } from "../../src/player/musicStore";
import { nowPlaying, playAll, useNowPlaying } from "../../src/player/nowPlayingStore";
import { DEFAULT_SESSION_MODE, DEFAULT_TIME, MAX_LOOPS, TIME_OPTIONS, makeSessionStore, type SessionMode } from "../../src/player/sessionStore";
import { kv } from "../../src/seams/kv";
import { useLibrary } from "../../src/seams/useLibrary";
import { applyOrder, readOrder, reorder, writeOrder } from "../../src/player/playlistOrder";
import { Button } from "../../src/ui/Button";
import { PlayOptions } from "../../src/ui/PlayOptions";
import { Screen } from "../../src/ui/Screen";
import { colors, radius, space, type } from "../../src/theme";

const sessionStore = makeSessionStore(kv);

const itemMeta = (m: Manifestation) => `${m.lines.length} lines · ${m.hasAudio ? m.voiceName : "no recording"} · ${new Date(m.createdAt).toLocaleDateString()}`;

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduced);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
    return () => sub.remove();
  }, []);
  return reduced;
}

/** 10 px blue dot in the left gutter of the playing row. Pulses unless reduced motion is on; dims while paused. */
function PlayingDot({ paused }: { paused: boolean }) {
  const reducedMotion = useReducedMotion();
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (paused || reducedMotion) {
      Animated.timing(opacity, { toValue: paused ? 0.4 : 1, duration: 150, useNativeDriver: Platform.OS !== "web" }).start();
      return;
    }
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.35, duration: 900, useNativeDriver: Platform.OS !== "web" }),
        Animated.timing(opacity, { toValue: 1, duration: 900, useNativeDriver: Platform.OS !== "web" }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [paused, reducedMotion, opacity]);
  return <Animated.View accessible={false} style={[s.dot, !paused && !reducedMotion && s.dotGlow, { opacity }]} />;
}

/** Three-bar drag handle. Transparent hit area ensures the full handle region responds to touch. */
function DragHandle({ panHandlers }: { panHandlers: object }) {
  return (
    <View
      {...panHandlers}
      style={s.handle}
      accessibilityLabel="Drag to reorder"
      accessible={false}
    >
      <View style={s.bar} />
      <View style={s.bar} />
      <View style={s.bar} />
    </View>
  );
}

const ROW_HEIGHT = 72; // approximate row height in px; used for insertion-point calculation

// Everything saved on this device, in the user's chosen order. Playlists and account sync come in Phase 2.
export default function LibraryScreen() {
  const { lib, ready, error, reload } = useLibrary();
  const router = useRouter();
  const np = useNowPlaying();
  const bell = useBell();
  const [sessionMode, setSessionMode] = useState<SessionMode>(DEFAULT_SESSION_MODE);
  const [sessionLoops, setSessionLoops] = useState(3);
  const [sessionTarget, setSessionTarget] = useState(DEFAULT_TIME);
  const [savedOrder, setSavedOrder] = useState<string[]>([]);
  useFocusEffect(
    useCallback(() => {
      void sessionStore.readMode().then((m) => {
        setSessionMode(m);
        void sessionStore.readTarget(m).then((t) => {
          if (m === "loops") setSessionLoops(t);
          else if (m === "time") setSessionTarget(t);
        });
      });
      void readOrder(kv).then(setSavedOrder);
    }, []),
  );

  // Derive display order from library + persisted order
  const allItems = applyOrder(lib.manifestations, savedOrder);
  const items = allItems; // show all items; dragging reorders; link navigates
  const recordings = items.filter((m) => m.hasAudio);

  // Drag state
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [insertIndex, setInsertIndex] = useState<number | null>(null);
  const dragOffset = useRef(new Animated.Value(0)).current;
  const isDraggingRef = useRef(false);
  const startYRef = useRef(0);
  const latestDyRef = useRef(0);

  const makePanResponder = (index: number) =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        isDraggingRef.current = true;
        setDragIndex(index);
        setInsertIndex(index);
        dragOffset.setValue(0);
        startYRef.current = 0;
      },
      onPanResponderMove: (_, gesture) => {
        dragOffset.setValue(gesture.dy);
        latestDyRef.current = gesture.dy;
        const newInsert = Math.max(0, Math.min(items.length - 1, Math.round(index + gesture.dy / ROW_HEIGHT)));
        setInsertIndex(newInsert);
      },
      onPanResponderRelease: () => {
        const to = Math.max(0, Math.min(items.length - 1, Math.round(index + latestDyRef.current / ROW_HEIGHT)));
        isDraggingRef.current = false;
        setDragIndex(null);
        setInsertIndex(null);
        dragOffset.setValue(0);
        latestDyRef.current = 0;
        if (to !== index) {
          const next = reorder(items, index, to);
          const ids = next.map((m) => m.id);
          setSavedOrder(ids);
          void writeOrder(kv, ids).then(() => playAll.reset());
        }
      },
      onPanResponderTerminate: () => {
        isDraggingRef.current = false;
        setDragIndex(null);
        setInsertIndex(null);
        dragOffset.setValue(0);
        latestDyRef.current = 0;
      },
    });

  // The controller plays one thing at a time; this card shows it only when it is the Library loop.
  const now = np.id === "all" ? np : { ...np, status: "idle" as const, note: "" };
  // Copy the recordings ahead, and again when the Library changes, so Play all starts straight from the tap.
  const key = recordings.map((m) => `${m.id}:${m.updatedAt}`).join(",");
  // Play waits for the copies, so it starts inside the tap: on the web a wait after the tap loses its permission to play.
  const [copied, setCopied] = useState(false);
  // Any Library change drops the copies, whether or not the recordings' key changed.
  const [made, setMade] = useState(0);
  useEffect(() => playAll.subscribe(() => setMade((n) => n + 1)), []);
  useEffect(() => {
    if (!key) return;
    let live = true;
    setCopied(false);
    // A failed copy is tried again by the tap itself.
    const done = () => live && setCopied(true);
    playAll.prepare().then(done, done);
    return () => void (live = false);
  }, [key, made]);

  // Scroll the playing row into view (#204).
  const scrollRef = useRef<ScrollViewInstance>(null);
  const rowRefs = useRef(new Map<string, PressableInstance | null>());
  const playingId = playingItemId(np, items, (i) => playAll.idAtClipIndex(i));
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

  const playJob = {
    ...playAll.job,
    prepare: async () => {
      if (sessionMode === "until-stopped") {
        const p = await playAll.job.prepare();
        return p ? { ...p, music: MUSIC_ENABLED } : null;
      }
      if (sessionMode === "loops") {
        const p = await playAll.job.prepare();
        if (!p) return null;
        const allClips = Array.from({ length: sessionLoops }, () => p.clips).flat();
        const clips = allClips.length > 0 ? allClips.slice(0, -1) : allClips;
        const M = p.at(0).total; // recordings per pass
        const totalRec = sessionLoops * M;
        const at = (i: number) => {
          const k = Math.floor(i / 2); // 0-indexed recording across all loops
          return { title: p.at(k % M * 2).title, position: k + 1, total: totalRec };
        };
        return { clips, loop: false, music: MUSIC_ENABLED, at };
      }
      // time mode (issue 398): stop at the last recording whose cumulative time < limitSec.
      const p = await playAll.jobFixed(sessionTarget * 60).prepare();
      if (!p) return null;
      if (p.warn) {
        Alert.alert(
          "Recording longer than your time limit",
          "Your first recording is longer than your chosen time, so it will play in full.",
        );
      }
      return { ...p, music: MUSIC_ENABLED };
    },
  };
  const st = now.status;

  // AT-4: changing session mode during play takes effect at the next recording boundary.
  // Keep the latest playJob in a ref so the boundary effect always sees current settings.
  const playJobRef = useRef(playJob);
  playJobRef.current = playJob;
  const pendingReplanRef = useRef(false);
  const prevPositionRef = useRef(-1);
  // Mark a replan needed when settings change while a session is active.
  useEffect(() => {
    if (st === "playing" || st === "stopped-mid") {
      pendingReplanRef.current = true;
    }
  }, [sessionMode, sessionLoops, sessionTarget, st]);
  // Execute the pending replan at the next recording boundary.
  useEffect(() => {
    if (now.id !== "all") { prevPositionRef.current = -1; pendingReplanRef.current = false; return; }
    const pos = now.position;
    if (pos === prevPositionRef.current) return;
    const prev = prevPositionRef.current;
    prevPositionRef.current = pos;
    if (prev === -1) return; // first position set after session start — ignore
    if (!pendingReplanRef.current || st !== "playing") return;
    pendingReplanRef.current = false;
    void nowPlaying.play(playJobRef.current);
  }, [now.position, now.id, st]);

  return (
    <Screen
      title="My manifestations"
      scrollRef={scrollRef}
      onScrollBeginDrag={() => { isDraggingRef.current = true; }}
      onScrollEndDrag={() => { isDraggingRef.current = false; }}
    >
      <Text style={type.muted}>Everything you have saved, newest first. Drag ☰ to reorder. Saved on this device only.</Text>
      {recordings.length > 0 ? (
        <View style={s.card}>
          {st === "idle" ? (
            <>
              <Button
                kind="primary"
                label={copied ? (sessionMode === "until-stopped" ? "Play all on loop" : sessionMode === "loops" ? `Play all · ${sessionLoops} loops` : `Play all · ${sessionTarget} min`) : "Preparing playlist…"}
                disabled={!copied}
                onPress={() => void nowPlaying.play(playJob)}
              />
              {now.note ? <Text style={type.muted}>{now.note}</Text> : <Text style={type.muted}>Plays every recording in the order shown, and starts again after the last.</Text>}
            </>
          ) : st === "preparing" ? (
            <Text style={type.body} accessibilityLiveRegion="polite">Getting your playlist ready…</Text>
          ) : (
            <>
              <Text style={type.body} accessibilityLiveRegion="polite">
                {now.title}{now.total > 0 ? ` · ${now.position} of ${now.total}` : ""}
              </Text>
              {!now.loop && now.total > 0 && now.position === now.total ? (
                <Text style={type.muted}>Stops after this one</Text>
              ) : null}
              <View style={s.row}>
                {st === "stopped-mid" ? (
                  <>
                    <Button kind="primary" label="Resume" onPress={() => nowPlaying.resume()} />
                    <Button label="Start over" onPress={() => nowPlaying.stop()} />
                  </>
                ) : (
                  <Button label="Stop" onPress={() => nowPlaying.pause()} />
                )}
              </View>
            </>
          )}
          {st !== "preparing" && (
            <>
              <View>
                <Text style={type.muted}>Session length</Text>
                <View style={s.optRow}>
                  {(["until-stopped", "loops", "time"] as const).map((m) => (
                    <Pressable
                      key={m}
                      accessibilityRole="radio"
                      accessibilityLabel={m === "until-stopped" ? "Until stopped" : m === "loops" ? "Loops" : "Time"}
                      accessibilityState={{ selected: sessionMode === m }}
                      style={[s.chip, sessionMode === m && s.chipOn]}
                      onPress={() => {
                        setSessionMode(m);
                        void sessionStore.writeMode(m);
                        // Write the new mode's current in-memory target so readTarget(m) on the
                        // next launch returns a value that is valid for m, not a stale value from
                        // the previous mode (loops and time share one key).
                        if (m === "loops") void sessionStore.writeTarget(sessionLoops);
                        else if (m === "time") void sessionStore.writeTarget(sessionTarget);
                      }}
                    >
                      <Text style={s.chipText}>{m === "until-stopped" ? "Until stopped" : m === "loops" ? "Loops" : "Time"}</Text>
                    </Pressable>
                  ))}
                </View>
                {sessionMode === "loops" && (
                  <View style={s.between}>
                    <Text style={type.muted}>Number of loops</Text>
                    <View style={s.optRow}>
                      <Pressable style={s.chip} accessibilityLabel="Fewer loops" onPress={() => { const v = Math.max(1, sessionLoops - 1); setSessionLoops(v); void sessionStore.writeTarget(v); }}>
                        <Text style={s.chipText}>−</Text>
                      </Pressable>
                      <Text style={type.body}>{sessionLoops}</Text>
                      <Pressable style={s.chip} accessibilityLabel="More loops" onPress={() => { const v = Math.min(MAX_LOOPS, sessionLoops + 1); setSessionLoops(v); void sessionStore.writeTarget(v); }}>
                        <Text style={s.chipText}>+</Text>
                      </Pressable>
                    </View>
                  </View>
                )}
                {sessionMode === "time" && (
                  <View style={s.optRow}>
                    {TIME_OPTIONS.map((t) => (
                      <Pressable
                        key={t}
                        accessibilityRole="radio"
                        accessibilityLabel={`${t} minutes`}
                        accessibilityState={{ selected: sessionTarget === t }}
                        style={[s.chip, sessionTarget === t && s.chipOn]}
                        onPress={() => { setSessionTarget(t); void sessionStore.writeTarget(t); }}
                      >
                        <Text style={s.chipText}>{t}m</Text>
                      </Pressable>
                    ))}
                  </View>
                )}
              </View>
              <PlayOptions bell={{ value: bell, onChange: (v) => void setBell(v) }} disabled={false} />
            </>
          )}
        </View>
      ) : null}
      {!ready ? null : error ? (
        <View style={s.card}>
          <Text style={type.body}>{error}</Text>
          <Button label="Try again" onPress={reload} />
        </View>
      ) : items.length === 0 ? (
        <View style={s.card}>
          <Text style={type.body}>Nothing saved yet.</Text>
          <Text style={type.muted}>Make a manifestation, then save it.</Text>
          <Button kind="primary" label="Create one" onPress={() => router.push("/create")} />
        </View>
      ) : (
        <View accessibilityRole="list" style={s.list}>
          {items.map((m, index) => {
            const isPlaying = playingId === m.id;
            const isPaused = isPlaying && np.status === "stopped-mid";
            const isDragged = dragIndex === index;
            const isInsertTarget = insertIndex !== null && dragIndex !== null && insertIndex === index && dragIndex !== index;

            const panResponder = makePanResponder(index);

            const moveUp = () => {
              if (index === 0) return;
              const next = reorder(items, index, index - 1);
              const ids = next.map((m) => m.id);
              setSavedOrder(ids);
              void writeOrder(kv, ids).then(() => playAll.reset());
            };
            const moveDown = () => {
              if (index === items.length - 1) return;
              const next = reorder(items, index, index + 1);
              const ids = next.map((m) => m.id);
              setSavedOrder(ids);
              void writeOrder(kv, ids).then(() => playAll.reset());
            };

            return (
              <View key={m.id} style={[s.rowWrap, isInsertTarget && s.insertTarget]}>
                {isDragged ? (
                  <Animated.View
                    style={[
                      s.row,
                      s.rowLifted,
                      { transform: [{ translateY: dragOffset }] },
                    ]}
                  >
                    <View style={s.rowInner}>
                      <View style={s.dotSlot}>
                        {isPlaying && <PlayingDot paused={isPaused} />}
                      </View>
                      <View style={s.rowText}>
                        <Text style={type.body}>{displayTitle(m.title)}</Text>
                        <Text style={type.muted}>{itemMeta(m)}</Text>
                      </View>
                      <DragHandle panHandlers={panResponder.panHandlers} />
                    </View>
                  </Animated.View>
                ) : (
                  <Link href={`/library/${m.id}`} asChild>
                    <Pressable
                      ref={(r) => { rowRefs.current.set(m.id, r); }}
                      accessibilityRole="link"
                      accessibilityLabel={isPlaying ? `${displayTitle(m.title)}, Playing` : displayTitle(m.title)}
                      accessibilityState={{ selected: isPlaying }}
                      accessibilityActions={[
                        { name: "moveUp", label: "Move up" },
                        { name: "moveDown", label: "Move down" },
                      ]}
                      onAccessibilityAction={(e) => {
                        if (e.nativeEvent.actionName === "moveUp") moveUp();
                        else if (e.nativeEvent.actionName === "moveDown") moveDown();
                      }}
                      style={[s.row, isPlaying && s.rowPlaying]}
                    >
                      <View style={s.rowInner}>
                        <View style={s.dotSlot}>
                          {isPlaying && <PlayingDot paused={isPaused} />}
                        </View>
                        <View style={s.rowText}>
                          <Text style={type.body}>{displayTitle(m.title)}</Text>
                          <Text style={type.muted}>{itemMeta(m)}</Text>
                        </View>
                        <DragHandle panHandlers={panResponder.panHandlers} />
                      </View>
                    </Pressable>
                  </Link>
                )}
              </View>
            );
          })}
        </View>
      )}
    </Screen>
  );
}

const s = StyleSheet.create({
  list: { gap: space.sm },
  card: { gap: space.md, padding: space.lg, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, backgroundColor: colors.card },
  rowWrap: { borderRadius: radius.md },
  row: { padding: space.md, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, backgroundColor: colors.card },
  // Accent outline + low-alpha tint; white text contrast on this bg is well above 4.5:1 (#204).
  rowPlaying: { borderColor: colors.accent, backgroundColor: "rgba(16, 93, 251, 0.12)" },
  rowLifted: { borderColor: colors.accent, opacity: 0.85, elevation: 8, shadowColor: "#000", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 8 },
  insertTarget: { borderTopWidth: 2, borderTopColor: colors.accent },
  rowInner: { flexDirection: "row", alignItems: "center" },
  dotSlot: { width: 20, paddingTop: 0, alignItems: "center" },
  rowText: { flex: 1, gap: 2 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
  dotGlow: { shadowColor: colors.accent, shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0.9, shadowRadius: 6, elevation: 4 },
  handle: { width: 36, height: 36, alignItems: "center", justifyContent: "center", gap: 4, padding: 8 },
  bar: { width: 16, height: 2, borderRadius: 1, backgroundColor: colors.muted },
  optRow: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, marginTop: space.xs },
  between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md, marginTop: space.xs },
  chip: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, paddingVertical: 8, paddingHorizontal: space.md },
  chipOn: { borderColor: colors.accent, backgroundColor: colors.card },
  chipText: { color: colors.text, fontSize: 14 },
});
