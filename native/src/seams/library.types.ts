import type { Library, Manifestation } from "@/lib/library/model";

/** A recording as bytes, as `api.manifest()` returns it (`new Uint8Array(recording.audio)`). */
export type AudioBytes = { bytes: Uint8Array; mime: string };

/** What a save changed, so a player can tell a rename from a replaced recording (#728). */
export type LibraryChange = {
  id: string;
  title: string;
  /** True when the item keeps the recording it had before the save: a title or script edit, not new audio. */
  sameAudio: boolean;
};

/**
 * The library saved on this device. Web: the website's own store (localStorage and IndexedDB).
 * Phone: files in the app's documents folder. Screens import `library` from "./library" only.
 */
export interface DeviceLibrary {
  load(): Promise<Library>;
  get(id: string): Promise<Manifestation | null>;
  /** Adds or replaces. `audio` left out keeps the stored recording; `null` removes it. Sets `hasAudio` itself. */
  save(m: Manifestation, audio?: AudioBytes | null): Promise<void>;
  /** Updates the title of an existing item without replacing its script or recording. */
  rename(id: string, title: string): Promise<void>;
  remove(id: string): Promise<void>;
  /** An address a player can open: a file URI on a phone, an object URL on the web. Null with no recording. */
  audioUri(id: string): Promise<string | null>;
  /** Calls `fn` after every change, with what a save changed when the store knows. Returns the unsubscribe. */
  subscribe(fn: (change?: LibraryChange) => void): () => void;
}
