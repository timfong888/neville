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

type GenderFilter = "all" | "female" | "male";

const GENDER_FILTERS: Array<{ id: GenderFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "female", label: "Feminine" },
  { id: "male", label: "Masculine" },
];

type Props = {
  voiceId: string;
  voiceName: string;
  speedStep: SpeedStep;
  cadenceStep: CadenceStep;
  disabled?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Player mode: controls scroll internally while surrounding actions remain pinned. */
  contained?: boolean;
  onPickVoice: (id: string) => void;
  onPickSpeed: (id: SpeedStep) => void;
  onPickCadence: (id: CadenceStep) => void;
};

export function VoiceSection({ voiceId, voiceName, speedStep, cadenceStep, disabled = false, onOpenChange, contained = false, onPickVoice, onPickSpeed, onPickCadence }: Props) {
  const { colors, type: ty } = useTheme();
  const [open, setOpen] = useState(false);
  const [filterGender, setFilterGender] = useState<GenderFilter>("all");
  const { playing, toggle, stop } = useSample();
  const { voices, defaultId } = useVoices();
  const { settings } = useSettings();
  const pickableVoices = filterVoicesByLanguage(voices.filter((v) => v.generate), settings.language);

  const displayVoices = filterGender === "all"
    ? pickableVoices
    : pickableVoices.filter((v) => v.gender === filterGender);

  // Resolve stale stored id against server list; fall back to server default.
  const effectiveId = resolveVoiceId(voiceId, pickableVoices) ?? defaultId;
  const resolvedName = pickableVoices.find((v) => v.id === effectiveId)?.name ?? voiceName;

  // When server list loads and the stored id is gone, update the parent once.
  useEffect(() => {
    if (pickableVoices.length > 0 && effectiveId !== voiceId) {
      onPickVoice(effectiveId);
    }
    // onPickVoice is recreated each render; omit it to avoid infinite loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveId, voiceId, pickableVoices.length]);

  const summary = voiceOptionLabel(resolvedName, speedStep, cadenceStep);

  const close = () => {
    stop();
    setOpen(false);
    setFilterGender("all");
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
          <Text style={ty.muted}>Choose a voice — samples are pre-made, so listening is free.</Text>
          <View style={s.chips} accessibilityRole="radiogroup" accessibilityLabel="Filter voices by gender">
            {GENDER_FILTERS.map((f) => (
              <TouchableOpacity
                key={f.id}
                accessibilityRole="radio"
                accessibilityState={{ checked: filterGender === f.id }}
                accessibilityLabel={f.label}
                style={[s.chip, { borderColor: filterGender === f.id ? colors.text : colors.line, backgroundColor: filterGender === f.id ? colors.text : colors.card }]}
                onPress={() => setFilterGender(f.id)}
              >
                <Text style={{ color: filterGender === f.id ? colors.bg : colors.text, fontSize: 14 }}>{f.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <View accessibilityRole="radiogroup" accessibilityLabel="Voice" style={s.list}>
            {displayVoices.map((v) => (
              <OptionRow
                key={v.id}
                label={v.name}
                note={voiceRowNote(v, SHOW_VOICE_MODEL)}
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
            ))}
          </View>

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
});
