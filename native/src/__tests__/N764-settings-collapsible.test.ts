import { readFileSync } from "node:fs";
import { join } from "node:path";

const SETTINGS_SRC = readFileSync(join(__dirname, "../../app/(tabs)/settings.tsx"), "utf8");

describe("N764 Settings collapsible sections", () => {
  it("has a collapsible Voice section", () => {
    expect(SETTINGS_SRC).toContain('testID="settings-voice-section"');
  });

  it("has a collapsible Tone section", () => {
    expect(SETTINGS_SRC).toContain('testID="settings-tone-section"');
  });

  it("has a collapsible Speed section", () => {
    expect(SETTINGS_SRC).toContain('testID="settings-speed-section"');
  });

  it("has a collapsible Pauses section", () => {
    expect(SETTINGS_SRC).toContain('testID="settings-pauses-section"');
  });

  it("does not show sample-only voices", () => {
    expect(SETTINGS_SRC).not.toContain("showSampleVoices");
  });

  it("uses CollapsibleSection component", () => {
    expect(SETTINGS_SRC).toContain("CollapsibleSection");
  });
});
