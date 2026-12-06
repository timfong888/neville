import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "expo-router";
import {
  Alert,
  Modal,
  Platform,
  Pressable,
  type PressableInstance,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Sortable from "react-native-sortables";
import { type Manifestation } from "@/lib/library/model";
import { playingItemId } from "@/lib/playingItemId";
import { setBell, useBell } from "../../../src/player/bellStore";
import { MUSIC_ENABLED } from "../../../src/player/musicStore";
import { nowPlaying, playAll, useNowPlaying } from "../../../src/player/nowPlayingStore";
import { DEFAULT_SESSION_MODE, DEFAULT_TIME, MAX_LOOPS, TIME_OPTIONS, makeSessionStore, type SessionMode } from "../../../src/player/sessionStore";
import { kv } from "../../../src/seams/kv";
import { useLibrary } from "../../../src/seams/useLibrary";
import { applyOrder, readOrder, reorder, writeOrder } from "../../../src/player/playlistOrder";
import { Button } from "../../../src/ui/Button";
import { DragHandle } from "../../../src/ui/DragHandle";
import { PlayOptions } from "../../../src/ui/PlayOptions";
import { Screen } from "../../../src/ui/Screen";
import { colors, radius, space, type } from "../../../src/theme";
import { lt } from "../../../src/ui/libraryTokens";
import { LibraryRow } from "../../../src/ui/LibraryRow";

const sessionStore = makeSessionStore(kv);
const IS_WEB = Platform.OS === "web";

export default function LibraryScreen() {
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

  const allItems = applyOrder(lib.manifestations, savedOrder);
  const items = allItems;
  const recordings = items.filter((m) => m.hasAudio);

  const isDraggingRef = useRef(false);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const handleDragStart = useCallback(() => {
    isDraggingRef.current = true;
  }, []);

  const handleDragEnd = useCallback(({ order }: { order: (arr: Manifestation[]) => Manifestation[] }) => {
    isDraggingRef.current = false;
    const next = order(itemsRef.current);
    const ids = next.map((m) => m.id);
    const currentIds = itemsRef.current.map((m) => m.id);
    if (ids.join(",") === currentIds.join(",")) return;
    setSavedOrder(ids);
    void writeOrder(kv, ids).then(() => playAll.reset());
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const now = np.id === "all" ? np : { ...np, status: "idle" as const, note: "" };
  const key = recordings.map((m) => `${m.id}:${m.updatedAt}`).join(",");
  const [copied, setCopied] = useState(false);
  const [made, setMade] = useState(0);
  useEffect(() => playAll.subscribe(() => setMade((n) => n + 1)), []);
  useEffect(() => {
    if (!key) return;
    let live = true;
    setCopied(false);
    const done = () => live && setCopied(true);
    playAll.prepare().then(done, done);
    return () => void (live = false);
  }, [key, made]);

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
        const M = p.at(0).total;
        const totalRec = sessionLoops * M;
        const at = (i: number) => {
          const k = Math.floor(i / 2);
          return { title: p.at(k % M * 2).title, position: k + 1, total: totalRec };
        };
        return { clips, loop: false, music: MUSIC_ENABLED, at };
      }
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

  const renderRow = (m: Manifestation, index: number, dragHandle?: ReactNode) => {
    const isPlaying = playingId === m.id;
    const isPaused = isPlaying && np.status === "stopped-mid";
    const moveUp = () => {
      if (index === 0) return;
      const next = reorder(items, index, index - 1);
      const ids = next.map((x) => x.id);
      setSavedOrder(ids);
      void writeOrder(kv, ids).then(() => playAll.reset());
    };
    const moveDown = () => {
      if (index === items.length - 1) return;
      const next = reorder(items, index, index + 1);
      const ids = next.map((x) => x.id);
      setSavedOrder(ids);
      void writeOrder(kv, ids).then(() => playAll.reset());
    };
    return (
      <LibraryRow
        m={m}
        isPlaying={isPlaying}
        isPaused={isPaused}
        onPress={() => router.navigate(`/library/${m.id}`)}
        onMoveUp={moveUp}
        onMoveDown={moveDown}
        rowRef={(r) => { rowRefs.current.set(m.id, r); }}
        dragHandle={dragHandle}
      />
    );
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
                  <Text style={s.playGlyph}>{st === "stopped-mid" ? "▶" : "■"}</Text>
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
          {IS_WEB ? (
            items.map((m, index) => (
              <View key={m.id}>{renderRow(m, index)}</View>
            ))
          ) : (
            <Sortable.Flex
              customHandle
              showDropIndicator
              dropIndicatorStyle={{ height: 2, borderStyle: "solid", borderRadius: 0 }}
              flexDirection="column"
              alignItems="stretch"
              gap={space.sm}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
            >
              {items.map((m, index) => (
                <View key={m.id}>{renderRow(m, index, <Sortable.Handle><DragHandle /></Sortable.Handle>)}</View>
              ))}
            </Sortable.Flex>
          )}
        </View>
      )}
    </Screen>
  );
}

const s = StyleSheet.create({
  list: { gap: space.sm },
  // Play-all card
  playCard: {
    borderRadius: radius.md,
    backgroundColor: lt.nightRaised,
    borderWidth: 1,
    borderColor: lt.violet,
    padding: space.md,
    gap: space.sm,
  },
  playCardRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  playMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.md },
  playBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: lt.violet,
    alignItems: "center",
    justifyContent: "center",
  },
  stopBtn: { backgroundColor: lt.nightRaised, borderWidth: 1, borderColor: lt.violet },
  playGlyph: { color: lt.text, fontSize: 16 },
  playInfo: { flex: 1 },
  playTitle: { color: lt.text, fontSize: 15, fontWeight: "600" },
  playMeta: { color: lt.muted, fontSize: 12 },
  slidersBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  slidersGlyph: { color: lt.muted, fontSize: 20 },
  startOverBtn: { paddingVertical: space.xs, alignItems: "center" },
  startOverText: { color: lt.muted, fontSize: 13 },
  // Session sheet
  sheetOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "flex-end" },
  sheet: {
    backgroundColor: lt.nightRaised,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: space.xl,
    paddingBottom: 40,
    gap: space.md,
    borderTopWidth: 1,
    borderColor: lt.border,
  },
  sheetGrabber: { width: 36, height: 4, borderRadius: 2, backgroundColor: lt.border, alignSelf: "center", marginBottom: space.sm },
  sheetTitle: { color: lt.text, fontSize: 17, fontWeight: "600" },
  doneBtn: {
    marginTop: space.sm,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: lt.border,
    alignItems: "center",
  },
  doneBtnText: { color: lt.text, fontSize: 15 },
  optRow: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md },
  chip: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, paddingVertical: 8, paddingHorizontal: space.md },
  chipOn: { borderColor: lt.violet, backgroundColor: "rgba(124,92,252,0.15)" },
  chipText: { color: colors.text, fontSize: 14 },
  card: { borderRadius: radius.md, borderWidth: 1, borderColor: lt.border, backgroundColor: lt.nightRaised, padding: space.xl, gap: space.md, alignItems: "center" as const },
});
