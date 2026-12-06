// Generating and Generating Failed full-screen views for the create flow.
// Local token constants mirror the token contract (foundation child owns theme.ts).
import { useEffect, useRef, useState } from "react";
import { Animated, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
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
  const failed = !making && failedNote !== undefined;

  // Advance elapsed while generating so steps tick forward
  useEffect(() => {
    if (!making) return;
    startMs.current = Date.now();
    setElapsed(0);
    const id = setInterval(() => setElapsed(Date.now() - startMs.current), 500);
    return () => clearInterval(id);
  }, [making]);

  // Pulsing orb — stopped immediately on failure
  useEffect(() => {
    if (failed) { scale.setValue(1); return; }
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(scale, { toValue: 1.08, duration: 1400, useNativeDriver: true }),
        Animated.timing(scale, { toValue: 1, duration: 1400, useNativeDriver: true }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [failed, scale]);

  const steps = failed ? stepStatesOnFail(elapsed) : stepStates(elapsed);
  const orbColor = failed ? T.danger : T.violet;
  const errorMsg = failedNote ? primaryError(failedNote) : undefined;

  return (
    <SafeAreaView style={s.root} edges={['top', 'left', 'right', 'bottom']}>
      <ScrollView contentContainerStyle={s.scroll} bounces={false}>
        {/* Glowing orb */}
        <Animated.View style={[s.orbWrap, { transform: [{ scale }] }]}>
          <View style={[s.orb, { backgroundColor: orbColor, shadowColor: orbColor }]}>
            {failed
              ? <Text style={s.failIcon}>✕</Text>
              : <Image
                  source={require('../../assets/icon.png')}
                  style={s.orbImg}
                  accessibilityLabel="Neville"
                />
            }
          </View>
        </Animated.View>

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
        {failed && errorMsg ? (
          <View style={s.errorCard}>
            <Text accessibilityRole="alert" style={s.errorText}>{errorMsg}</Text>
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
  orbWrap: { marginBottom: 4 },
  orb: {
    width: 120, height: 120, borderRadius: 60,
    alignItems: 'center', justifyContent: 'center',
    shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0.65, shadowRadius: 36,
    elevation: 14,
  },
  orbImg: { width: 68, height: 68, resizeMode: 'contain' },
  failIcon: { color: T.night, fontSize: 36, fontWeight: '700' },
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
