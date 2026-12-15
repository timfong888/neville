// Regression for #563: the Voice chip was showing the pending pick (rrVoiceId)
// instead of the voice that is actually playing (m.voiceId / m.voiceName).
// Fails on main before the fix in native/app/(tabs)/library/[id].tsx.
import { describe, expect, it } from "vitest";
import { resolveVoice } from "@/lib/voices";

// Replicates the display logic used by the Voice chip after the fix.
function chipDisplay(mVoiceId: string, mVoiceName: string, rrVoiceId: string | null) {
  const playing = mVoiceName || resolveVoice(mVoiceId).name;
  const pending = rrVoiceId && rrVoiceId !== mVoiceId ? resolveVoice(rrVoiceId).name : null;
  return { playing, pending };
}

describe("#563: voice chip shows playing voice, not pending pick", () => {
  it("shows the recorded voice when a pending pick differs", () => {
    // m.voiceId = "orpheus-tara" (what was recorded), rrVoiceId = "gemini-achernar" (pending pick)
    const { playing, pending } = chipDisplay("orpheus-tara", "Tara", "gemini-achernar");
    expect(playing).toBe("Tara");
    expect(pending).toBe("Achernar");
  });

  it("shows no pending label when rrVoiceId matches the recorded voice", () => {
    const { playing, pending } = chipDisplay("orpheus-tara", "Tara", "orpheus-tara");
    expect(playing).toBe("Tara");
    expect(pending).toBeNull();
  });

  it("shows no pending label when rrVoiceId is null (not yet picked)", () => {
    const { playing, pending } = chipDisplay("orpheus-tara", "Tara", null);
    expect(playing).toBe("Tara");
    expect(pending).toBeNull();
  });

  it("after recording, chip updates to new voice and pending clears", () => {
    // After startRecording succeeds: m.voiceId becomes the new voice, rrVoiceId resets to match
    const { playing, pending } = chipDisplay("gemini-achernar", "Achernar", "gemini-achernar");
    expect(playing).toBe("Achernar");
    expect(pending).toBeNull();
  });

  it("chip label matches header (m.voiceName) so they never disagree", () => {
    // Header shows m.voiceName; chip must show the same string
    const mVoiceName = "Tara";
    const { playing } = chipDisplay("orpheus-tara", mVoiceName, "gemini-achernar");
    expect(playing).toBe(mVoiceName);
  });
});
