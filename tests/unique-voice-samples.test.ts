// Regression guard: every enabled voice must have its own sample file.
// A shared sample causes users to hear the same audio for different voice choices.
// This test fails on the main branch before fix #565 (all Orpheus voices share
// orpheus-tara.mp3).

import { describe, expect, it } from "vitest";
import { ENABLED_VOICES } from "@/lib/voices";

describe("voice samples", () => {
  it("no two enabled voices share a sample file", () => {
    const seen = new Map<string, string>();
    const duplicates: string[] = [];
    for (const v of ENABLED_VOICES) {
      const prior = seen.get(v.sample);
      if (prior) {
        duplicates.push(`${v.id} and ${prior} both use ${v.sample}`);
      } else {
        seen.set(v.sample, v.id);
      }
    }
    expect(duplicates, "duplicate sample paths found").toEqual([]);
  });
});
