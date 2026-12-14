// Shared delivery-controls section: voice, tone, speed and pauses in one
// expandable panel. Used on Create, the Review your script screen, the
// player Voice tab, Deepen and Settings (issue #707).
import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { CADENCE_OPTIONS, SPEED_OPTIONS, resolveSpeed, resolveCadence, type CadenceStep, type SpeedStep } from "@/lib/voice/options";
import { DEFAULT_TONE_ID, TONES, type ToneId } from "@/lib/delivery";
import { resolveVoiceId, useVoices } from "../seams/voiceList";
import { useSettings } from "../seams/settings";
import { useSample } from "../create/useSample";
import { OptionRow, SmallButton } from "./OptionRow";
import { ToneSection } from "./ToneSection";
import { radius, space } from "../theme";
import { useTheme } from "../appearanceContext";
import { SHOW_VOICE_MODEL } from "../config";
import { filterVoicesByLanguage, voiceRowNote } from "@/lib/voiceDisplay";

export type { GenderFilter, PitchFilter } from "./VoiceSection";

type Props = {
  voiceId: string;
  voiceName: string;
  toneId: ToneId;
  speedStep: SpeedStep;
  cadenceStep: CadenceStep;
  disabled?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Player mode: controls scroll internally while surrounding actions remain pinned. */
  contained?: boolean;
  /** Start the panel already expanded. */
  initiallyOpen?: boolean;
  /** Render controls inline without a collapse header (use in Settings). */
  alwaysOpen?: boolean;
  /** Include generate:false voices (sample-only) in the list (use in Settings). */
  showSampleVoices?: boolean;
  /** Extra note shown above the voice list (e.g. Settings readiness text). */
  voiceNote?: string;
  /** Language-fallback notice shown above the voice list when non-null. */
  voiceFallbackNotice?: string | null;
  onPickVoice: (id: string) => void;
  onPickTone: (id: ToneId) => void;
  onPickSpeed: (id: SpeedStep) => void;
  onPickCadence: (id: CadenceStep) => void;
};

type GenderFilter = "all" | "female" | "male";
type PitchFilter = "any" | "Low" | "Medium" | "High";

const GENDER_FILTERS: { id: GenderFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "female", label: "Female" },
  { id: "male", label: "Male" },
];

const PITCH_FILTERS: { id: PitchFilter; label: string }[] = [
  { id: "any", label: "Any" },
  { id: "Low", label: "Low" },
  { id: "Medium", label: "Medium" },
  { id: "High", label: "High" },
];

function applyFilters<T extends { gender?: string; pitch?: string }>(
  voices: T[],
  gender: GenderFilter,
  pitch: PitchFilter,
): T[] {
  return voices.filter((v) => {
    const genderOk = gender === "all" || v.gender === gender;
    const pitchOk = pitch === "any" || v.pitch === pitch;
    return genderOk && pitchOk;
  });
}

function FilterChipRow<T extends string>({
  items, selected, onSelect, label,
}: {
  items: { id: T; label: string }[];
  selected: T;
  onSelect: (id: T) => void;
  label: string;
}) {
  const { colors } = useTheme();
  return (
    <View style={s.filterRow} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {items.map((f) => (
        <TouchableOpacity
          key={f.id}
          accessibilityRole="radio"
          accessibilityState={{ checked: selected === f.id }}
          accessibilityLabel={f.label}
          style={[s.filterChip, { borderColor: selected === f.id ? colors.text : colors.line, backgroundColor: selected === f.id ? colors.text : colors.card }]}
          onPress={() => onSelect(f.id)}
        >
          <Text style={{ color: selected === f.id ? colors.bg : colors.text, fontSize: 14 }}>{f.label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

function deliveryLabel(voiceName: string, toneId: ToneId, speedStep: SpeedStep, cadenceStep: CadenceStep): string {
  const tone = TONES.find((t) => t.id === toneId)?.label ?? toneId;
  const speed = resolveSpeed(speedStep).label;
  const cadence = resolveCadence(cadenceStep).label;
  return `${voiceName} · ${tone} · ${speed} · ${cadence}`;
}

function Controls({
  voiceId, voiceName, toneId, speedStep, cadenceStep, disabled, contained, showSampleVoices,
  voiceNote, voiceFallbackNotice,
  onPickVoice, onPickTone, onPickSpeed, onPickCadence,
}: Omit<Props, "onOpenChange" | "initiallyOpen" | "alwaysOpen"> & { contained?: boolean }) {
  const { colors, type: ty } = useTheme();
  const [genderFilter, setGenderFilter] = useState<GenderFilter>("all");
  const [pitchFilter, setPitchFilter] = useState<PitchFilter>("any");
  const { playing, toggle, stop } = useSample();
  useFocusEffect(useCallback(() => stop, [stop]));
  const { voices, defaultId } = useVoices();
  const { settings } = useSettings();

  const candidateVoices = showSampleVoices
    ? filterVoicesByLanguage(voices, settings.language)
    : filterVoicesByLanguage(voices.filter((v) => v.generate), settings.language);

  const effectiveId = resolveVoiceId(voiceId, candidateVoices.filter((v) => v.generate)) ?? defaultId;

  useEffect(() => {
    const generatable = candidateVoices.filter((v) => v.generate);
    if (generatable.length > 0 && effectiveId !== voiceId) {
      onPickVoice(effectiveId);
    }
    // onPickVoice is recreated each render; omit to avoid loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveId, voiceId, candidateVoices.length]);

  const visibleVoices = applyFilters(candidateVoices, genderFilter, pitchFilter);

  return (
    <ScrollView
      testID={contained ? "contained-delivery-controls" : undefined}
      scrollEnabled={contained}
      nestedScrollEnabled
      style={[s.panel, contained && s.containedPanel, { backgroundColor: colors.bg }]}
      contentContainerStyle={s.panelBody}
    >
      {voiceNote ? <Text style={ty.muted}>{voiceNote}</Text> : (
        <Text style={ty.muted}>Choose a voice — samples are pre-made, so listening is free.</Text>
      )}
      {voiceFallbackNotice ? <Text style={ty.muted}>{voiceFallbackNotice}</Text> : null}

      <FilterChipRow items={GENDER_FILTERS} selected={genderFilter} onSelect={setGenderFilter} label="Gender filter" />
      <FilterChipRow items={PITCH_FILTERS} selected={pitchFilter} onSelect={setPitchFilter} label="Pitch filter" />

      <View accessibilityRole="radiogroup" accessibilityLabel="Voice" style={s.list}>
        {visibleVoices.length === 0 ? (
          <Text style={ty.muted}>No voices match — try All.</Text>
        ) : (
          visibleVoices.map((v) => {
            const isDisabled = disabled || (showSampleVoices && !v.generate);
            const noteText = showSampleVoices
              ? [v.generate ? "" : "Sample only", voiceRowNote(v, SHOW_VOICE_MODEL)].filter(Boolean).join(" · ")
              : ((v as { desc?: string }).desc ? v.name : null) ?? voiceRowNote(v, SHOW_VOICE_MODEL);
            const labelText = showSampleVoices ? v.name : ((v as { desc?: string }).desc || v.name);
            return (
              <OptionRow
                key={v.id}
                label={labelText}
                note={noteText}
                isDefault={showSampleVoices ? v.id === defaultId : undefined}
                selected={effectiveId === v.id}
                onPress={() => onPickVoice(v.id)}
                disabled={isDisabled}
                right={
                  <SmallButton
                    label={playing === v.id ? "Stop" : "Play"}
                    a11y={`${playing === v.id ? "Stop" : "Play"} sample of ${v.name}`}
                    onPress={() => toggle(v.id, (v as { sample?: string }).sample ?? "")}
                    disabled={disabled && playing !== v.id}
                  />
                }
              />
            );
          })
        )}
      </View>

      <ToneSection toneId={toneId} onSelect={onPickTone} disabled={disabled} />

      <Text style={[ty.muted, s.sectionLabel]}>Speed</Text>
      <View style={s.chips} accessibilityRole="radiogroup" accessibilityLabel="Speed">
        {SPEED_OPTIONS.map((opt) => (
          <TouchableOpacity
            key={opt.id}
            accessibilityRole="radio"
            accessibilityState={{ checked: speedStep === opt.id }}
            accessibilityLabel={opt.label}
            disabled={disabled}
            style={[s.chip, { borderColor: speedStep === opt.id ? colors.text : colors.line, backgroundColor: speedStep === opt.id ? colors.text : colors.card }, disabled && s.chipDim]}
            onPress={() => onPickSpeed(opt.id)}
          >
            <Text style={{ color: speedStep === opt.id ? colors.bg : colors.text, fontSize: 14 }}>{opt.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <Text style={[ty.muted, s.sectionLabel]}>Pauses</Text>
      <View style={s.chips} accessibilityRole="radiogroup" accessibilityLabel="Pauses">
        {CADENCE_OPTIONS.map((opt) => (
          <TouchableOpacity
            key={opt.id}
            accessibilityRole="radio"
            accessibilityState={{ checked: cadenceStep === opt.id }}
            accessibilityLabel={opt.label}
            disabled={disabled}
            style={[s.chip, { borderColor: cadenceStep === opt.id ? colors.text : colors.line, backgroundColor: cadenceStep === opt.id ? colors.text : colors.card }, disabled && s.chipDim]}
            onPress={() => onPickCadence(opt.id)}
          >
            <Text style={{ color: cadenceStep === opt.id ? colors.bg : colors.text, fontSize: 14 }}>{opt.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </ScrollView>
  );
}

export function DeliverySection({
  voiceId, voiceName, toneId, speedStep, cadenceStep,
  disabled = false, onOpenChange, contained = false,
  initiallyOpen = false, alwaysOpen = false,
  showSampleVoices = false, voiceNote, voiceFallbackNotice,
  onPickVoice, onPickTone, onPickSpeed, onPickCadence,
}: Props) {
  const { colors, type: ty } = useTheme();
  const [open, setOpen] = useState(initiallyOpen);
  const { playing, stop } = useSample();

  const summary = deliveryLabel(voiceName, toneId, speedStep, cadenceStep);

  const close = () => {
    stop();
    setOpen(false);
    onOpenChange?.(false);
  };

  const controlProps = {
    voiceId, voiceName, toneId, speedStep, cadenceStep, disabled,
    contained: contained && !alwaysOpen,
    showSampleVoices, voiceNote, voiceFallbackNotice,
    onPickVoice, onPickTone, onPickSpeed, onPickCadence,
  };

  if (alwaysOpen) {
    return (
      <View>
        <Controls {...controlProps} />
      </View>
    );
  }

  return (
    <View style={[s.wrap, contained && s.contained, { borderColor: colors.line }]}>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={`Delivery settings: ${summary}. Tap to ${open ? "collapse" : "expand"}.`}
        onPress={() => { if (!disabled) { if (open) close(); else { setOpen(true); onOpenChange?.(true); } } }}
        disabled={disabled}
        style={[s.header, { backgroundColor: colors.card }]}
      >
        <Text style={ty.muted}>Voice</Text>
        <Text style={[ty.body, s.summary]} numberOfLines={1}>{summary}</Text>
        <Text style={ty.muted}>{open ? "▲" : "▼"}</Text>
      </TouchableOpacity>
      {open && <Controls {...controlProps} />}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { borderWidth: 1, borderRadius: radius.md, overflow: "hidden" },
  header: { flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.md },
  summary: { flex: 1 },
  contained: { flex: 1, minHeight: 0 },
  panel: { paddingHorizontal: space.md },
  panelBody: { paddingVertical: space.md, gap: space.md },
  containedPanel: { flex: 1, minHeight: 0 },
  list: { gap: space.sm },
  sectionLabel: { marginBottom: -space.sm / 2 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  chip: { paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.sm, borderWidth: 1 },
  chipDim: { opacity: 0.4 },
  filterRow: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  filterChip: { borderWidth: 1, borderRadius: 20, paddingVertical: 6, paddingHorizontal: 14, justifyContent: "center", alignItems: "center" },
});
