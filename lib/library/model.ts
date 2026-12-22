// Framework-free: no Next, React or browser APIs, so a native app and the
// server store can import it. The saved library: manifestations and playlists.
import type { ToneId } from "../delivery";

export const VARIATION_DURATIONS = [3, 5, 10] as const;
export type VariationDuration = (typeof VARIATION_DURATIONS)[number];

/** "I am" focus text max length (enforced both on input and server boundary). */
export const MAX_FOCUS = 120;

/** Word budget (approximate spoken words) for each duration choice. */
export const DURATION_WORD_BUDGET: Record<VariationDuration, number> = { 3: 360, 5: 600, 10: 1200 };

/**
 * A recording already in the account's storage, named by its key: the account
 * library adopts it in place rather than uploading the bytes again, and a device
 * library fetches it from `url`. /api/deepen hands one out when a recording is
 * too long for a single response.
 */
export type StoredAudio = { key: string; url: string; mime: string };

export function isStoredAudio(a: unknown): a is StoredAudio {
  return !!a && typeof a === "object" && typeof (a as StoredAudio).key === "string" && typeof (a as StoredAudio).url === "string";
}

export type Manifestation = {
  id: string;
  /** Generated from the wish; editable. */
  title: string;
  /** What the person typed. */
  want: string;
  firstName: string;
  /** The script, one spoken line per entry. */
  lines: string[];
  voiceId: string;
  voiceName: string;
  /** True when a recording is stored with it. False plays the device's own voice. */
  hasAudio: boolean;
  createdAt: number;
  updatedAt: number;
  /** Speed step chosen when this recording was made. Re-record reuses it. */
  speedStep?: string;
  /** Cadence step chosen when this recording was made. Re-record reuses it. */
  cadenceStep?: string;
  /**
   * Where each line starts as a share (0–1) of the whole recording, from the
   * actual audio timing (X-Line-Starts). When present, used in place of the
   * character-count estimate from lineStarts(lines). Absent for old recordings.
   */
  lineStarts?: number[];
  /**
   * Where each line's speech ends as a share (0–1) of the whole recording, before
   * the trailing inter-line pause. Absent for old recordings.
   */
  lineEnds?: number[];
  /** Id of the source recording this is a variation of. Absent for originals. */
  parentId?: string;
  /** "I am …" focus text for this variation. */
  focus?: string;
  /** Duration choice that was used to generate this variation. */
  durationMinutes?: VariationDuration;
  /** How many times the script has been edited. 0 for new items or items created before N445. */
  editCount?: number;
  /** Tone used when this variation was generated. Absent for recordings created before tone was added. */
  tone?: ToneId;
  /** When the last successful recording was saved. Absent for items recorded before N761. */
  recordedAt?: number;
  /** True when the script was edited after the last recording, so the banner persists across navigation. Cleared on successful re-record. */
  hasUnrecordedEdit?: boolean;
};

/** A named, ordered set of manifestations. */
export type Playlist = {
  id: string;
  name: string;
  itemIds: string[];
  createdAt: number;
  updatedAt: number;
};

export type Library = { manifestations: Manifestation[]; playlists: Playlist[] };

export const EMPTY_LIBRARY: Library = { manifestations: [], playlists: [] };

export const MAX_TITLE = 80;
export const MAX_LINE = 400;

/** "Recording done." message shown after a new recording is created (N445-3). */
export function doneMessage(editCount: number | undefined): string {
  return `Recording done.${editCount ? `  Edits: ${editCount}` : ""}`;
}
export const MAX_LINES = 40;
export const MAX_PLAYLIST_NAME = 60;
export const MAX_PLAYLIST_ITEMS = 100;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for the id format the server accepts. */
export function isUuid(s: unknown): s is string {
  return typeof s === "string" && UUID.test(s);
}

/**
 * Always a version-4 UUID, which the account store requires. Browsers without
 * crypto.randomUUID (older Safari, plain-http pages) get one built from
 * getRandomValues, or from Math.random as a last resort.
 */
export function newId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string; getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function cleanTitle(s: string): string {
  return s.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
}

/** Returns a new manifestation with only title and updatedAt changed, or null if the cleaned title is empty. */
export function applyRename(m: Manifestation, rawTitle: string, now = Date.now()): Manifestation | null {
  const cleaned = cleanTitle(rawTitle);
  if (!cleaned) return null;
  return { ...m, title: cleaned, updatedAt: now };
}

/** Script text from an editor: one line per non-empty row, capped. */
export function linesFromText(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim().slice(0, MAX_LINE))
    .filter(Boolean)
    .slice(0, MAX_LINES);
}

/** Replaces the measured timing: it belongs to one recording, so what is not given is cleared. */
export function withRecordingTiming(m: Manifestation, lineStarts?: number[], lineEnds?: number[]): Manifestation {
  return { ...m, lineStarts, lineEnds };
}

export function sameLines(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((l, i) => l === b[i]);
}

/** Newest first: the order of the library list and of "Play all". */
export function newestFirst(ms: Manifestation[]): Manifestation[] {
  return [...ms].sort((a, b) => b.createdAt - a.createdAt);
}

/** Ensure the "I am" prefix rule: trims, lower-cases the check, prepends if missing. */
export function normaliseFocus(raw: string): string {
  const t = raw.trim();
  if (!t) return "I am";
  return /^i am\b/i.test(t) ? t : `I am ${t}`;
}

/** Default focus derived from a recording's title. */
export function defaultFocus(title: string): string {
  return normaliseFocus(title);
}

/**
 * Max chars the Deepen route accepts as source text.
 * Covers a full library script: MAX_LINES lines of MAX_LINE chars each, joined with spaces.
 * (40 × 401 − 1 = 16,039; we use 40 × (MAX_LINE + 1) for a clean formula.)
 */
export const MAX_DEEPEN_SOURCE_CHARS = MAX_LINES * (MAX_LINE + 1);

/** True when the recording has actual script lines; false when deepenSourceText falls back to the original wish. */
export function deepenHasScript(m: Pick<Manifestation, "lines">): boolean {
  return m.lines?.some(l => l.trim().length > 0) ?? false;
}

/** The text Deepen sends as `want`: the recording's current script, not its original wish. Falls back to `want` when lines are empty. Never cut: see deepenTooLongNote. */
export function deepenSourceText(m: Pick<Manifestation, "lines" | "want">): string {
  return m.lines?.some(l => l.trim().length > 0)
    ? m.lines.map(l => l.trim()).filter(l => l.length > 0).join(" ")
    : (m.want ?? "").trim();
}

/** Why Deepen cannot send this source, or null when it can. Clients show it instead of making the request, so nothing is charged. */
export function deepenTooLongNote(source: string): string | null {
  if (source.length <= MAX_DEEPEN_SOURCE_CHARS) return null;
  return `This script is too long to Deepen (${source.length} characters; the limit is ${MAX_DEEPEN_SOURCE_CHARS}). Shorten it, then try again. You have not been charged.`;
}

/**
 * Group items for Library display: originals with their variations nested.
 * Variations whose parent no longer exists are shown as standalones.
 */
export type LibraryGroup = { item: Manifestation; variations: Manifestation[] };

export function groupByParent(ms: Manifestation[]): LibraryGroup[] {
  const sorted = newestFirst(ms);
  const byId = new Map(sorted.map((m) => [m.id, m]));
  const variationIds = new Set(sorted.filter((m) => m.parentId && byId.has(m.parentId)).map((m) => m.id));
  const childrenOf = new Map<string, Manifestation[]>();
  for (const m of sorted) {
    if (m.parentId && byId.has(m.parentId)) {
      const arr = childrenOf.get(m.parentId) ?? [];
      arr.push(m);
      childrenOf.set(m.parentId, arr);
    }
  }
  const groups: LibraryGroup[] = [];
  for (const m of sorted) {
    if (variationIds.has(m.id)) continue;
    groups.push({ item: m, variations: childrenOf.get(m.id) ?? [] });
  }
  return groups;
}

export function makePlaylist(name: string, now = Date.now()): Playlist {
  return {
    id: newId(),
    name: cleanTitle(name).slice(0, MAX_PLAYLIST_NAME) || "My playlist",
    itemIds: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function renamePlaylist(p: Playlist, name: string, now = Date.now()): Playlist {
  const n = cleanTitle(name).slice(0, MAX_PLAYLIST_NAME);
  return n ? { ...p, name: n, updatedAt: now } : p;
}

/** Adds once; a manifestation already in the playlist stays where it is. */
export function addItem(p: Playlist, id: string, now = Date.now()): Playlist {
  if (p.itemIds.includes(id) || p.itemIds.length >= MAX_PLAYLIST_ITEMS) return p;
  return { ...p, itemIds: [...p.itemIds, id], updatedAt: now };
}

export function removeItem(p: Playlist, index: number, now = Date.now()): Playlist {
  if (index < 0 || index >= p.itemIds.length) return p;
  return { ...p, itemIds: p.itemIds.filter((_, i) => i !== index), updatedAt: now };
}

/** Moves the item at `index` by `by` places (-1 up, +1 down), clamped to the ends. */
export function moveItem(p: Playlist, index: number, by: number, now = Date.now()): Playlist {
  const to = Math.max(0, Math.min(p.itemIds.length - 1, index + by));
  if (index < 0 || index >= p.itemIds.length || to === index) return p;
  const ids = [...p.itemIds];
  const [it] = ids.splice(index, 1);
  ids.splice(to, 0, it);
  return { ...p, itemIds: ids, updatedAt: now };
}

/** The manifestations a playlist plays, in order, skipping any since deleted. */
export function resolveItems(p: Playlist, ms: Manifestation[]): Manifestation[] {
  const byId = new Map(ms.map((m) => [m.id, m]));
  return p.itemIds.map((id) => byId.get(id)).filter((m): m is Manifestation => !!m);
}

/**
 * When a recording is deleted from an active session, finds the next
 * play-order position (starting from `afterPos + 1`, wrapping) where the
 * item id is still in `knownIds`. Returns -1 when every item is deleted.
 * Used by PlaylistPlayer to skip the playing item immediately on deletion.
 */
export function nextValidPlayPos(afterPos: number, order: number[], itemIds: string[], knownIds: Set<string>): number {
  for (let i = 1; i <= order.length; i++) {
    const p = (afterPos + i) % order.length;
    if (knownIds.has(itemIds[order[p]] ?? "")) return p;
  }
  return -1;
}

/** Removes a manifestation everywhere it is referenced. */
export function withoutManifestation(lib: Library, id: string, now = Date.now()): Library {
  return {
    manifestations: lib.manifestations.filter((m) => m.id !== id),
    playlists: lib.playlists.map((p) =>
      p.itemIds.includes(id) ? { ...p, itemIds: p.itemIds.filter((x) => x !== id), updatedAt: now } : p,
    ),
  };
}

/** Accepts only well-formed stored data; anything else is dropped, not trusted. */
export function parseLibrary(raw: unknown): Library {
  if (!raw || typeof raw !== "object") return EMPTY_LIBRARY;
  const r = raw as { manifestations?: unknown; playlists?: unknown };
  const str = (v: unknown) => typeof v === "string";
  const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  const manifestations = (Array.isArray(r.manifestations) ? r.manifestations : [])
    .filter(
      (m): m is Manifestation =>
        !!m &&
        str(m.id) &&
        str(m.title) &&
        str(m.want) &&
        str(m.firstName) &&
        Array.isArray(m.lines) &&
        m.lines.every(str) &&
        str(m.voiceId) &&
        str(m.voiceName) &&
        typeof m.hasAudio === "boolean" &&
        num(m.createdAt) &&
        num(m.updatedAt),
    )
    .map((m): Manifestation => {
      const ls = m.lineStarts;
      const lineStartsOk = Array.isArray(ls) && ls.length === m.lines.length && (ls as unknown[]).every(num);
      const le = m.lineEnds;
      const lineEndsOk = Array.isArray(le) && le.length === m.lines.length && (le as unknown[]).every(num);
      const dur = m.durationMinutes;
      const durOk = dur === undefined || VARIATION_DURATIONS.includes(dur as VariationDuration);
      return {
        ...m,
        ...(lineStartsOk ? {} : { lineStarts: undefined }),
        ...(lineEndsOk ? {} : { lineEnds: undefined }),
        parentId: typeof m.parentId === "string" ? m.parentId : undefined,
        focus: typeof m.focus === "string" ? m.focus.slice(0, MAX_FOCUS) : undefined,
        durationMinutes: durOk ? (dur as VariationDuration | undefined) : undefined,
      };
    });
  const ids = new Set(manifestations.map((m) => m.id));
  const playlists = (Array.isArray(r.playlists) ? r.playlists : [])
    .filter(
      (p): p is Playlist =>
        !!p && str(p.id) && str(p.name) && Array.isArray(p.itemIds) && p.itemIds.every(str) && num(p.createdAt) && num(p.updatedAt),
    )
    .map((p) => ({ ...p, itemIds: p.itemIds.filter((id) => ids.has(id)) }));
  return { manifestations, playlists };
}
