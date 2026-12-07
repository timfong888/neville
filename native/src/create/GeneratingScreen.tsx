// Generating and Generating Failed full-screen views for the create flow.
import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { stepStates, stepStatesOnFail, primaryError, type GeneratingStep } from "./generatingSteps";
import { useTheme, type ThemeColors } from "../appearanceContext";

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
  const { colors } = useTheme();
  const s = useMemo(() => makeStyles(colors), [colors]);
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
  const orbColor = failed ? colors.danger : colors.accent;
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
            <StepRow key={step.name} step={step} failed={failed} colors={colors} s={s} />
          ))}
        </View>

        {/* Error info */}
        {failed && errorMsg ? (
          <View style={s.errorCard}>
            <Text accessibilityRole="alert" style={s.errorText}>{errorMsg}</Text>
            {creditReturned ? <Text style={s.creditNote}>Your recording balance was restored.</Text> : null}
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
    orbWrap: { marginBottom: 4 },
    orb: {
      width: 120, height: 120, borderRadius: 60,
      alignItems: 'center', justifyContent: 'center',
      shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0.65, shadowRadius: 36,
      elevation: 14,
    },
    orbImg: { width: 68, height: 68, resizeMode: 'contain' },
    failIcon: { color: c.night, fontSize: 36, fontWeight: '700' },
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
    creditNote: { color: c.muted, fontSize: 13 },
    supportCode: { color: c.muted, fontSize: 12, marginTop: 4 },
    actions: { width: '100%', gap: 12 },
    btn: { borderRadius: 999, paddingVertical: 14, paddingHorizontal: 20, alignItems: 'center' },
    btnPrimary: { backgroundColor: c.accent },
    btnSecondary: { borderWidth: 1, borderColor: c.border },
    btnPrimaryText: { color: c.accentInk, fontSize: 16, fontWeight: '600' },
    btnSecondaryText: { color: c.muted, fontSize: 16 },
    hint: { color: c.muted, fontSize: 13, textAlign: 'center', paddingHorizontal: 8 },
  });
}
