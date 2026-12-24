/**
 * Acceptance tests for issue #100: typed wish is lost after changing voice.
 *
 * Done-when (ticket):
 *   AC-1  The wish, first name, repetition and bell survive a trip to Settings and back.
 *   AC-2  The wish and first name survive a full page reload.
 *   AC-3  Removing the persistence key loses the wish (the fix is load-bearing).
 *
 * Public surface under test: exported functions of draftStore and repetitionStore,
 * which are the data layer the create page reads and writes on every keystroke and mount.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  startingDraft,
  writeDraft,
  clearDraft,
  DRAFT_STORAGE_KEY,
} from "@/lib/draftStore";
import {
  readRepeatMinutes,
  writeRepeatMinutes,
  readBellOn,
  writeBellOn,
  REPEAT_STORAGE_KEY,
  BELL_STORAGE_KEY,
} from "@/lib/repetitionStore";

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  };
});
afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

describe("issue #100: typed draft survives Settings trip", () => {
  it("AC-1: wish, first name, repetition and bell survive Settings and back", () => {
    writeDraft({ want: "I am calm and confident", name: "Tim" });
    writeRepeatMinutes(5);
    writeBellOn(true);

    // Simulate re-mount after Settings trip: startingDraft reads from localStorage.
    const draft = startingDraft("");
    expect(draft.want).toBe("I am calm and confident");
    expect(draft.name).toBe("Tim");
    expect(draft.shared).toBe(false);
    expect(readRepeatMinutes()).toBe(5);
    expect(readBellOn()).toBe(true);
  });

  it("AC-1: bell-off setting survives Settings and back", () => {
    writeBellOn(false);
    expect(readBellOn()).toBe(false);
  });

  it("AC-2: wish and first name survive a full page reload", () => {
    writeDraft({ want: "I run my own business", name: "Ana" });

    // Simulate reload: component re-mounts, startingDraft reads from localStorage.
    const draft = startingDraft("");
    expect(draft.want).toBe("I run my own business");
    expect(draft.name).toBe("Ana");
  });

  it("AC-3: removing the draft key loses the wish — fix is load-bearing", () => {
    writeDraft({ want: "My saved wish", name: "Tim" });
    store.delete(DRAFT_STORAGE_KEY);
    const draft = startingDraft("");
    expect(draft.want).toBe("");
    expect(draft.name).toBe("");
  });

  it("AC-3: readRepeatMinutes returns 0 (default) when the storage key is absent", () => {
    store.delete(REPEAT_STORAGE_KEY);
    expect(readRepeatMinutes()).toBe(0);
  });

  it("AC-3: readBellOn returns true (default on) when the storage key is absent", () => {
    store.delete(BELL_STORAGE_KEY);
    expect(readBellOn()).toBe(true);
  });

  it("AC-1: clearDraft removes the wish so a device-data wipe leaves a clean form", () => {
    writeDraft({ want: "Private wish", name: "Tim" });
    clearDraft();
    const draft = startingDraft("");
    expect(draft.want).toBe("");
    expect(draft.name).toBe("");
  });
});
