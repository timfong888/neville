// Pure helper (#204, #589): which Library item is currently audible, or null.
// `np.itemId` is the single source of truth set by nowPlaying alongside title and position.

/** The subset of NowPlayingState this function needs. */
export type PlayingState = {
  status: "idle" | "preparing" | "playing" | "stopped-mid";
  id: string;
  /** The id of the Library item that is currently audible. Set by nowPlaying. */
  itemId: string;
};

/**
 * Returns the id of the Library item that is playing or paused, or null when
 * nothing is audible.  For single-item play `state.id` is the item id; for
 * Play all (`state.id === "all"`) `state.itemId` carries the exact item from
 * the playing queue's snapshot — never from a prefetch or reorder build.
 */
export function playingItemId(state: PlayingState): string | null {
  if (state.status === "idle") return null;
  return state.id === "all" ? state.itemId || null : state.id || null;
}
