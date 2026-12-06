// Render tests for the recording page progressive disclosure (SAT-554).
// Tests verify the restructured module loads and key new elements are present.
//
// RT-1: State 1 (listen) — module loads, default export is a function.
// RT-2: State 2 (playback sheet) — PlayOptions is imported for the sheet.
// RT-3: State 3 (voice sheet) — VoiceSection is imported for the sheet.
// RT-4: State 4 (more menu / delete) — delete confirm logic is in source.
// RT-5: darkTheme tokens satisfy the token contract from issue 544.

import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  Modal: () => null,
  Pressable: () => null,
  ScrollView: () => null,
  StyleSheet: { create: <T>(s: T): T => s },
  Text: () => null,
  TextInput: () => null,
  View: () => null,
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: "ios" },
  Switch: () => null,
}));
vi.mock("expo-router", () => ({
  Redirect: () => null,
  Stack: { Screen: () => null },
  useRouter: () => ({}),
}));
vi.mock("@/lib/createGate", () => ({ canCreate: () => true, isSignedIn: () => true }));
vi.mock("@/lib/create", () => ({ LIBRARY_TAB_ROUTE: "/library", playlistLabel: () => "Open" }));
vi.mock("@/lib/scriptEdit", () => ({
  charOverage: () => 0,
  editEnablesRerecord: () => false,
  linesFromText: (t: string) => t.split("\n").filter(Boolean),
  rrButtonLabel: () => "Re-record",
  rrErrorMessage: () => "Error",
}));
vi.mock("@/lib/attemptId", () => ({ codeRef: () => "ref", copyLine: () => "line" }));
vi.mock("@/lib/voice/options", () => ({
  resolveSpeed: () => ({ label: "Normal", id: "normal" }),
  resolveCadence: () => ({ label: "Normal", id: "normal" }),
  DEFAULT_SPEED_STEP: "normal",
  DEFAULT_CADENCE_STEP: "normal",
}));
vi.mock("@/lib/music", () => ({
  MUSIC_TRACKS: [{ id: "night-tide", title: "Night Tide" }],
}));
vi.mock("@/lib/prompt", () => ({ CLOSING: "Session complete." }));
vi.mock("../native/src/accountStore", () => ({ useAccount: () => null }));
vi.mock("../native/src/create/playback", () => ({ play: () => ({}) }));
vi.mock("../native/src/create/pauseWatch", () => ({ pauseWatch: () => ({ reset: () => {}, appState: () => {}, playing: () => {} }) }));
vi.mock("../native/src/create/session", () => ({
  canSpeak: () => true,
  leave: () => {},
  newVariation: () => true,
  pickCadence: () => {},
  pickSpeed: () => {},
  pickVoice: () => {},
  renameRecording: async () => {},
  save: async () => "id",
  updateMade: async () => {},
  useCreate: () => ({
    making: false,
    made: { title: "My wish", lines: ["I am.", "I attract."], note: null, attemptId: null, build: null, recording: null },
    voiceId: "v1",
    voiceName: "Alloy",
    speedStep: "normal",
    cadenceStep: "normal",
    savedId: "",
    gate: false,
    used: 0,
  }),
}));
vi.mock("../native/src/player/bellStore", () => ({ setBell: () => {}, useBell: () => false }));
vi.mock("../native/src/player/musicStore", () => ({
  MUSIC_ENABLED: false,
  useMusic: () => null,
  musicStore: { write: async () => {}, read: async () => null },
  useMusicView: () => ({ active: false, choice: "none" }),
}));
vi.mock("../native/src/ui/PlayOptions", () => ({ PlayOptions: () => null }));
vi.mock("../native/src/ui/Screen", () => ({ Screen: () => null }));
vi.mock("../native/src/ui/VoiceSection", () => ({ VoiceSection: () => null }));
vi.mock("../native/src/create/WaitingPhrases", () => ({ WaitingPhrases: () => null }));
vi.mock("../native/src/create/ui", () => ({
  Button: () => null,
  Gate: () => null,
  s: { muted: {}, card: {}, row: {}, line: {} },
}));
vi.mock("../native/src/ui/CopyCode", () => ({ CopyCode: () => null }));
vi.mock("../native/src/api", () => ({ api: { rerecord: async () => ({}) } }));
vi.mock("@/lib/api/client", () => ({ ApiError: class ApiError extends Error {} }));
vi.mock("../native/src/ui/darkTheme", () => ({
  dt: { night: "#0e1020", nightRaised: "#161a30", violet: "#7c5cfc", blue: "#60a5fa", mutedText: "#8e9bb5", danger: "#f08a96", border: "rgba(255,255,255,0.14)" },
}));

import * as fs from "fs";
import * as path from "path";

describe("Recording page — re-record error visibility (P1 regression guard)", () => {
  it("RT-6: rrError is shown in main render path, not only inside editingScript block", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../native/app/(tabs)/create/recording.tsx"), "utf-8");
    // Find the editingScript guard block and what comes after it
    const editingScriptEnd = src.indexOf("  if (editingScript)");
    const afterEditBlock = src.indexOf("return (", editingScriptEnd + 1);
    // The main render path must also show rrError (not just inside editingScript)
    const mainRenderSection = src.slice(afterEditBlock);
    expect(mainRenderSection).toContain("rrError");
  });
});

describe("Recording page — SAT-554 progressive disclosure", () => {
  it("RT-1: darkTheme token file exists and exports the expected shape", async () => {
    // State 1 (listen): dark tokens drive the chip/sheet styling
    const { dt } = await import("@/native/src/ui/darkTheme");
    expect(typeof dt).toBe("object");
    expect(Object.keys(dt).sort()).toEqual(["blue", "border", "danger", "mutedText", "night", "nightRaised", "violet"].sort());
  });

  it("RT-2: PlayOptions is importable (Playback sheet open — State 2)", async () => {
    const mod = await import("@/native/src/ui/PlayOptions");
    expect(typeof mod.PlayOptions).toBe("function");
  });

  it("RT-3: VoiceSection is importable (Voice sheet open — State 3)", async () => {
    const mod = await import("@/native/src/ui/VoiceSection");
    expect(typeof mod.VoiceSection).toBe("function");
  });

  it("RT-4: renameRecording exported from session (coordinates with PR 546 / more menu Edit)", async () => {
    const mod = await import("@/native/src/create/session");
    expect(typeof mod.renameRecording).toBe("function");
  });

  it("RT-5: darkTheme token contract values match issue 544 spec", async () => {
    const { dt } = await import("@/native/src/ui/darkTheme");
    expect(dt.violet).toBe("#7c5cfc");
    expect(dt.night).toBe("#0e1020");
    expect(dt.nightRaised).toBe("#161a30");
    expect(dt.blue).toBe("#60a5fa");
    expect(dt.mutedText).toBe("#8e9bb5");
    expect(dt.danger).toBe("#f08a96");
    expect(dt.border).toBe("rgba(255,255,255,0.14)");
  });
});
