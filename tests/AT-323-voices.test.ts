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

  it("AT-4c: other Orpheus voices (tara, leah) are unaffected and still generate:true", () => {
    for (const id of ["orpheus-tara", "orpheus-leah"]) {
      const v = ENABLED_VOICES.find((vv) => vv.id === id);
      expect(v, `${id} should still be enabled`).toBeDefined();
      expect(v!.generate).toBe(true);
    }
  });
});
