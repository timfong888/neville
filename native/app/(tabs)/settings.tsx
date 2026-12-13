import { useCallback, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { DEFAULT_TONE_ID, TONES } from "@/lib/delivery";
import { CADENCE_OPTIONS, DEFAULT_CADENCE_STEP, DEFAULT_SPEED_STEP, SPEED_OPTIONS } from "@/lib/voice/options";
import { useVoices } from "../../src/seams/voiceList";
import { useSample } from "../../src/create/useSample";
import { settings, useSettings, type Settings } from "../../src/seams/settings";
import type { AppearanceMode } from "../../src/seams/settingsCore";
import { isActive } from "../../src/player/nowPlaying";
import { useNowPlaying } from "../../src/player/nowPlayingStore";
import { musicPlayer } from "../../src/seams/music";
import { OptionRow, SmallButton } from "../../src/ui/OptionRow";
import { PlaybackBar } from "../../src/ui/PlaybackBar";
import { Screen } from "../../src/ui/Screen";
import { space } from "../../src/theme";
import { useTheme } from "../../src/appearanceContext";
import { appVersion, gitSha, nativeBuildVersion, SHOW_VOICE_MODEL } from "../../src/config";
import { SettingsFooter } from "../../src/ui/SettingsFooter";
import { filterVoicesByLanguage, resolveVoiceForLanguage, voiceRowNote } from "@/lib/voiceDisplay";
import { useWatchSync } from "../../src/watchSync";
import { describeSummary } from "../../src/watchSyncCore";

const APPEARANCE_OPTIONS: { id: AppearanceMode; label: string; note: string; isDefault?: boolean }[] = [
  { id: "system", label: "System", note: "Follows your device setting", isDefault: true },
  { id: "dark", label: "Dark", note: "Deep space immersive" },
  { id: "light", label: "Light", note: "Calm lavender air" },
];

// Voice, pace and tone: the same options, defaults and wording as the website's Settings page.
export default function SettingsScreen() {
  const { settings: chosen } = useSettings();
  const { voices, defaultId, ready } = useVoices();
  const [note, setNote] = useState("");
  const { playing, error, toggle, stop, clearError } = useSample();
  const np = useNowPlaying();
  const [showMusicDiag, setShowMusicDiag] = useState(false);
  useFocusEffect(useCallback(() => stop, [stop]));

  const save = async (patch: Partial<Settings>, what: string) => {
    clearError();
    const ok = await settings.write(patch);
    setNote(ok ? `Saved. ${what} on this device.` : `${what} for now. This device would not save it, so it resets when you leave.`);
  };

  const filteredVoices = filterVoicesByLanguage(voices, chosen.language);
  const { id: resolvedVoiceId, notice: languageFallbackNotice } = resolveVoiceForLanguage(
    chosen.voiceId,
    voices.map((v) => ({ ...v, generate: v.generate ?? false })),
    chosen.language,
    defaultId,
  );

  const { type } = useTheme();

  return (
    <Screen title="Settings" footer={isActive(np) ? <PlaybackBar np={np} /> : undefined}>
      <Text accessibilityRole="header" style={type.h2}>Delivery</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Speed" style={s.list}>
        <Text style={type.muted}>Speed</Text>
        {SPEED_OPTIONS.map((sp) => (
          <OptionRow key={sp.id} label={sp.label} isDefault={sp.id === DEFAULT_SPEED_STEP} selected={chosen.speedStep === sp.id} onPress={() => save({ speedStep: sp.id }, `${sp.label} speed is set`)} />
        ))}
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel="Pauses" style={s.list}>
        <Text style={type.muted}>Pauses</Text>
        {CADENCE_OPTIONS.map((c) => (
          <OptionRow key={c.id} label={c.label} isDefault={c.id === DEFAULT_CADENCE_STEP} selected={chosen.cadenceStep === c.id} onPress={() => save({ cadenceStep: c.id }, `${c.label} set`)} />
        ))}
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel="Tone" style={s.list}>
        <Text style={type.muted}>Tone</Text>
        {TONES.map((t) => (
          <OptionRow key={t.id} label={t.label} note={t.note} isDefault={t.id === DEFAULT_TONE_ID} selected={chosen.tone === t.id} onPress={() => save({ tone: t.id }, `${t.label} tone is set`)} />
        ))}
      </View>
      <Text style={type.muted}>
        Speed and pauses shape how the recording is read. Tone shapes the script and voice character. Voices differ in how much they follow.
      </Text>

      <Text accessibilityRole="header" style={type.h2}>Language</Text>
      <View style={s.list}>
        <Text style={type.muted}>Voices are shown for the language you choose.</Text>
        <OptionRow
          label="English"
          note="All current voices"
          isDefault
          selected={chosen.language === "en"}
          onPress={() => save({ language: "en" }, "Language set to English")}
        />
      </View>

      <Text accessibilityRole="header" style={type.h2}>Voice</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Voice" style={s.list}>
        {ready
          ? <Text style={type.muted}>{filteredVoices.length} voices. Samples are pre-made, so listening is free.</Text>
          : <Text style={type.muted}>Loading voices…</Text>}
        {languageFallbackNotice ? <Text style={type.muted}>{languageFallbackNotice}</Text> : null}
        {filteredVoices.map((v) => (
          <OptionRow
            key={v.id}
            label={v.name}
            note={[v.generate ? "" : "Sample only", voiceRowNote(v, SHOW_VOICE_MODEL)].filter(Boolean).join(" · ")}
            isDefault={v.id === defaultId}
            selected={resolvedVoiceId === v.id}
            disabled={!v.generate}
            onPress={() => save({ voiceId: v.id }, `${v.name} is your voice`)}
            right={<SmallButton label={playing === v.id ? "Stop" : "Play"} a11y={`${playing === v.id ? "Stop" : "Play"} sample of ${v.name}`} onPress={() => (setNote(""), toggle(v.id, v.sample))} />}
          />
        ))}
      </View>
      <Text accessibilityLiveRegion="polite" style={type.body}>{error || note}</Text>
      <Text style={type.muted}>
        Your choices are kept on this device only. No account is needed. New manifestations are recorded in the voice you choose. Voices marked sample only can be heard here but not chosen yet.
      </Text>

      {Platform.OS === "ios" ? <WatchSection /> : null}

      <SettingsFooter
        version={appVersion}
        buildNumber={nativeBuildVersion}
        sha={gitSha}
        style={[type.muted, s.version]}
        onLongPress={() => setShowMusicDiag((v) => !v)}
      />
      {showMusicDiag ? <MusicDiag /> : null}

      <Text accessibilityRole="header" style={type.h2}>Appearance</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Appearance" style={s.list}>
        {APPEARANCE_OPTIONS.map((o) => (
          <OptionRow
            key={o.id}
            label={o.label}
            note={o.note}
            isDefault={o.isDefault}
            selected={chosen.appearance === o.id}
            onPress={() => save({ appearance: o.id }, `${o.label} appearance set`)}
          />
        ))}
      </View>
    </Screen>
  );
}

// Watch sync section (#691): all recordings sync automatically; this row shows counts and status.
function WatchSection() {
  const { type } = useTheme();
  const { text, state, summary, syncing, syncNow } = useWatchSync();
  if (!state.supported) return null;
  const summaryLine = summary.total > 0 ? describeSummary(summary) : null;
  return (
    <>
      <Text accessibilityRole="header" style={type.h2}>Apple Watch</Text>
      <View style={s.watchRow}>
        <View style={s.watchText}>
          <Text accessibilityLiveRegion="polite" style={type.muted}>{text}</Text>
          {summaryLine ? <Text accessibilityLiveRegion="polite" style={type.muted}>{summaryLine}</Text> : null}
        </View>
        <SmallButton
          label="Sync now"
          a11y="Sync all recordings to your Apple Watch"
          disabled={!state.installed || syncing || !state.reachable}
          onPress={syncNow}
        />
      </View>
    </>
  );
}

function MusicDiag() {
  const { colors } = useTheme();
  const d = musicPlayer.diagnostics();
  return (
    <View style={[s.diag, { backgroundColor: colors.night }]}>
      <Text style={[s.diagText, { color: colors.good }]}>{`hasSession=${d.hasSession} shouldPlay=${d.shouldPlay} loadedPlaying=${d.loadedPlaying} loading=${d.loading ?? "none"}`}</Text>
      {d.events.slice(-10).map((e, i) => (
        <Text key={i} style={[s.diagText, { color: colors.good }]}>{`${e.event} hs=${e.hasSession} sp=${e.shouldPlay} lp=${e.loadedPlaying} #${e.attempt}`}</Text>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  list: { gap: space.sm },
  watchRow: { flexDirection: "row", alignItems: "center", gap: space.md },
  watchText: { flex: 1 },
  version: { textAlign: "center", marginTop: space.lg },
  diag: { padding: space.sm, borderRadius: 6, gap: 2 },
  diagText: { fontFamily: "monospace", fontSize: 10 },
});
