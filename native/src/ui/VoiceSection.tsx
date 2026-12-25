import { deliveryCapabilities } from "@/lib/voice/deliveryCapabilities";
// Collapsed "Voice" section for the create screen and library item screen.
// Shows the current choice as a one-line summary; expands to let the user pick
// a voice (with sample playback), speed and cadence.
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { CADENCE_OPTIONS, SPEED_OPTIONS, voiceOptionLabel, type CadenceStep, type SpeedStep } from "@/lib/voice/options";
import { resolveVoiceId, useVoices } from "../seams/voiceList";
import { useSettings } from "../seams/settings";
import { useSample } from "../create/useSample";
import { OptionRow, SmallButton } from "./OptionRow";
import { radius, space } from "../theme";
import { useTheme } from "../appearanceContext";
import { SHOW_VOICE_MODEL } from "../config";
import { filterVoicesByLanguage, voiceRowNote } from "@/lib/voiceDisplay";

type Props = {
  voiceId: string;
  voiceName: string;
  fixedVoiceName?: string;
  speedStep: SpeedStep;
  cadenceStep: CadenceStep;
  disabled?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Player mode: controls scroll internally while surrounding actions remain pinned. */
  contained?: boolean;
  /** Start the panel already expanded (e.g. inside a bottom sheet). */
  initiallyOpen?: boolean;
  onPickVoice: (id: string) => void;
  onPickSpeed: (id: SpeedStep) => void;
  onPickCadence: (id: CadenceStep) => void;
};

export type GenderFilter = "all" | "female" | "male";
export type PitchFilter = "any" | "Low" | "Medium" | "High";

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

/** Pure filter used by VoiceSection and unit tests. */
export function applyVoiceFilters<T extends { gender?: string; pitch?: string }>(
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

export function VoiceSection({ voiceId, voiceName, fixedVoiceName, speedStep, cadenceStep, disabled = false, onOpenChange, contained = false, initiallyOpen = false, onPickVoice, onPickSpeed, onPickCadence }: Props) {
  const { colors, type: ty } = useTheme();
  const [open, setOpen] = useState(initiallyOpen);
  const [genderFilter, setGenderFilter] = useState<GenderFilter>("all");
  const [pitchFilter, setPitchFilter] = useState<PitchFilter>("any");
  const { playing, toggle, stop } = useSample();
  const { voices, defaultId, ready: voicesReady, error: voicesError } = useVoices();
  const { settings } = useSettings();
  const pickableVoices = filterVoicesByLanguage(voices.filter((v) => v.generate), settings.language);

  // Resolve stale stored id against server list; fall back to server default.
  const effectiveId = resolveVoiceId(voiceId, pickableVoices) ?? defaultId;
  const resolvedName = pickableVoices.find((v) => v.id === effectiveId)?.name ?? voiceName;

  // When server list loads and the stored id is gone, update the parent once.
  useEffect(() => {
    if (!fixedVoiceName && pickableVoices.length > 0 && effectiveId !== voiceId) {
      onPickVoice(effectiveId);
    }
    // onPickVoice is recreated each render; omit it to avoid infinite loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveId, voiceId, pickableVoices.length]);

  const speedSupported = !fixedVoiceName || deliveryCapabilities(voiceId).speed;
  const summary = speedSupported ? voiceOptionLabel(fixedVoiceName ?? resolvedName, speedStep, cadenceStep) : `${fixedVoiceName} · ${CADENCE_OPTIONS.find(c => c.id === cadenceStep)?.label ?? cadenceStep}`;

  const visibleVoices = applyVoiceFilters(pickableVoices, genderFilter, pitchFilter);

  const close = () => {
    stop();
    setOpen(false);
    setGenderFilter("all");
    setPitchFilter("any");
    onOpenChange?.(false);
  };

  return (
    <View style={[s.wrap, contained && s.contained, { borderColor: colors.line }]}>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={`Voice settings: ${summary}. Tap to ${open ? "collapse" : "expand"}.`}
        onPress={() => { if (!disabled) { if (open) close(); else { setOpen(true); onOpenChange?.(true); } } }}
        disabled={disabled}
        style={[s.header, { backgroundColor: colors.card }]}
      >
        <Text style={ty.muted}>Voice</Text>
        <Text style={[ty.body, s.summary]} numberOfLines={1}>{summary}</Text>
        <Text style={ty.muted}>{open ? "▲" : "▼"}</Text>
      </TouchableOpacity>

      {open && (
        <ScrollView testID={contained ? "contained-voice-controls" : undefined} scrollEnabled={contained} nestedScrollEnabled style={[s.panel, contained && s.containedPanel, { backgroundColor: colors.bg }]} contentContainerStyle={s.panelBody}>
          {fixedVoiceName ? <Text style={ty.muted}>Voice fixed for your account: {fixedVoiceName}</Text> : <>
          <Text style={ty.muted}>Choose a voice — samples are pre-made, so listening is free.</Text>

          <FilterChipRow items={GENDER_FILTERS} selected={genderFilter} onSelect={setGenderFilter} label="Gender filter" />
          <FilterChipRow items={PITCH_FILTERS} selected={pitchFilter} onSelect={setPitchFilter} label="Pitch filter" />

          <View accessibilityRole="radiogroup" accessibilityLabel="Voice" style={s.list}>
            {visibleVoices.length === 0 && !voicesReady && !voicesError ? (
              <Text style={ty.muted} testID="voices-loading">Loading voices…</Text>
            ) : visibleVoices.length === 0 && voicesError ? (
              <Text style={ty.muted} testID="voices-error">No voices available right now.</Text>
            ) : visibleVoices.length === 0 ? (
              <Text style={ty.muted} testID="voices-empty">No voices match — try All.</Text>
            ) : (
              visibleVoices.map((v) => (
                <OptionRow
                  key={v.id}
                  label={(v as { desc?: string }).desc || v.name}
                  note={((v as { desc?: string }).desc ? v.name : null) ?? voiceRowNote(v, SHOW_VOICE_MODEL)}
                  selected={effectiveId === v.id}
                  onPress={() => onPickVoice(v.id)}
                  disabled={disabled}
                  right={
                    <SmallButton
                      label={playing === v.id ? "Stop" : "Play"}
                      a11y={`${playing === v.id ? "Stop" : "Play"} sample of ${v.name}`}
                      onPress={() => toggle(v.id, v.sample)}
                      disabled={disabled && playing !== v.id}
                    />
                  }
                />
              ))
            )}
          </View>
          </>}

          {speedSupported && <>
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

          </>}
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
      )}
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
