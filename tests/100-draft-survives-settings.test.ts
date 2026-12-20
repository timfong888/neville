/**
 * Regression for #100: typed wish lost after changing voice in Settings.
 *
 * The create page stores wish and first name in localStorage via draftStore.
 * Repetition and bell were already persisted via repetitionStore.
 * This test proves all four survive a navigation to Settings and back (a full
 * re-mount), and that removing the persistence breaks the round-trip.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startingDraft, writeDraft, clearDraft, DRAFT_STORAGE_KEY } from "@/lib/draftStore";
import { readRepeatMinutes, writeRepeatMinutes, readBellOn, writeBellOn, REPEAT_STORAGE_KEY, BELL_STORAGE_KEY } from "@/lib/repetitionStore";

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

describe("issue 100: form state survives a trip to Settings", () => {
  it("wish, name, repetition and bell all survive Settings and back", () => {
    // User types a wish and name, picks repetition 5 min with bell on.
    writeDraft({ want: "I am calm and confident", name: "Tim" });
    writeRepeatMinutes(5);
    writeBellOn(true);

    // User taps "Change" on the voice row → navigates to /settings#voice.
    // The create page unmounts. When they come back, it re-mounts from scratch.
    const draft = startingDraft("");
    expect(draft.want).toBe("I am calm and confident");
    expect(draft.name).toBe("Tim");
    expect(draft.shared).toBe(false);
    expect(readRepeatMinutes()).toBe(5);
    expect(readBellOn()).toBe(true);
  });

  it("wish and name survive a full page reload", () => {
    writeDraft({ want: "I run my own business", name: "Ana" });

    // Simulate reload: the component re-mounts, startingDraft reads localStorage.
    const draft = startingDraft("");
    expect(draft.want).toBe("I run my own business");
    expect(draft.name).toBe("Ana");
  });

  it("without the draft store, wish and name would be lost (the fix is load-bearing)", () => {
    writeDraft({ want: "My saved wish", name: "Tim" });
    // If the stored data is absent (e.g. cleared by the OS or a wipe), the draft is empty on re-mount.
    store.delete(DRAFT_STORAGE_KEY);
    const draft = startingDraft("");
    expect(draft.want).toBe("");
    expect(draft.name).toBe("");
  });

  it("written repetition minutes and bell-off flag can be read back", () => {
    writeRepeatMinutes(10);
    writeBellOn(false);

    expect(readRepeatMinutes()).toBe(10);
    expect(readBellOn()).toBe(false);
  });

  it("a shared link does not overwrite the user's draft", () => {
    writeDraft({ want: "My own wish", name: "Tim" });
    // Someone opens a shared link: the form shows the shared wish, but the draft stays.
    const shared = startingDraft("?w=Shared%20wish&n=Other");
    expect(shared.want).toBe("Shared wish");
    expect(shared.name).toBe("Other");
    expect(shared.shared).toBe(true);
    // The stored draft is untouched.
    const own = startingDraft("");
    expect(own.want).toBe("My own wish");
    expect(own.name).toBe("Tim");
  });

  it("clearDraft removes the wish so a device-data wipe leaves a clean form", () => {
    writeDraft({ want: "Private wish", name: "Tim" });
    clearDraft();
    const draft = startingDraft("");
    expect(draft.want).toBe("");
    expect(draft.name).toBe("");
  });

  it("readRepeatMinutes returns 0 when the storage key is absent", () => {
    store.delete(REPEAT_STORAGE_KEY);
    expect(readRepeatMinutes()).toBe(0);
  });

  it("readBellOn returns true (default on) when the storage key is absent", () => {
    store.delete(BELL_STORAGE_KEY);
    expect(readBellOn()).toBe(true);
  });
});
