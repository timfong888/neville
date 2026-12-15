/**
 * AT-707-P1-1: pickTone is a per-creation override — it must NOT write to Settings.
 * Settings stays the default; the tone chosen on Create applies to that request only.
 */

const mockSettingsWrite = jest.fn().mockResolvedValue(true);
const mockSettingsRead = jest.fn().mockResolvedValue({
  voiceId: "v1",
  tone: "calm",
  speedStep: "slower",
  cadenceStep: "natural",
  language: "en",
  pace: "slow",
  appearance: "system",
});
const mockSettingsSubscribe = jest.fn().mockReturnValue(() => {});

jest.mock("../../src/seams/settings", () => ({
  settings: {
    write: mockSettingsWrite,
    read: mockSettingsRead,
    subscribe: mockSettingsSubscribe,
  },
  useSettings: () => ({
    settings: { tone: "calm", voiceId: "v1", language: "en", speedStep: "slower", cadenceStep: "natural", appearance: "system" },
    ready: true,
  }),
  DEFAULT_SETTINGS: { tone: "calm" },
}));

jest.mock("../../src/seams/kv", () => ({
  kv: { get: jest.fn().mockResolvedValue(null), set: jest.fn(), remove: jest.fn() },
}));

jest.mock("@/lib/delivery", () => ({
  DEFAULT_TONE_ID: "calm",
  resolveTone: (id: string) => ({ id, label: id }),
}));

jest.mock("@/lib/voice/options", () => ({
  DEFAULT_SPEED_STEP: "slower",
  DEFAULT_CADENCE_STEP: "natural",
  resolveSpeed: (id: string) => ({ id }),
  resolveCadence: (id: string) => ({ id }),
}));

jest.mock("../../src/seams/voiceConstants", () => ({ FALLBACK_VOICE_ID: "v1" }));
jest.mock("@/lib/voices", () => ({ resolveVoice: (id: string) => ({ id, name: "Voice" }) }));
jest.mock("../../src/profileNameStore", () => ({ getFirstName: () => "" }));
jest.mock("../../src/config", () => ({ PAYWALL_ENABLED: false }));
jest.mock("../../src/api", () => ({ api: { manifest: jest.fn(), rerecord: jest.fn() } }));

import { pickTone } from "../../src/create/session";
import { toManifestation } from "@/lib/create";

const MADE_STUB = {
  title: "Test",
  lines: ["line"],
  note: "",
  recording: null,
  attemptId: "a1",
};

beforeEach(() => {
  mockSettingsWrite.mockClear();
});

it("pickTone does not write to settings (AT-707-P1-1)", () => {
  pickTone("energetic");
  expect(mockSettingsWrite).not.toHaveBeenCalled();
});

it("pickTone does not return a Promise (it is sync)", () => {
  const result = pickTone("soft");
  expect(result).toBeUndefined();
});

it("AT-707-P1-1b: toManifestation includes tone when wish carries it", () => {
  const wish = { want: "I am calm", name: "Alex", speedStep: "slower", cadenceStep: "natural", tone: "energetic" };
  const m = toManifestation(MADE_STUB, wish, "id1");
  expect(m.tone).toBe("energetic");
});

it("AT-707-P1-1b: toManifestation omits tone when wish does not carry it", () => {
  const wish = { want: "I am calm", name: "Alex" };
  const m = toManifestation(MADE_STUB, wish, "id1");
  expect("tone" in m).toBe(false);
});

it("AT-707-P1-save: toManifestation uses made delivery settings over wish (re-record after delivery change)", () => {
  const madeWithDelivery = {
    ...MADE_STUB,
    tone: "energetic" as const,
    speedStep: "faster" as const,
    cadenceStep: "short" as const,
  };
  const wish = { want: "I am calm", name: "Alex", speedStep: "slower", cadenceStep: "natural", tone: "calm" };
  const m = toManifestation(madeWithDelivery, wish, "id-rerecord");
  expect(m.tone).toBe("energetic");
  expect(m.speedStep).toBe("faster");
  expect(m.cadenceStep).toBe("short");
});
