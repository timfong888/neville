// NEV-60 (#928), criterion 4: the saved recording carries the tone on screen, also when the tone
// change cannot change the audio and so Record saves without a re-record.
import { describe, it, expect, vi } from "vitest";

const { keepAndSave } = vi.hoisted(() => ({ keepAndSave: vi.fn().mockResolvedValue({ ok: true }) }));

vi.mock("@/native/src/accountStore", () => ({
  currentView: () => ({ account: null, checked: true }),
}));
vi.mock("@/native/src/api", () => ({
  api: {
    manifest: vi.fn().mockResolvedValue({
      source: "ai", title: "Calm", lines: ["I am calm."], audio: new ArrayBuffer(8), mime: "audio/wav",
      voiceId: "orpheus-leah",
    }),
    clientEvent: vi.fn(),
  },
}));
vi.mock("@/native/src/config", () => ({ PAYWALL_ENABLED: false }));
vi.mock("@/native/src/seams/kv", () => ({
  kv: { get: vi.fn().mockResolvedValue(null), set: vi.fn().mockResolvedValue(true), remove: vi.fn().mockResolvedValue(true) },
}));
vi.mock("@/native/src/seams/library", () => ({
  library: { save: vi.fn(), subscribe: vi.fn(() => () => {}) },
}));
vi.mock("@/native/src/create/saveRecovery", () => ({ keepAndSave }));
vi.mock("@/native/src/profileNameStore", () => ({ getFirstName: () => "" }));
vi.mock("@/native/src/seams/settings", () => ({
  settings: {
    read: vi.fn().mockResolvedValue({
      voiceId: "orpheus-leah", pace: "slow", tone: "calm", speedStep: "slower", cadenceStep: "natural",
    }),
    write: vi.fn().mockResolvedValue(true),
    subscribe: vi.fn(() => () => {}),
  },
}));

import { create, edit, getCreateState, pickTone, save } from "@/native/src/create/session";

describe("AT-928-4: the chosen tone is saved with the recording", () => {
  it("keeps a tone picked on Review when Record saves the same audio", async () => {
    edit({ want: "I am calm" });
    expect(create()).toBe(true);
    await vi.waitFor(() => expect(getCreateState().made?.recording).toBeTruthy());

    pickTone("sleep");
    await save();

    expect(keepAndSave).toHaveBeenCalledWith(
      expect.objectContaining({ variation: expect.objectContaining({ tone: "sleep" }) }),
    );
  });
});
