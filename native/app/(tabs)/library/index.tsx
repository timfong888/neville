import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "expo-router";
import {
  Alert,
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
              <View style={s.buttonRow}>
                {st === "stopped-mid" ? (
                  <>
                    <Button kind="primary" label="Resume" onPress={() => nowPlaying.resume()} />
                    <Button label="Start over" onPress={() => nowPlaying.stop()} />
                  </>
                ) : (
                  <Button label="Stop" onPress={() => nowPlaying.pause()} />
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
          {IS_WEB ? (
            items.map((m) => {
              const isPlaying = playingId === m.id;
              const isPaused = isPlaying && np.status === "stopped-mid";
              const moveUp = () => {
                if (items.indexOf(m) === 0) return;
                const idx = items.indexOf(m);
                const next = reorder(items, idx, idx - 1);
                const ids = next.map((x) => x.id);
                setSavedOrder(ids);
                void writeOrder(kv, ids).then(() => playAll.reset());
              };
              const moveDown = () => {
                const idx = items.indexOf(m);
                if (idx === items.length - 1) return;
                const next = reorder(items, idx, idx + 1);
                const ids = next.map((x) => x.id);
                setSavedOrder(ids);
                void writeOrder(kv, ids).then(() => playAll.reset());
              };
              return (
                <LibraryRow
                  key={m.id}
                  m={m}
                  isPlaying={isPlaying}
                  isPaused={isPaused}
                  onPress={() => router.navigate(`/library/${m.id}`)}
                  onMoveUp={moveUp}
                  onMoveDown={moveDown}
                  rowRef={(r) => { rowRefs.current.set(m.id, r); }}
                />
              );
            })
          ) : (
            <Sortable.Flex
              customHandle
              showDropIndicator
              dropIndicatorStyle={{ height: 2, borderStyle: "solid", borderRadius: 0 }}
              style={s.sortableList}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
            >
              {items.map((m, index) => {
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
                  <View key={m.id}>
                    <LibraryRow
                      m={m}
                      isPlaying={isPlaying}
                      isPaused={isPaused}
                      onPress={() => router.navigate(`/library/${m.id}`)}
                      onMoveUp={moveUp}
                      onMoveDown={moveDown}
                      rowRef={(r) => { rowRefs.current.set(m.id, r); }}
                      dragHandle={
                        <Sortable.Handle>
                          <DragHandle />
                        </Sortable.Handle>
                      }
                    />
                  </View>
                );
              })}
            </Sortable.Flex>
          )}
        </View>
      )}
    </Screen>
  );
}

const s = StyleSheet.create({
  list: { gap: space.sm },
  sortableList: { gap: space.sm },
  card: { gap: space.md, padding: space.lg, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, backgroundColor: colors.card },
  buttonRow: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  optRow: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, marginTop: space.xs },
  between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md, marginTop: space.xs },
  chip: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, paddingVertical: 8, paddingHorizontal: space.md },
  chipOn: { borderColor: colors.accent, backgroundColor: colors.card },
  chipText: { color: colors.text, fontSize: 14 },
});
