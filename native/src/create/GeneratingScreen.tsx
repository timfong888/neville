// Generating and Generating Failed full-screen views for the create flow.
import { useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { stepStates, stepStatesOnFail, primaryError, type GeneratingStep } from "./generatingSteps";
import { useTheme, type ThemeColors } from "../appearanceContext";
import { WaitingPhrases } from "./WaitingPhrases";
import { MagicDust } from "./MagicDust";
import { CopyCode } from "../ui/CopyCode";
import { referenceText } from "../reference";

const logoLight = require('../../assets/logo-light.png');
const logoDark = require('../../assets/logo-dark.png');

export type GeneratingScreenProps = {
  wish: string;
  /** True while the API call is in flight. */
  making: boolean;
  /** Note from the failed Made result — present when making is false and recording is null. */
  failedNote?: string;
  /** Actionable suggestions from the server, shown below the error message. */
  failHint?: string;
  /** Short display code from the server (≤ 8 chars). Shown in the UI but not what gets copied. */
  supportCode?: string;
  /** Full attempt ID written to the clipboard when the user taps Copy. */
  attemptId?: string;
  /** Short build tag from the server, included in the clipboard reference line. */
  build?: string;
  /** True only when the failure path confirmed no credit was consumed. Never set for client timeout. */
  creditReturned?: boolean;
  onRetry: () => void;
  /** Omit to hide the Edit script button (e.g. when creditReturned is false and the
   *  original attempt may still be recoverable). */
  onEditScript?: () => void;
  /** Navigate to the result screen to hear the script in the device's own voice. */
  onUseDeviceVoice?: () => void;
  /**
   * Navigate away while the request keeps running and its result is saved to Library on
   * completion. Pass it only from a flow that keeps the result after leaving (Deepen): the
   * screen promises "It will finish in your Library" when, and only when, this is set. The
   * Create flow discards an in-flight result on leave, so it passes nothing and gets the
   * plain time hint instead.
   */
  onLeave?: () => void;
};

function useReduceMotion() {
  // Conservative default (true) — no animation until AccessibilityInfo resolves, like WaitingPhrases.tsx
  const [reduceMotion, setReduceMotion] = useState(true);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => sub.remove();
  }, []);
  return reduceMotion;
}

/** Transparent brand mark — real moustache + blue dot from icon.png, no tile or background. */
function LogoMark({ scheme }: { scheme: 'dark' | 'light' }) {
  return (
    <Image
      source={scheme === 'dark' ? logoDark : logoLight}
      style={{ width: 56, height: 56 }}
      testID="logo-mark"
      accessible
      accessibilityLabel="Neville"
    />
  );
}

export function GeneratingScreen({
  wish,
  making,
  failedNote,
  failHint,
  supportCode,
  attemptId,
  build,
  creditReturned,
  onRetry,
  onEditScript,
  onUseDeviceVoice,
  onLeave,
}: GeneratingScreenProps) {
  const { colors, scheme } = useTheme();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const startMs = useRef(Date.now());
  const [elapsed, setElapsed] = useState(0);
  const scale = useRef(new Animated.Value(1)).current;
  const orbit = useRef(new Animated.Value(0)).current;
  const glow = useRef(new Animated.Value(0.3)).current;
  const sp0 = useRef(new Animated.Value(0)).current;
  const sp1 = useRef(new Animated.Value(0)).current;
  const sp2 = useRef(new Animated.Value(0)).current;
  const failed = !making && failedNote !== undefined;
  const reduceMotion = useReduceMotion();

  // Advance elapsed while generating so steps tick forward
  useEffect(() => {
    if (!making) return;
    startMs.current = Date.now();
    setElapsed(0);
    const id = setInterval(() => setElapsed(Date.now() - startMs.current), 500);
    return () => clearInterval(id);
  }, [making]);

  // Pulsing orb scale — stopped on failure or when reduce motion is on
  useEffect(() => {
    if (failed || reduceMotion) { scale.setValue(1); return; }
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(scale, { toValue: 1.08, duration: 1400, useNativeDriver: true }),
        Animated.timing(scale, { toValue: 1, duration: 1400, useNativeDriver: true }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [failed, reduceMotion, scale]);

  // Orbiting light — skipped when reduce motion is on or failed
  useEffect(() => {
    if (failed || reduceMotion) { orbit.setValue(0); return; }
    const anim = Animated.loop(
      Animated.timing(orbit, { toValue: 1, duration: 3200, easing: Easing.linear, useNativeDriver: true }),
    );
    anim.start();
    return () => anim.stop();
  }, [failed, reduceMotion, orbit]);

  // Breathing glow — hidden when failed; static at 0.35 when reduce motion on
  useEffect(() => {
    if (failed) { glow.setValue(0); return; }
    if (reduceMotion) { glow.setValue(0.35); return; }
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(glow, { toValue: 0.65, duration: 1600, useNativeDriver: true }),
        Animated.timing(glow, { toValue: 0.22, duration: 1600, useNativeDriver: true }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [failed, reduceMotion, glow]);

  // Sparkles — three offset pulses, skipped with reduce motion or failure
  useEffect(() => {
    if (reduceMotion || failed) {
      [sp0, sp1, sp2].forEach((v) => v.setValue(0));
      return;
    }
    // Delay is applied once outside the loop so all three share the same period.
    const sparkle = (v: Animated.Value, delay: number) =>
      Animated.sequence([
        Animated.delay(delay),
        Animated.loop(Animated.sequence([
          Animated.timing(v, { toValue: 0.9, duration: 550, useNativeDriver: true }),
          Animated.timing(v, { toValue: 0, duration: 550, useNativeDriver: true }),
          Animated.delay(1700),
        ])),
      ]);
    const anims = [sparkle(sp0, 0), sparkle(sp1, 650), sparkle(sp2, 1300)];
    anims.forEach((a) => a.start());
    return () => anims.forEach((a) => a.stop());
  }, [reduceMotion, failed, sp0, sp1, sp2]);

  const orbitAngle = orbit.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const steps = failed ? stepStatesOnFail(elapsed) : stepStates(elapsed);
  const orbColor = failed ? colors.danger : colors.accent;
  const errorMsg = failedNote ? primaryError(failedNote) : undefined;
  // Display the short support code (≤ 8 chars); copy the full attempt ID as required by SAT-672.
  const shortCode = supportCode ? supportCode.slice(0, 8) : undefined;

  return (
    <SafeAreaView style={s.root} edges={['top', 'left', 'right', 'bottom']}>
      <ScrollView contentContainerStyle={s.scroll} bounces={false}>
        {/* Logo + animation area */}
        <View testID="logo-area" style={s.logoArea}>
          {/* Breathing glow disc */}
          <Animated.View testID="glow-disc" style={[s.glow, { backgroundColor: orbColor, opacity: glow }]} />

          {/* Orbiting light — hidden with reduce motion */}
          {!reduceMotion && !failed && (
            <Animated.View
              testID="orbit-container"
              style={[s.orbitContainer, { transform: [{ rotate: orbitAngle }] }]}
            >
              <View style={s.orbitDot} />
            </Animated.View>
          )}

          {/* Magic dust swirl — particles normally; slow pulse when Reduce Motion is on; hidden on failure */}
          {!failed && <MagicDust color={colors.blue} reduceMotion={reduceMotion} />}

          {/* Sparkle dots */}
          {!reduceMotion && !failed && (
            <>
              <Animated.View testID="sparkle-0" style={[s.sparkle, s.sp0pos, { opacity: sp0 }]} />
              <Animated.View testID="sparkle-1" style={[s.sparkle, s.sp1pos, { opacity: sp1 }]} />
              <Animated.View testID="sparkle-2" style={[s.sparkle, s.sp2pos, { opacity: sp2 }]} />
            </>
          )}

          {/* Logo mark — no background wrapper; glow disc (above) stays */}
          <Animated.View style={[s.orbWrap, { transform: [{ scale }] }]}>
            {failed
              ? <Text style={s.failIcon}>✕</Text>
              : <LogoMark scheme={scheme} />
            }
          </Animated.View>
        </View>

        {/* Neville phrases fading in and out while making */}
        {making && <WaitingPhrases />}

        {/* Wish echo */}
        <View style={s.wishCard}>
          <Text style={s.label}>Your wish</Text>
          <Text style={s.wishText} numberOfLines={4}>{wish || '…'}</Text>
        </View>

        {/* Step list */}
        <View style={s.stepsCard} accessibilityLabel="Generation progress">
          {steps.map((step) => (
            <StepRow key={step.name} step={step} failed={failed} colors={colors} s={s} />
          ))}
        </View>

        {/* Error info */}
        {failed && errorMsg ? (
          <View style={s.errorCard}>
            <Text accessibilityRole="alert" style={s.errorText}>{errorMsg}</Text>
            {failHint ? <Text style={s.hintText}>{failHint}</Text> : null}
            {creditReturned ? <Text style={s.creditNote}>Your recording balance was restored.</Text> : null}
            {(shortCode || attemptId) ? (
              <CopyCode
                prefix="Code"
                code={shortCode ?? attemptId!.slice(0, 8)}
                text={referenceText({ attemptId, supportCode, build })}
              />
            ) : null}
          </View>
        ) : null}

        {/* Actions */}
        {failed ? (
          <View style={s.actions}>
            <Pressable
              accessibilityRole="button"
              style={[s.btn, s.btnPrimary]}
              onPress={onRetry}
            >
              <Text style={s.btnPrimaryText}>Retry</Text>
            </Pressable>
            {onEditScript && (
              <Pressable
                accessibilityRole="button"
                style={[s.btn, s.btnSecondary]}
                onPress={onEditScript}
              >
                <Text style={s.btnSecondaryText}>Edit script</Text>
              </Pressable>
            )}
            {onUseDeviceVoice && (
              <Pressable
                accessibilityRole="button"
                testID="btn-device-voice"
                style={[s.btn, s.btnSecondary]}
                onPress={onUseDeviceVoice}
              >
                <Text style={s.btnSecondaryText}>Use device voice</Text>
              </Pressable>
            )}
          </View>
        ) : (
          <>
            {/* Only a flow that keeps the result after leaving may promise the Library (see onLeave). */}
            <Text style={s.hint} testID="wait-hint">
              {onLeave ? "It will finish in your Library." : "This takes about 30–60 seconds."}
            </Text>
            {onLeave && (
              <Pressable
                accessibilityRole="button"
                testID="btn-leave"
                style={[s.btn, s.btnSecondary]}
                onPress={onLeave}
              >
                <Text style={s.btnSecondaryText}>Leave</Text>
              </Pressable>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

type StepStyles = ReturnType<typeof makeStyles>;

function StepRow({ step, failed, colors: _colors, s }: { step: GeneratingStep; failed: boolean; colors: ThemeColors; s: StepStyles }) {
  const isDone = step.status === 'done';
  const isActive = step.status === 'active';
  const dotStyle = isDone ? s.dotDone : isActive ? (failed ? s.dotFailed : s.dotActive) : s.dotPending;
  const textStyle = isDone ? s.stepDone : isActive ? (failed ? s.stepFailed : s.stepActive) : s.stepPending;

  return (
    <View
      style={s.stepRow}
      accessibilityLabel={`${step.name}: ${step.status}`}
      accessibilityLiveRegion="polite"
    >
      <View style={[s.dot, dotStyle]} />
      <Text style={[s.stepName, textStyle]}>{step.name}</Text>
      {isDone ? <Text style={s.checkmark} accessibilityLabel="">✓</Text> : null}
    </View>
  );
}

function makeStyles(c: ThemeColors) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: c.night },
    scroll: { flexGrow: 1, alignItems: 'center', paddingHorizontal: 24, paddingVertical: 48, gap: 24 },

    // Logo + animation area — 120×120 layout footprint; ring/glow overflow via position:absolute
    logoArea: { width: 120, height: 120, alignItems: 'center', justifyContent: 'center', marginBottom: 4, overflow: 'visible' },
    glow: {
      position: 'absolute',
      top: -25, left: -25,   // (120 - 170) / 2
      width: 170, height: 170, borderRadius: 85,
    },
    orbitContainer: {
      position: 'absolute',
      top: -30, left: -30,   // (120 - 180) / 2
      width: 180, height: 180,
    },
    orbitDot: {
      position: 'absolute',
      top: 0, left: 85,      // (180 - 10) / 2 → centers dot at top of ring
      width: 10, height: 10, borderRadius: 5,
      backgroundColor: c.blue,
      shadowColor: c.blue, shadowOffset: { width: 0, height: 0 },
      shadowOpacity: 0.95, shadowRadius: 6, elevation: 4,
    },
    sparkle: {
      position: 'absolute',
      width: 5, height: 5, borderRadius: 2.5,
      backgroundColor: c.blue,
    },
    sp0pos: { top: -22, right: -16 },
    sp1pos: { top: 50, left: -32 },
    sp2pos: { bottom: -20, left: 18 },

    // Orb
    orbWrap: {},
    failIcon: { color: c.danger, fontSize: 36, fontWeight: '700' },

    // Cards
    wishCard: {
      width: '100%', backgroundColor: c.nightRaised,
      borderRadius: 12, padding: 16, gap: 6,
      borderWidth: 1, borderColor: c.border,
    },
    label: { color: c.muted, fontSize: 12, letterSpacing: 0.4 },
    wishText: { color: c.text, fontSize: 16, fontWeight: '500', lineHeight: 22 },
    stepsCard: {
      width: '100%', backgroundColor: c.nightRaised,
      borderRadius: 12, padding: 16, gap: 14,
      borderWidth: 1, borderColor: c.border,
    },
    stepRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    dot: { width: 8, height: 8, borderRadius: 4 },
    dotPending: { backgroundColor: c.border },
    dotDone: { backgroundColor: c.accent },
    dotActive: { backgroundColor: c.blue },
    dotFailed: { backgroundColor: c.danger },
    stepName: { flex: 1, fontSize: 15 },
    stepPending: { color: c.muted },
    stepDone: { color: c.text },
    stepActive: { color: c.blue, fontWeight: '600' },
    stepFailed: { color: c.danger, fontWeight: '600' },
    checkmark: { color: c.accent, fontSize: 14 },
    errorCard: {
      width: '100%', backgroundColor: c.card,
      borderRadius: 12, padding: 16, gap: 8,
      borderWidth: 1, borderColor: c.danger + '44',
    },
    errorText: { color: c.text, fontSize: 15, lineHeight: 22 },
    hintText: { color: c.muted, fontSize: 14, lineHeight: 20 },
    creditNote: { color: c.muted, fontSize: 13 },
    actions: { width: '100%', gap: 12 },
    btn: { borderRadius: 999, paddingVertical: 14, paddingHorizontal: 20, alignItems: 'center' },
    btnPrimary: { backgroundColor: c.accent },
    btnSecondary: { borderWidth: 1, borderColor: c.border },
    btnPrimaryText: { color: c.accentInk, fontSize: 16, fontWeight: '600' },
    btnSecondaryText: { color: c.muted, fontSize: 16 },
    hint: { color: c.muted, fontSize: 13, textAlign: 'center', paddingHorizontal: 8 },
  });
}
