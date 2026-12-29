import { Animated, type PanResponderInstance, Pressable, StyleSheet, Text, View } from "react-native";
import type { Manifestation } from "@/lib/library/model";
import type { LoopMode } from "../player/loop";
import { space } from "../theme";
import { useTheme } from "../appearanceContext";
import { CurrentLinePanel } from "./CurrentLinePanel";
import { TransportIcon } from "./TransportIcon";

type Props = {
  /** The recording on the Player. */
  recording: Pick<Manifestation, "title">;
  playing?: boolean;
  paused?: boolean;
  /** 0–1 through the current clip. */
  progress?: number;
  /** The script line to show; without one the Script Viewer holds its height with a placeholder. */
  line?: string;
  loopMode: LoopMode | null;
  /** False while audio or the repeat mode is still loading. */
  ready: boolean;
  /** False with fewer than two recordings. */
  canNav: boolean;
  /** Small screens: keep the title to one line. */
  compact?: boolean;
  reduceMotion?: boolean;
  /** The glow ring behind the play button, animated by the screen. */
  glow: { scale: Animated.Value | number; opacity: Animated.Value | number };
  panHandlers?: PanResponderInstance["panHandlers"];
  onOptions?: () => void;
  onLoop?: () => void;
  onPrev?: () => void;
  onPlayPause?: () => void;
  onNext?: () => void;
};

export function Player({ recording, playing, paused, progress = 0, line, loopMode, ready, canNav, compact, reduceMotion, glow, panHandlers, onOptions, onLoop, onPrev, onPlayPause, onNext }: Props) {
  const { colors } = useTheme();
  const looping = loopMode === "all" || loopMode === "one";
  return (
    <View
      style={[playerCard, { backgroundColor: colors.heroBg, borderColor: colors.border }]}
      accessibilityLabel={`Now playing: ${recording.title}`}
      {...panHandlers}
    >
      {/* Title + Playback options */}
      <View style={s.titleRow}>
        <Text style={[s.title, { color: colors.text }]} numberOfLines={compact ? 1 : 2}>
          {recording.title}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Playback options" style={s.optionsBtn} onPress={onOptions}>
          <Text style={[s.slidersGlyph, { color: colors.muted }]}>⊟</Text>
        </Pressable>
      </View>

      {/* Progress bar */}
      <View
        style={[s.progressTrack, { backgroundColor: colors.border }]}
        accessibilityRole="progressbar"
        accessibilityValue={{ min: 0, max: 1, now: progress }}
      >
        <View style={[s.progressFill, { width: `${Math.round(progress * 100)}%`, backgroundColor: colors.accent }]} />
      </View>

      <CurrentLinePanel line={line} phase={playing || line === undefined ? "speaking" : "done"} reducedMotion={reduceMotion} />

      {/* Transport row: [loop] [prev] [play/pause] [next] [spacer] */}
      <View style={s.transport}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={loopMode === null ? "Repeat: loading" : `Repeat: ${loopMode}`}
          onPress={onLoop}
          style={s.transportBtn}
          hitSlop={12}
          disabled={loopMode === null}
        >
          <View style={{ overflow: "visible", alignItems: "center" }}>
            <Text testID="loop-glyph" style={[s.transportGlyph, looping ? { color: colors.accent } : [{ color: colors.muted }, loopMode === null ? s.loopLoading : s.loopOff]]}>↺</Text>
            {loopMode === "one" && (
              <Text testID="loop-one-badge" style={[s.loopOneBadge, { color: colors.accent }]}>1</Text>
            )}
            {loopMode === "all" && (
              <View testID="loop-all-dot" style={[s.loopAllDot, { backgroundColor: colors.accent }]} />
            )}
          </View>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Previous"
          onPress={onPrev}
          disabled={!canNav}
          style={({ pressed }) => [s.transportBtn, !canNav && s.transportDim, pressed && s.pressed]}
          hitSlop={12}
        >
          <TransportIcon name="previous" color={colors.accent} />
        </Pressable>

        <View style={s.playBtnWrap}>
          <Animated.View
            style={[s.pulseRing, { backgroundColor: colors.accent, transform: [{ scale: glow.scale }], opacity: glow.opacity }]}
            pointerEvents="none"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={playing ? "Pause" : paused ? "Resume" : "Play"}
            style={({ pressed }) => [s.playBtn, { backgroundColor: colors.accent }, !ready && !playing && s.playBtnDisabled, pressed && s.pressed]}
            onPress={onPlayPause}
            disabled={!ready && !playing && !paused}
          >
            <TransportIcon name={playing ? "pause" : "play"} color={colors.accentInk} />
          </Pressable>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Next"
          onPress={onNext}
          disabled={!canNav}
          style={({ pressed }) => [s.transportBtn, !canNav && s.transportDim, pressed && s.pressed]}
          hitSlop={12}
        >
          <TransportIcon name="next" color={colors.accent} />
        </Pressable>

        <View style={s.transportBtn} />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  card: { borderRadius: 16, borderWidth: 1, paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.sm, zIndex: 1 },
  titleRow: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
  title: { flex: 1, fontSize: 22, fontWeight: "700", lineHeight: 28, fontFamily: "CormorantGaramond_700Bold" },
  // 44 pt to tap without making the title row taller.
  optionsBtn: { width: 44, height: 44, marginVertical: -space.sm, marginRight: -space.md, alignItems: "center", justifyContent: "center" },
  slidersGlyph: { fontSize: 20 },
  progressTrack: { height: 3, borderRadius: 2, overflow: "hidden" },
  progressFill: { height: 3, borderRadius: 2 },
  transport: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  transportBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  transportDim: { opacity: 0.3 },
  transportGlyph: { fontSize: 20 },
  loopLoading: { opacity: 0.2 },
  loopOff: { opacity: 0.4 },
  loopOneBadge: { position: "absolute", bottom: -2, right: -4, fontSize: 9, fontWeight: "700" },
  loopAllDot: { position: "absolute", bottom: -4, width: 4, height: 4, borderRadius: 2 },
  playBtnWrap: { width: 72, height: 72, alignItems: "center", justifyContent: "center" },
  pulseRing: { position: "absolute", width: 72, height: 72, borderRadius: 36 },
  playBtn: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center" },
  playBtnDisabled: { opacity: 0.4 },
  pressed: { opacity: 0.6, transform: [{ scale: 0.94 }] },
});

/** The card frame, also used by Home's loading and error states. */
export const playerCard = s.card;
