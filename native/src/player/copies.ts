// Copies of recordings for the Player and the Library loop (#157): the library may free its addresses at
// any time, so a session plays its own copy. Made one at a time, so a late copy never replaces a newer one.
import { audio } from "../seams/audio";
import { kv } from "../seams/kv";
import { library } from "../seams/library";
import { applyOrder, readOrder } from "./playlistOrder";
import type { LoopItem } from "./loop";

export const PLAYER_LOOP_PREFIX = "player-loop-";

let copying: Promise<unknown> = Promise.resolve();

/** Runs `fn` after the copies already queued. */
export const inOrder = <T,>(fn: () => Promise<T>): Promise<T> => {
  const next = copying.then(fn);
  return (copying = next.catch(() => {})), next;
};

/** Every saved recording in the user's chosen order (custom or newest-first), each copied once. `me` is already copied. */
export async function libraryRecordings(gone: () => boolean, me?: LoopItem<string>): Promise<LoopItem<string>[]> {
  const out: LoopItem<string>[] = [];
  const [{ manifestations }, savedOrder] = await Promise.all([library.load(), readOrder(kv)]);
  for (const m of applyOrder(manifestations, savedOrder)) {
    if (!m.hasAudio || gone()) continue;
    const src =
      me && m.id === me.id
        ? me.src
        : await library.audioUri(m.id).then((u) => {
            if (!u) return null;
            const idx = out.length;
            return inOrder(async () => {
              if (gone()) return null;
              // The trailing dash in the key (e.g. "player-loop-1-") is both the stored key
              // and the prefix passed to release(). "player-loop-1-".startsWith("player-loop-1-")
              // is an exact match; "player-loop-10-".startsWith("player-loop-1-") is false
              // (position 13 differs: '-' vs '0'), so single-entry release never over-revokes.
              const key = `${PLAYER_LOOP_PREFIX}${idx}-`;
              const url = await audio.keep(key, u);
              // The session may have been cancelled while the fetch was in flight; release
              // this entry immediately so it does not accumulate past the tab's lifetime.
              if (gone()) { audio.release(key); return null; }
              return url;
            });
          }).catch(() => null);
    if (src) out.push({ id: m.id, src, title: m.title || "Untitled" });
  }
  return out;
}
