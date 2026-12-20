import { useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { TONES } from "@/lib/delivery";
import { CADENCE_OPTIONS, SPEED_OPTIONS, resolveSpeed, resolveCadence } from "@/lib/voice/options";
import { resolveVoice } from "@/lib/voices";
import { settings, useSettings, type Settings } from "../../src/seams/settings";
import type { AppearanceMode } from "../../src/seams/settingsCore";
import { isActive } from "../../src/player/nowPlaying";
import { useNowPlaying } from "../../src/player/nowPlayingStore";
import { musicPlayer } from "../../src/seams/music";
import { OptionRow, SmallButton } from "../../src/ui/OptionRow";
import { DeliverySection } from "../../src/ui/DeliverySection";
import { CollapsibleSection } from "../../src/ui/CollapsibleSection";
import { ToneSection } from "../../src/ui/ToneSection";
import { PlaybackBar } from "../../src/ui/PlaybackBar";
import { Screen } from "../../src/ui/Screen";
import { space } from "../../src/theme";
import { useTheme } from "../../src/appearanceContext";
import { appVersion, gitSha, nativeBuildVersion } from "../../src/config";
import { SettingsFooter } from "../../src/ui/SettingsFooter";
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
  const [note, setNote] = useState("");
  const np = useNowPlaying();
  const [showMusicDiag, setShowMusicDiag] = useState(false);

  const save = async (patch: Partial<Settings>, what: string) => {
    const ok = await settings.write(patch);
    setNote(ok ? `Saved. ${what} on this device.` : `${what} for now. This device would not save it, so it resets when you leave.`);
  };

  const { type } = useTheme();

  return (
    <Screen title="Settings" footer={isActive(np) ? <PlaybackBar np={np} /> : undefined}>
      <CollapsibleSection testID="settings-voice-section" title="Voice" summary={resolveVoice(chosen.voiceId).name}>
        <DeliverySection
          voiceId={chosen.voiceId}
          voiceName={resolveVoice(chosen.voiceId).name}
          toneId={chosen.tone}
          speedStep={chosen.speedStep}
          cadenceStep={chosen.cadenceStep}
          alwaysOpen
          onPickVoice={(id) => void save({ voiceId: id }, `${resolveVoice(id).name} is your voice`)}
          onPickTone={(id) => void save({ tone: id }, `${TONES.find((t) => t.id === id)?.label ?? id} tone is set`)}
          onPickSpeed={(id) => void save({ speedStep: id }, `${id} speed is set`)}
          onPickCadence={(id) => void save({ cadenceStep: id }, `${id} pauses set`)}
          voiceOnly
        />
      </CollapsibleSection>
      <CollapsibleSection testID="settings-tone-section" title="Tone" summary={TONES.find((t) => t.id === chosen.tone)?.label ?? chosen.tone}>
        <ToneSection toneId={chosen.tone} onSelect={(id) => void save({ tone: id }, `${TONES.find((t) => t.id === id)?.label ?? id} tone is set`)} />
      </CollapsibleSection>
      <CollapsibleSection testID="settings-speed-section" title="Speed" summary={resolveSpeed(chosen.speedStep).label}>
        <View accessibilityRole="radiogroup" accessibilityLabel="Speed" style={s.list}>
          {SPEED_OPTIONS.map((o) => (
            <OptionRow key={o.id} label={o.label} selected={chosen.speedStep === o.id} onPress={() => save({ speedStep: o.id }, `${o.id} speed is set`)} />
          ))}
        </View>
      </CollapsibleSection>
      <CollapsibleSection testID="settings-pauses-section" title="Pauses" summary={resolveCadence(chosen.cadenceStep).label}>
        <View accessibilityRole="radiogroup" accessibilityLabel="Pauses" style={s.list}>
          {CADENCE_OPTIONS.map((o) => (
            <OptionRow key={o.id} label={o.label} selected={chosen.cadenceStep === o.id} onPress={() => save({ cadenceStep: o.id }, `${o.id} pauses set`)} />
          ))}
        </View>
      </CollapsibleSection>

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

      <Text accessibilityLiveRegion="polite" style={type.body}>{note}</Text>
      <Text style={type.muted}>
        Your choices are kept on this device only. No account is needed. New manifestations are recorded in the voice you choose.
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
          disabled={!state.installed || syncing}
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
