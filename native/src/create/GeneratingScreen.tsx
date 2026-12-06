// Generating and Generating Failed full-screen views for the create flow.
// Local token constants mirror the token contract (foundation child owns theme.ts).
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { stepStates, stepStatesOnFail, primaryError, type GeneratingStep } from "./generatingSteps";

// Mirrors token contract — do not duplicate in theme.ts; foundation child owns that file
const T = {
  night: '#0e1020',
  nightRaised: '#161a30',
  violet: '#7c5cfc',
  blue: '#60a5fa',
  muted: '#8e9bb5',
  danger: '#f08a96',
  border: 'rgba(255,255,255,0.14)',
  text: '#ffffff',
} as const;

export type GeneratingScreenProps = {
  wish: string;
  /** True while the API call is in flight. */
  making: boolean;
  /** Note from the failed Made result — present when making is false and recording is null. */
  failedNote?: string;
  supportCode?: string;
  /** True only when the failure path confirmed no credit was consumed. Never set for client timeout. */
  creditReturned?: boolean;
  onRetry: () => void;
  onEditScript: () => void;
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

/** Transparent brand mark — moustache lobes + blue dot, no tile or background. */
function LogoMark() {
  return (
    <View style={sm.mark} testID="logo-mark" accessible accessibilityLabel="Neville">
      <View style={sm.mustacheRow}>
        <View style={sm.lobe} />
        <View style={sm.lobe} />
      </View>
      <View style={sm.dot} />
    </View>
  );
}

const sm = StyleSheet.create({
  mark: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center', gap: 4 },
  mustacheRow: { flexDirection: 'row', gap: 4, alignItems: 'flex-end' },
  lobe: { width: 19, height: 12, borderRadius: 10, backgroundColor: T.text },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: T.blue },
});

export function GeneratingScreen({
  wish,
  making,
  failedNote,
  supportCode,
  creditReturned,
  onRetry,
  onEditScript,
}: GeneratingScreenProps) {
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

  // Breathing glow — stopped on failure or when reduce motion is on
  useEffect(() => {
    if (reduceMotion || failed) { glow.setValue(0); return; }
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(glow, { toValue: 0.65, duration: 1600, useNativeDriver: true }),
        Animated.timing(glow, { toValue: 0.22, duration: 1600, useNativeDriver: true }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [reduceMotion, failed, glow]);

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
  const orbColor = failed ? T.danger : T.violet;

  return (
    <SafeAreaView style={s.root} edges={['top', 'left', 'right', 'bottom']}>
      <ScrollView contentContainerStyle={s.scroll} bounces={false}>
        {/* Logo + animation area */}
        <View style={s.logoArea}>
          {/* Breathing glow disc */}
          <Animated.View style={[s.glow, { backgroundColor: orbColor, opacity: glow }]} />

          {/* Orbiting light — hidden with reduce motion */}
          {!reduceMotion && !failed && (
            <Animated.View
              testID="orbit-container"
              style={[s.orbitContainer, { transform: [{ rotate: orbitAngle }] }]}
            >
              <View style={s.orbitDot} />
            </Animated.View>
          )}

          {/* Sparkle dots */}
          {!reduceMotion && !failed && (
            <>
              <Animated.View testID="sparkle-0" style={[s.sparkle, s.sp0pos, { opacity: sp0 }]} />
              <Animated.View testID="sparkle-1" style={[s.sparkle, s.sp1pos, { opacity: sp1 }]} />
              <Animated.View testID="sparkle-2" style={[s.sparkle, s.sp2pos, { opacity: sp2 }]} />
            </>
          )}

          {/* Orb disc */}
          <Animated.View style={[s.orbWrap, { transform: [{ scale }] }]}>
            <View style={[s.orb, { backgroundColor: orbColor, shadowColor: orbColor }]}>
              {failed
                ? <Text style={s.failIcon}>✕</Text>
                : <LogoMark />
              }
            </View>
          </Animated.View>
        </View>

        {/* Wish echo */}
        <View style={s.wishCard}>
          <Text style={s.label}>Your wish</Text>
          <Text style={s.wishText} numberOfLines={4}>{wish || '…'}</Text>
        </View>

        {/* Step list */}
        <View style={s.stepsCard} accessibilityLabel="Generation progress">
          {steps.map((step) => (
            <StepRow key={step.name} step={step} failed={failed} />
          ))}
        </View>

        {/* Error info */}
        {failed && failedNote ? (
          <View style={s.errorCard}>
            <Text accessibilityRole="alert" style={s.errorText}>{primaryError(failedNote)}</Text>
            {creditReturned ? <Text style={s.creditNote}>Your credit has been returned.</Text> : null}
            {supportCode ? (
              <Text style={s.supportCode} accessibilityLabel={`Support code: ${supportCode}`}>
                Code: {supportCode}
              </Text>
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
            <Pressable
              accessibilityRole="button"
              style={[s.btn, s.btnSecondary]}
              onPress={onEditScript}
            >
              <Text style={s.btnSecondaryText}>Edit script</Text>
            </Pressable>
          </View>
        ) : (
          <Text style={s.hint}>This takes about 30–60 seconds.</Text>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function StepRow({ step, failed }: { step: GeneratingStep; failed: boolean }) {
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

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: T.night },
  scroll: { flexGrow: 1, alignItems: 'center', paddingHorizontal: 24, paddingVertical: 48, gap: 24 },

  // Logo + animation area
  logoArea: { width: 200, height: 200, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  glow: {
    position: 'absolute',
    top: 15, left: 15,     // (200 - 170) / 2
    width: 170, height: 170, borderRadius: 85,
  },
  orbitContainer: {
    position: 'absolute',
    top: 10, left: 10,     // (200 - 180) / 2
    width: 180, height: 180,
  },
  orbitDot: {
    position: 'absolute',
    top: 0, left: 85,      // (180 - 10) / 2 → centers dot at top of ring
    width: 10, height: 10, borderRadius: 5,
    backgroundColor: T.blue,
    shadowColor: T.blue, shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.95, shadowRadius: 6, elevation: 4,
  },
  sparkle: {
    position: 'absolute',
    width: 5, height: 5, borderRadius: 2.5,
    backgroundColor: T.blue,
  },
  sp0pos: { top: 18, right: 24 },
  sp1pos: { top: 90, left: 8 },
  sp2pos: { bottom: 20, left: 58 },

  // Orb
  orbWrap: {},
  orb: {
    width: 120, height: 120, borderRadius: 60,
    alignItems: 'center', justifyContent: 'center',
    shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0.65, shadowRadius: 36,
    elevation: 14,
  },
  failIcon: { color: T.night, fontSize: 36, fontWeight: '700' },

  // Cards
  wishCard: {
    width: '100%', backgroundColor: T.nightRaised,
    borderRadius: 12, padding: 16, gap: 6,
    borderWidth: 1, borderColor: T.border,
  },
  label: { color: T.muted, fontSize: 12, letterSpacing: 0.4 },
  wishText: { color: T.text, fontSize: 16, fontWeight: '500', lineHeight: 22 },
  stepsCard: {
    width: '100%', backgroundColor: T.nightRaised,
    borderRadius: 12, padding: 16, gap: 14,
    borderWidth: 1, borderColor: T.border,
  },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  dotPending: { backgroundColor: T.border },
  dotDone: { backgroundColor: T.violet },
  dotActive: { backgroundColor: T.blue },
  dotFailed: { backgroundColor: T.danger },
  stepName: { flex: 1, fontSize: 15 },
  stepPending: { color: T.muted },
  stepDone: { color: T.text },
  stepActive: { color: T.blue, fontWeight: '600' },
  stepFailed: { color: T.danger, fontWeight: '600' },
  checkmark: { color: T.violet, fontSize: 14 },
  errorCard: {
    width: '100%', backgroundColor: '#1a0e14',
    borderRadius: 12, padding: 16, gap: 8,
    borderWidth: 1, borderColor: T.danger + '44',
  },
  errorText: { color: T.text, fontSize: 15, lineHeight: 22 },
  creditNote: { color: T.muted, fontSize: 13 },
  supportCode: { color: T.muted, fontSize: 12, marginTop: 4 },
  actions: { width: '100%', gap: 12 },
  btn: { borderRadius: 999, paddingVertical: 14, paddingHorizontal: 20, alignItems: 'center' },
  btnPrimary: { backgroundColor: T.violet },
  btnSecondary: { borderWidth: 1, borderColor: T.border },
  btnPrimaryText: { color: T.text, fontSize: 16, fontWeight: '600' },
  btnSecondaryText: { color: T.muted, fontSize: 16 },
  hint: { color: T.muted, fontSize: 13, textAlign: 'center', paddingHorizontal: 8 },
});
