// AT-323 (voices): orpheus-zoe is marked generate:false after the 502 fix.
// AT-4: Orpheus 502 does not leave Zoe selectable without a note.
// AT-6: fails on main (orpheus-zoe currently has generate:true despite constant 502s).

import { describe, expect, it } from "vitest";
import { ENABLED_VOICES, resolveVoice } from "@/lib/voices";

describe("AT-4: Orpheus 502 — orpheus-zoe not selectable without a note (AT-6: fails on main)", () => {
  it("AT-4a: orpheus-zoe has generate:false (not selectable for recording)", () => {
    const zoe = ENABLED_VOICES.find((v) => v.id === "orpheus-zoe");
    if (zoe !== undefined) {
      // Zoe may remain in the list as a sample-only voice, but generate must be false.
      expect(zoe.generate).toBe(false);
    }
    // Zoe removed entirely also satisfies the requirement — test passes either way.
  });

  it("AT-4b: resolveVoice('orpheus-zoe') returns a different voice (falls back to default)", () => {
    // A stale device choice of 'orpheus-zoe' must not resolve to a 502-returning voice.
    const resolved = resolveVoice("orpheus-zoe");
    expect(resolved.id).not.toBe("orpheus-zoe");
    expect(resolved.generate).toBe(true);
  });

  it("AT-4c: orpheus-leah is unaffected and still generate:true; orpheus-tara is not in the picker (adult-explicit route)", () => {
    const leah = ENABLED_VOICES.find((vv) => vv.id === "orpheus-leah");
    expect(leah, "orpheus-leah should still be enabled").toBeDefined();
    expect(leah!.generate).toBe(true);
    // tara is the adultExplicitTtsProvider and must not appear in the client picker.
    const tara = ENABLED_VOICES.find((vv) => vv.id === "orpheus-tara");
    expect(tara, "orpheus-tara must not be in ENABLED_VOICES").toBeUndefined();
  });
});
