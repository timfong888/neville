import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "expo-router";
import {
  Alert,
  Animated,
  Modal,
  Pressable,
  type PressableInstance,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { type Manifestation } from "@/lib/library/model";
import { playingItemId } from "@/lib/playingItemId";
import { setBell, useBell } from "../../../src/player/bellStore";
import { MUSIC_ENABLED } from "../../../src/player/musicStore";
import { nowPlaying, playAll, useNowPlaying } from "../../../src/player/nowPlayingStore";
import { DEFAULT_SESSION_MODE, DEFAULT_TIME, MAX_LOOPS, TIME_OPTIONS, makeSessionStore, type SessionMode } from "../../../src/player/sessionStore";
import { kv } from "../../../src/seams/kv";
import { useLibrary } from "../../../src/seams/useLibrary";
import { applyOrder, readOrder, reorder, writeOrder } from "../../../src/player/playlistOrder";
import { computeDropTarget, ROW_HEIGHT } from "../../../src/player/releaseReorder";
import { Button } from "../../../src/ui/Button";
import { PlayOptions } from "../../../src/ui/PlayOptions";
import { Screen } from "../../../src/ui/Screen";
import { radius, space } from "../../../src/theme";
import { useTheme, type ThemeColors } from "../../../src/appearanceContext";
import { LibraryRow } from "../../../src/ui/LibraryRow";

const sessionStore = makeSessionStore(kv);

// Everything saved on this device, in the user's chosen order. Playlists and account sync come in Phase 2.
export default function LibraryScreen() {
  const { colors, type } = useTheme();
  const s = makeLibraryStyles(colors);
  const { lib, ready, error, reload } = useLibrary();
  const router = useRouter();
  const np = useNowPlaying();
  const bell = useBell();
  const [sessionMode, setSessionMode] = useState<SessionMode>(DEFAULT_SESSION_MODE);
  const [sessionLoops, setSessionLoops] = useState(3);
  const [sessionTarget, setSessionTarget] = useState(DEFAULT_TIME);
  const [savedOrder, setSavedOrder] = useState<string[]>([]);
  const [showSheet, setShowSheet] = useState(false);
  useEffect(() => {
    void sessionStore.readMode().then((m) => {
      setSessionMode(m);
      void sessionStore.readTarget(m).then((t) => {
        if (m === "loops") setSessionLoops(t);
        else if (m === "time") setSessionTarget(t);
      });
    });
    void readOrder(kv).then(setSavedOrder);
  }, []);

  // Derive display order from library + persisted order
  const allItems = applyOrder(lib.manifestations, savedOrder);
  const items = allItems; // show all items; dragging reorders; link navigates
  const recordings = items.filter((m) => m.hasAudio);

  // Drag state
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [insertIndex, setInsertIndex] = useState<number | null>(null);
  const dragOffset = useRef(new Animated.Value(0)).current;
  const isDraggingRef = useRef(false);

  // itemsRef lets gesture callbacks always see the latest items without being recreated.
  const itemsRef = useRef(items);
  itemsRef.current = items;

  // Stable gesture callbacks — created once; use refs to access current values.
  // LibraryRow creates the PanResponder internally (once per row, via useRef) and
  // calls these callbacks. Keeping them stable prevents the PanResponder from being
  // recreated on every render, which would disrupt an in-flight drag gesture.
  const handleDragGrant = useCallback((index: number) => {
    isDraggingRef.current = true;
    setDragIndex(index);
    setInsertIndex(index);
    dragOffset.setValue(0);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleDragMove = useCallback((dy: number, index: number) => {
    dragOffset.setValue(dy);
    const len = itemsRef.current.length;
    const newInsert = Math.max(0, Math.min(len - 1, Math.round(index + dy / ROW_HEIGHT)));
    setInsertIndex(newInsert);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleDragRelease = useCallback((latestDy: number, index: number) => {
    const len = itemsRef.current.length;
    const to = computeDropTarget(index, latestDy, len);
    isDraggingRef.current = false;
    setDragIndex(null);
    setInsertIndex(null);
    dragOffset.setValue(0);
    if (to !== index) {
      const next = reorder(itemsRef.current, index, to);
      const ids = next.map((m) => m.id);
      setSavedOrder(ids);
      void writeOrder(kv, ids).then(() => playAll.reset());
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleDragTerminate = useCallback(() => {
    isDraggingRef.current = false;
    setDragIndex(null);
    setInsertIndex(null);
    dragOffset.setValue(0);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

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
  return (
    <Screen
      title="My manifestations"
      scrollRef={scrollRef}
      onScrollBeginDrag={() => { isDraggingRef.current = true; }}
      onScrollEndDrag={() => { isDraggingRef.current = false; }}
    >
      <Text style={type.muted}>Everything you have saved, newest first. Drag ☰ to reorder. Saved on this device only.</Text>
      {recordings.length > 0 ? (
        <View style={s.playCard} testID="play-all-card">
          <View style={s.playCardRow}>
            <View style={s.playMain}>
              {st === "idle" ? (
                <Pressable
                  style={s.playBtn}
                  accessibilityRole="button"
                  accessibilityLabel={copied ? "Play all" : "Preparing playlist"}
                  disabled={!copied}
                  onPress={() => void nowPlaying.play(playJob)}
                  testID="play-all-btn"
                >
                  <Text style={s.playGlyph}>▶</Text>
                </Pressable>
              ) : st === "preparing" ? (
                <View style={s.playBtn}>
                  <Text style={s.playGlyph} accessibilityLiveRegion="polite">…</Text>
                </View>
              ) : (
                <Pressable
                  style={[s.playBtn, s.stopBtn]}
                  accessibilityRole="button"
                  accessibilityLabel={st === "stopped-mid" ? "Resume" : "Stop"}
                  onPress={() => st === "stopped-mid" ? nowPlaying.resume() : nowPlaying.pause()}
                >
                  <Text style={s.stopGlyph}>{st === "stopped-mid" ? "▶" : "■"}</Text>
                </Pressable>
              )}
              <View style={s.playInfo}>
                <Text style={s.playTitle} numberOfLines={1}>
                  {st === "playing" || st === "stopped-mid"
                    ? (now.title || "Playing…")
                    : sessionMode === "until-stopped" ? "Play all · loop"
                    : sessionMode === "loops" ? `Play all · ${sessionLoops}×`
                    : `Play all · ${sessionTarget} min`}
                </Text>
                <Text style={s.playMeta} numberOfLines={1}>
                  {st === "playing" && now.total > 0
                    ? `${now.position} of ${now.total}`
                    : `${recordings.length} recordings`}
                </Text>
              </View>
            </View>
            <Pressable
              style={s.slidersBtn}
              accessibilityRole="button"
              accessibilityLabel="Playback options"
              onPress={() => setShowSheet(true)}
              testID="sliders-btn"
            >
              <Text style={s.slidersGlyph}>⊟</Text>
            </Pressable>
          </View>
          {st === "stopped-mid" && (
            <Pressable
              style={s.startOverBtn}
              accessibilityRole="button"
              accessibilityLabel="Start over"
              onPress={() => nowPlaying.stop()}
            >
              <Text style={s.startOverText}>Start over</Text>
            </Pressable>
          )}
        </View>
      ) : null}

      <Modal
        visible={showSheet}
        transparent
        animationType="slide"
        onRequestClose={() => setShowSheet(false)}
      >
        <Pressable style={s.sheetOverlay} onPress={() => setShowSheet(false)}>
          <Pressable style={s.sheet} onPress={() => {/* absorb taps */}}>
            <View style={s.sheetGrabber} />
            <Text style={s.sheetTitle}>Playback options</Text>
            <Text style={[type.muted, { marginBottom: space.xs }]}>Session length</Text>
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
                    if (m === "loops") void sessionStore.writeTarget(sessionLoops);
                    else if (m === "time") void sessionStore.writeTarget(sessionTarget);
                  }}
                >
                  <Text style={s.chipText}>{m === "until-stopped" ? "Until stopped" : m === "loops" ? "Loops" : "Time"}</Text>
                </Pressable>
              ))}
            </View>
            {sessionMode === "loops" && (
              <View style={[s.between, { marginTop: space.sm }]}>
                <Text style={type.muted}>Loops</Text>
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
              <View style={[s.optRow, { marginTop: space.sm }]}>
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
            <View style={{ marginTop: space.md }}>
              <PlayOptions bell={{ value: bell, onChange: (v) => void setBell(v) }} disabled={false} />
            </View>
            <Pressable style={s.doneBtn} onPress={() => setShowSheet(false)} accessibilityRole="button" accessibilityLabel="Done">
              <Text style={s.doneBtnText}>Done</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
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
              <LibraryRow
                key={m.id}
                m={m}
                isDragged={isDragged}
                isPlaying={isPlaying}
                isPaused={isPaused}
                isInsertTarget={isInsertTarget}
                dragOffset={dragOffset}
                index={index}
                onDragGrant={handleDragGrant}
                onDragMove={handleDragMove}
                onDragRelease={handleDragRelease}
                onDragTerminate={handleDragTerminate}
                onPress={() => router.navigate(`/library/${m.id}`)}
                onMoveUp={moveUp}
                onMoveDown={moveDown}
                rowRef={(r) => { rowRefs.current.set(m.id, r); }}
              />
            );
          })}
        </View>
      )}
    </Screen>
  );
}

function makeLibraryStyles(colors: ThemeColors) {
  return StyleSheet.create({
    list: { gap: space.sm },
    playCard: {
      borderRadius: radius.md,
      backgroundColor: colors.nightRaised,
      borderWidth: 1,
      borderColor: colors.violet,
      padding: space.md,
      gap: space.sm,
    },
    playCardRow: { flexDirection: "row" as const, alignItems: "center" as const, gap: space.sm },
    playMain: { flex: 1, flexDirection: "row" as const, alignItems: "center" as const, gap: space.md },
    playBtn: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: colors.violet,
      alignItems: "center" as const,
      justifyContent: "center" as const,
    },
    stopBtn: { backgroundColor: colors.nightRaised, borderWidth: 1, borderColor: colors.violet },
    playGlyph: { color: colors.accentInk, fontSize: 16 },
    stopGlyph: { color: colors.text, fontSize: 16 },
    playInfo: { flex: 1 },
    playTitle: { color: colors.text, fontSize: 15, fontWeight: "600" as const },
    playMeta: { color: colors.muted, fontSize: 12 },
    slidersBtn: { width: 36, height: 36, alignItems: "center" as const, justifyContent: "center" as const },
    slidersGlyph: { color: colors.muted, fontSize: 20 },
    startOverBtn: { paddingVertical: space.xs, alignItems: "center" as const },
    startOverText: { color: colors.muted, fontSize: 13 },
    sheetOverlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: "flex-end" as const },
    sheet: {
      backgroundColor: colors.nightRaised,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      padding: space.xl,
      paddingBottom: 40,
      gap: space.md,
      borderTopWidth: 1,
      borderColor: colors.border,
    },
    sheetGrabber: { width: 36, height: 4, borderRadius: 2, backgroundColor: colors.border, alignSelf: "center" as const, marginBottom: space.sm },
    sheetTitle: { color: colors.text, fontSize: 17, fontWeight: "600" as const },
    doneBtn: {
      marginTop: space.sm,
      paddingVertical: space.sm,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: "center" as const,
    },
    doneBtnText: { color: colors.text, fontSize: 15 },
    optRow: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: space.sm },
    between: { flexDirection: "row" as const, alignItems: "center" as const, justifyContent: "space-between" as const, gap: space.md },
    chip: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, paddingVertical: 8, paddingHorizontal: space.md },
    chipOn: { borderColor: colors.violet, backgroundColor: colors.accentFaint },
    chipText: { color: colors.text, fontSize: 14 },
    card: { borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.nightRaised, padding: space.xl, gap: space.md, alignItems: "center" as const },
  });
}
