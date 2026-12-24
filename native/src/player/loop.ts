// The Player's loop control (#157). Framework-free, so the repo's unit tests can run it.
//   off: the item plays, repeats for the chosen minutes, then stops (as before).
//   one: the open item repeats until stopped.
//   all: the Library's recordings play in the order it shows them, from the open item, and the
//        first starts again after the last. The audio engine does the wrap (loop "all"), so it
//        carries on with the screen locked.
import type { KV } from "../seams/kv.types";
import { watchSettingsChanged } from "./watchSettingsEvents";

export type LoopMode = "off" | "one" | "all";
export const LOOP_MODES: readonly LoopMode[] = ["off", "one", "all"];
export const DEFAULT_LOOP: LoopMode = "off";
/** Not one of the website's `nv_` keys: the website has its own Repeat setting. */
export const LOOP_KEY = "nvn_loop";
/** Default gap between manifestations, in ms (normal setting). */
export const DEFAULT_GAP_MS = 4000;
/** @deprecated Use DEFAULT_GAP_MS or the gap store. */
export const LOOP_GAP_MS = DEFAULT_GAP_MS;

/** Gap length options stored with the bell setting (Short / Normal / Long). */
export const GAP_LENGTH_OPTIONS = [2000, 4000, 8000] as const;
export type GapMs = typeof GAP_LENGTH_OPTIONS[number];
export const GAP_KEY = "nvn_loop_gap";

export const parseGapMs = (v: string | null | undefined): GapMs => {
  const n = Number(v);
  return (GAP_LENGTH_OPTIONS as readonly number[]).includes(n) ? (n as GapMs) : DEFAULT_GAP_MS;
};

export function makeGapStore(kv: KV) {
  return {
    async read(): Promise<GapMs> { return parseGapMs(await kv.get(GAP_KEY)); },
    write: (ms: GapMs): Promise<boolean> => kv.set(GAP_KEY, String(ms)),
  };
}

export const parseLoop = (v: string | null | undefined): LoopMode => LOOP_MODES.find((m) => m === v) ?? DEFAULT_LOOP;

/** The Player's gap clip names. The Library loop has its own, so neither frees the other's clip on the web. */
export const playerGapName = (looping: boolean, bell: boolean) => `player-gap${looping ? "-loop" : ""}${bell ? "-bell" : ""}.wav`;
export const PLAYLIST_GAP_NAME = "playlist-gap.wav";
/** The Library loop's and the Create recording loop's gap clips: one name per bell choice, so neither clip replaces the other. */
export const playlistGapName = (bell: boolean) => (bell ? "playlist-gap-bell.wav" : PLAYLIST_GAP_NAME);
export const createGapName = (bell: boolean) => `create-gap${bell ? "-bell" : ""}.wav`;

/** A soft bell in the gap between recordings (#177). One choice for the Library loop and the Create recording loop. */
export const BELL_KEY = "nvn_loop_bell";
export const DEFAULT_BELL = true;
export const parseBell = (v: string | null | undefined): boolean => (v === "off" ? false : v === "on" ? true : DEFAULT_BELL);

/** The Player has Off and One. "All" starts from the Library, so a stored All (PR 158) reads as Off. */
export const playerLoop = (v: string | null | undefined): LoopMode => (parseLoop(v) === "one" ? "one" : "off");

/** Home has Off, All, and One (#812). An old stored value that is not a known mode
 *  reads as "all", the smart default, so an upgrade never leaves the listener stuck. */
export const homeLoop = (v: string | null | undefined): LoopMode =>
  v === "off" ? "off" : v === "one" ? "one" : "all";

export function makeLoopStore(kv: KV) {
  return {
    async read(): Promise<LoopMode> {
      return parseLoop(await kv.get(LOOP_KEY));
    },
    /** False when the device refused the write. */
    async write(mode: LoopMode): Promise<boolean> {
      const saved = await kv.set(LOOP_KEY, mode);
      if (saved) watchSettingsChanged();
      return saved;
    },
  };
}

export function makeBellStore(kv: KV) {
  return {
    async read(): Promise<boolean> {
      return parseBell(await kv.get(BELL_KEY));
    },
    /** False when the device refused the write. */
    write: (on: boolean): Promise<boolean> => kv.set(BELL_KEY, on ? "on" : "off"),
  };
}

export type LoopItem<T> = { id: string; src: T; title: string };

/**
 * The clips for "one" and "all", in play order, each followed by `gap`, and the items in that order.
 * `items` is the Library's recordings in shown order. `opened` stands in when it is not among them.
 */
export function loopQueue<T>(mode: "one" | "all", items: LoopItem<T>[], openedId: string, gap: T, opened?: LoopItem<T>): { clips: T[]; items: LoopItem<T>[] } {
  const at = items.findIndex((i) => i.id === openedId);
  const first = at >= 0 ? items[at] : opened;
  const order = mode === "one" || !first ? (first ? [first] : []) : at >= 0 ? [...items.slice(at), ...items.slice(0, at)] : [first];
  return { clips: order.flatMap((i) => [i.src, gap]), items: order };
}
