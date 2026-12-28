import { deliveryCapabilities } from "@/lib/voice/deliveryCapabilities";
// Shared delivery controls; Recording shows separate sections, Create a row of chips.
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
import { CollapsibleSection } from "./CollapsibleSection";
import { radius, space } from "../theme";
import { useTheme } from "../appearanceContext";
import { SHOW_VOICE_MODEL } from "../config";
import { filterVoicesByLanguage, voiceRowNote } from "@/lib/voiceDisplay";

export type { GenderFilter, PitchFilter } from "./VoiceSection";

type BaseProps = {
  voiceId: string;
  voiceName: string;
  fixedVoiceName?: string;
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
};

/** Voice-only mode: tone/speed/cadence rendered by separate CollapsibleSections. */
type VoiceOnlyProps = BaseProps & { voiceOnly: true };

/** Full mode: tone/speed/cadence rendered inline; callbacks are required. */
type FullProps = BaseProps & {
  voiceOnly?: false;
  split?: boolean;
  /** Create: Voice, Tone, Speed and Pauses as one row of chips, each opening its own choices. */
  chips?: boolean;
  onPickTone: (id: ToneId) => void;
  onPickSpeed: (id: SpeedStep) => void;
  onPickCadence: (id: CadenceStep) => void;
};

type Props = VoiceOnlyProps | FullProps;

type Section = "voice" | "tone" | "speed" | "pauses";

/** "Short pauses" reads "Short" where the control already says Pauses. */
const shortCadence = (label: string) => label.replace(/ pauses$/, "");
const SHORT_CADENCE_OPTIONS = CADENCE_OPTIONS.map((o) => ({ ...o, label: shortCadence(o.label) }));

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

function ChipRow<T extends string>({
  label, items, selected, onSelect, disabled, chipStyle,
}: {
  label: string;
  items: readonly { id: T; label: string }[];
  selected: T;
  onSelect: (id: T) => void;
  disabled?: boolean;
  chipStyle: "filter" | "option";
}) {
  const { colors } = useTheme();
  return (
    <View style={s.chips} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {items.map((item) => (
        <TouchableOpacity
          key={item.id}
          accessibilityRole="radio"
          accessibilityState={{ checked: selected === item.id }}
          accessibilityLabel={item.label}
          disabled={disabled}
          style={[
            chipStyle === "filter" ? s.filterChip : s.chip,
            { borderColor: selected === item.id ? colors.text : colors.line, backgroundColor: selected === item.id ? colors.text : colors.card },
            disabled && s.chipDim,
          ]}
          onPress={() => onSelect(item.id)}
        >
          <Text style={{ color: selected === item.id ? colors.bg : colors.text, fontSize: 14 }}>{item.label}</Text>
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
  voiceId, voiceName, fixedVoiceName, toneId, speedStep, cadenceStep, disabled, contained, showSampleVoices,
  voiceNote, voiceFallbackNotice, voiceOnly, split, section,
  onPickVoice, onPickTone, onPickSpeed, onPickCadence,
}: Omit<FullProps, "voiceOnly"> & { voiceOnly?: boolean; section?: Section }) {
  const { colors, type: ty } = useTheme();
  const capabilities = fixedVoiceName ? deliveryCapabilities(voiceId) : { tone: true, speed: true };
  const [genderFilter, setGenderFilter] = useState<GenderFilter>("all");
  const [pitchFilter, setPitchFilter] = useState<PitchFilter>("any");
  const { playing, toggle, stop } = useSample();
  useFocusEffect(useCallback(() => stop, [stop]));
  // stale is intentionally not surfaced here — no "Could not refresh" banner in this panel.
  const { voices, defaultId, ready: voicesReady, error: voicesError } = useVoices();
  const { settings } = useSettings();

  const candidateVoices = showSampleVoices
    ? filterVoicesByLanguage(voices, settings.language)
    : filterVoicesByLanguage(voices.filter((v) => v.generate), settings.language);

  const effectiveId = resolveVoiceId(voiceId, candidateVoices.filter((v) => v.generate)) ?? defaultId;

  useEffect(() => {
    const generatable = candidateVoices.filter((v) => v.generate);
    if (!fixedVoiceName && generatable.length > 0 && effectiveId !== voiceId) {
      onPickVoice(effectiveId);
    }
    // onPickVoice is recreated each render; omit to avoid loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveId, voiceId, candidateVoices.length, fixedVoiceName]);

  const renderVoice = () => {
    const visibleVoices = applyFilters(candidateVoices, genderFilter, pitchFilter);
    return <>
      {fixedVoiceName ? <Text style={ty.muted}>Voice fixed for your account: {fixedVoiceName}</Text> : voiceNote ? <Text style={ty.muted}>{voiceNote}</Text> : !split && (
        <Text style={ty.muted}>Choose a voice — samples are pre-made, so listening is free.</Text>
      )}
      {voiceFallbackNotice ? <Text style={ty.muted}>{voiceFallbackNotice}</Text> : null}

      {!fixedVoiceName && <>
      <ChipRow label="Gender filter" items={GENDER_FILTERS} selected={genderFilter} onSelect={setGenderFilter} chipStyle="filter" />
      <ChipRow label="Pitch filter" items={PITCH_FILTERS} selected={pitchFilter} onSelect={setPitchFilter} chipStyle="filter" />

      <View accessibilityRole="radiogroup" accessibilityLabel="Voice" style={s.list}>
        {visibleVoices.length === 0 && !voicesReady && !voicesError ? (
          <Text style={ty.muted} testID="voices-loading">Loading voices…</Text>
        ) : visibleVoices.length === 0 && voicesError ? (
          <Text style={ty.muted} testID="voices-error">No voices available right now.</Text>
        ) : visibleVoices.length === 0 ? (
          <Text style={ty.muted} testID="voices-empty">No voices match — try All.</Text>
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
      </>}
      {!voiceOnly && !section && capabilities.tone && <ToneSection toneId={toneId} onSelect={onPickTone} disabled={disabled} />}
    </>;
  };

  const speed = !voiceOnly && capabilities.speed && (
    <ChipRow label="Speed" items={SPEED_OPTIONS} selected={speedStep} onSelect={onPickSpeed} disabled={disabled} chipStyle="option" />
  );
  const pauses = !voiceOnly && (
    <ChipRow label="Pauses" items={section ? SHORT_CADENCE_OPTIONS : CADENCE_OPTIONS} selected={cadenceStep} onSelect={onPickCadence} disabled={disabled} chipStyle="option" />
  );

  if (section) {
    return (
      <View testID="delivery-controls" style={[s.panel, s.panelBody, { backgroundColor: colors.bg }]}>
        {section === "voice" ? renderVoice()
          : section === "tone" ? <ToneSection toneId={toneId} onSelect={onPickTone} disabled={disabled} />
          : section === "speed" ? speed : pauses}
      </View>
    );
  }

  if (split) {
    return (
      <>
        <CollapsibleSection title="Voice" summary={fixedVoiceName ?? voiceName} onClose={stop}>
          {renderVoice}
        </CollapsibleSection>
        {speed && (
          <CollapsibleSection title="Speed" summary={resolveSpeed(speedStep).label}>
            {speed}
          </CollapsibleSection>
        )}
        <CollapsibleSection title="Pauses" summary={resolveCadence(cadenceStep).label}>
          {pauses}
        </CollapsibleSection>
      </>
    );
  }

  const children = (
    <>
      {renderVoice()}
      {speed && <><Text style={[ty.muted, s.sectionLabel]}>Speed</Text>{speed}</>}
      {pauses && <><Text style={[ty.muted, s.sectionLabel]}>Pauses</Text>{pauses}</>}
    </>
  );

  // A ScrollView with scrollEnabled=false still clips content to its frame,
  // hiding voices below the fold. Use a plain View when the outer page scrolls.
  if (contained) {
    return (
      <ScrollView testID="contained-delivery-controls" scrollEnabled nestedScrollEnabled style={[s.panel, s.containedPanel, { backgroundColor: colors.bg }]} contentContainerStyle={s.panelBody}>
        {children}
      </ScrollView>
    );
  }

  return (
    <View testID="delivery-controls" style={[s.panel, s.panelBody, { backgroundColor: colors.bg }]}>
      {children}
    </View>
  );
}

function ChipControls(props: Omit<FullProps, "voiceOnly">) {
  const { voiceId, voiceName, fixedVoiceName, toneId, speedStep, cadenceStep, disabled } = props;
  const { colors, type: ty } = useTheme();
  const [open, setOpen] = useState<Section | null>(null);
  const capabilities = fixedVoiceName ? deliveryCapabilities(voiceId) : { tone: true, speed: true };
  const chips: { id: Section; title: string; value: string }[] = [
    { id: "voice", title: "Voice", value: fixedVoiceName ?? voiceName },
    ...(capabilities.tone ? [{ id: "tone" as const, title: "Tone", value: TONES.find((t) => t.id === toneId)?.label ?? toneId }] : []),
    ...(capabilities.speed ? [{ id: "speed" as const, title: "Speed", value: resolveSpeed(speedStep).label }] : []),
    { id: "pauses", title: "Pauses", value: shortCadence(resolveCadence(cadenceStep).label) },
  ];
  // A voice lock can remove the chip whose choices are open.
  const shown = chips.some((c) => c.id === open) ? open : null;

  return (
    <View style={s.chipPanel}>
      <View testID="delivery-chips" style={s.chipBar}>
        {chips.map((c) => (
          <TouchableOpacity
            key={c.id}
            accessibilityRole="button"
            aria-expanded={open === c.id}
            accessibilityLabel={`${c.title}: ${c.value}`}
            disabled={disabled}
            onPress={() => setOpen(open === c.id ? null : c.id)}
            style={[s.barChip, { borderColor: open === c.id ? colors.text : colors.line, backgroundColor: colors.card }, disabled && s.chipDim]}
          >
            <Text style={[ty.muted, s.barTitle]} numberOfLines={1}>{c.title} {open === c.id ? "▲" : "▼"}</Text>
            <Text style={[ty.body, s.barValue]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{c.value}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {/* Keyed, so leaving Voice unmounts its player and stops the sample. */}
      {shown && <Controls key={shown} {...props} section={shown} />}
    </View>
  );
}

export function DeliverySection(props: Props) {
  const {
    voiceId, voiceName, fixedVoiceName, toneId, speedStep, cadenceStep,
    disabled = false, onOpenChange, contained = false,
    initiallyOpen = false, alwaysOpen = false,
    showSampleVoices = false, voiceOnly = false, voiceNote, voiceFallbackNotice,
    onPickVoice,
  } = props;
  const split = !props.voiceOnly && props.split;
  const onPickTone = !props.voiceOnly ? props.onPickTone : () => {};
  const onPickSpeed = !props.voiceOnly ? props.onPickSpeed : () => {};
  const onPickCadence = !props.voiceOnly ? props.onPickCadence : () => {};
  const { colors, type: ty } = useTheme();
  const [open, setOpen] = useState(initiallyOpen);
  const { stop } = useSample();

  const controlProps = {
    voiceId, voiceName, fixedVoiceName, toneId, speedStep, cadenceStep, disabled,
    contained: contained && !alwaysOpen,
    showSampleVoices, voiceOnly, voiceNote, voiceFallbackNotice, split,
    onPickVoice, onPickTone, onPickSpeed, onPickCadence,
  };

  if (split) return <Controls {...controlProps} />;
  if (!props.voiceOnly && props.chips) return <ChipControls {...controlProps} />;

  if (alwaysOpen) {
    return (
      <View>
        <Controls {...controlProps} />
      </View>
    );
  }

  const capabilities = fixedVoiceName ? deliveryCapabilities(voiceId) : { tone: true, speed: true };
  const summary = fixedVoiceName ? [fixedVoiceName, capabilities.tone ? (TONES.find(t => t.id === toneId)?.label ?? toneId) : null, capabilities.speed ? resolveSpeed(speedStep).label : null, resolveCadence(cadenceStep).label].filter(Boolean).join(" · ") : deliveryLabel(voiceName, toneId, speedStep, cadenceStep);
  const close = () => {
    stop();
    setOpen(false);
    onOpenChange?.(false);
  };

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
  chipPanel: { gap: space.sm },
  chipBar: { flexDirection: "row", flexWrap: "nowrap", gap: space.xs },
  barChip: { flex: 1, minWidth: 0, borderWidth: 1, borderRadius: radius.md, paddingVertical: 6, paddingHorizontal: space.xs, alignItems: "center" },
  barTitle: { fontSize: 11 },
  barValue: { fontSize: 14 },
  filterChip: { borderWidth: 1, borderRadius: 20, paddingVertical: 6, paddingHorizontal: 14, justifyContent: "center", alignItems: "center" },
});
