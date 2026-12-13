// Regression tests for Orpheus voices. orpheus-tara is the adult-explicit route provider
// (adultExplicitTtsProvider = "orpheus-tara") and must not appear in the client picker.
// orpheus-leah is the new default for all accounts.
import { describe, expect, it } from "vitest";
import {
  DEFAULT_VOICE_ID,
  ENABLED_VOICES,
  resolveVoice,
} from "@/lib/voices";

describe("config", () => {
  it("default is orpheus-leah (tara moved to adult-explicit route)", () => {
    expect(DEFAULT_VOICE_ID).toBe("orpheus-leah");
  });

  it("orpheus-tara is not in the client picker (adult-explicit only)", () => {
    const v = ENABLED_VOICES.find((vv) => vv.id === "orpheus-tara");
    expect(v).toBeUndefined();
  });

  it("6 enabled Orpheus voices, all generate=true; tara excluded (adult-explicit only), zoe disabled (provider 400)", () => {
    // tara: moved to adult-explicit route — not in the picker.
    // zoe: provider returns HTTP 400 — "Unknown voice 'zoe'".
    const orpheus = ENABLED_VOICES.filter((v) => v.model === "canopylabs/orpheus-3b-0.1-ft");
    expect(orpheus).toHaveLength(6);
    const generatable = orpheus.filter((v) => v.generate);
    expect(generatable).toHaveLength(6);
    const tara = orpheus.find((v) => v.id === "orpheus-tara");
    expect(tara).toBeUndefined();
  });

  it("no voices are adultOnly (Orpheus is visible to all)", () => {
    for (const v of ENABLED_VOICES) {
      expect((v as { adultOnly?: boolean }).adultOnly).toBeFalsy();
    }
  });
});

describe("resolveVoice with Orpheus default", () => {
  it("null id gives orpheus-leah", () => {
    expect(resolveVoice(null).id).toBe("orpheus-leah");
  });

  it("unknown id gives orpheus-leah", () => {
    expect(resolveVoice("unknown-id").id).toBe("orpheus-leah");
  });

  it("stale orpheus-tara id falls back to orpheus-leah (tara no longer in picker)", () => {
    expect(resolveVoice("orpheus-tara").id).toBe("orpheus-leah");
  });

  it("explicit orpheus-leah id returns orpheus-leah", () => {
    expect(resolveVoice("orpheus-leah").id).toBe("orpheus-leah");
  });

  it("standard voice still works (gemini-sulafat)", () => {
    expect(resolveVoice("gemini-sulafat").id).toBe("gemini-sulafat");
  });

  it("resolves every voice id to a generatable voice", () => {
    for (const v of ENABLED_VOICES) {
      expect(resolveVoice(v.id).generate).toBe(true);
    }
  });
});
