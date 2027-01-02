import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DRAFT_STORAGE_KEY, clearDraft, hasDraft, readDraft, startingDraft, wantOver, writeDraft } from "@/lib/draftStore";

// A minimal browser: localStorage only, as the create page uses it.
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

describe("the wish draft (#100)", () => {
  it("keeps the typed wish and name across leaving the page and coming back", () => {
    writeDraft({ want: "A small house by the sea", name: "Tim" });
    // Settings is a separate page: the create page mounts again from nothing.
    expect(startingDraft("")).toEqual({ want: "A small house by the sea", name: "Tim", shared: false });
  });
  it("starts empty when nothing was typed", () => {
    expect(startingDraft("")).toEqual({ want: "", name: "", shared: false });
  });
  it("a shared link fills the form without replacing the listener's own draft", () => {
    writeDraft({ want: "My own wish", name: "Tim" });
    expect(startingDraft("?w=Their%20wish&n=Ana")).toEqual({ want: "Their wish", name: "Ana", shared: true });
    expect(readDraft()).toEqual({ want: "My own wish", name: "Tim" });
  });
  it("clearing both fields removes the draft", () => {
    writeDraft({ want: "x", name: "y" });
    writeDraft({ want: "", name: "" });
    expect(store.has(DRAFT_STORAGE_KEY)).toBe(false);
  });
  it("deleting device data removes the draft, so the next person sees an empty form", () => {
    writeDraft({ want: "A private wish", name: "Tim" });
    expect(hasDraft()).toBe(true);
    clearDraft();
    expect(hasDraft()).toBe(false);
    expect(startingDraft("")).toEqual({ want: "", name: "", shared: false });
  });
  it("keeps the whole wish, caps the name, and ignores a corrupt or blocked store", () => {
    writeDraft({ want: "w".repeat(400), name: "n".repeat(60) });
    expect(readDraft()).toEqual({ want: "w".repeat(400), name: "n".repeat(40) });
    expect(startingDraft(`?w=${"s".repeat(400)}`).want).toBe("s".repeat(400));
    store.set(DRAFT_STORAGE_KEY, "{not json");
    expect(readDraft()).toEqual({ want: "", name: "" });
    (globalThis as { window?: unknown }).window = {
      get localStorage(): never {
        throw new Error("blocked");
      },
    };
    expect(readDraft()).toEqual({ want: "", name: "" });
    expect(() => writeDraft({ want: "a", name: "" })).not.toThrow();
  });
});

it("a wish that fits only once its line breaks count as one comes back exactly as typed (#1052)", () => {
  const typed = "I am calm.\n\n\n".repeat(22);
  expect([typed.length > 280, wantOver(typed)]).toEqual([true, 0]);
  const disk = new Map<string, string>();
  (globalThis as { window?: unknown }).window = { localStorage: { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => void disk.set(k, v) } };
  writeDraft({ want: typed, name: "" });
  expect(readDraft().want).toBe(typed);
});
