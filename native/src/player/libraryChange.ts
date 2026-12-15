// What the player does when the Library changes under it. Framework-free, so the repo's unit tests run it.
import type { LibraryChange } from "../seams/library.types";
import type { makeNowPlaying } from "./nowPlaying";
import type { makePlayAll } from "./playAll";

type NowPlaying = Pick<ReturnType<typeof makeNowPlaying>, "state" | "play" | "stop" | "setItemTitle">;
type PlayAll = Pick<ReturnType<typeof makePlayAll>, "reset" | "jobFrom">;

/**
 * A recording may be deleted or replaced under what plays: the Library loop is rebuilt from the next
 * item and goes on, a single recording stops (#237). A save that keeps the item's recording, such as a
 * rename, changes nothing audible: playback goes on and the item's title follows (#728). The copies made
 * ahead are dropped either way, so the next start reads the Library as it is now. A change the store
 * cannot describe is taken as a replaced recording.
 */
export function onLibraryChange(change: LibraryChange | undefined, np: NowPlaying, pa: PlayAll): void {
  pa.reset();
  if (change?.sameAudio) return np.setItemTitle(change.id, change.title);
  const { id, status, itemId, loop } = np.state();
  if (id === "all" && status === "playing") {
    // mode "off" (loop: false) plays once: stop rather than rebuild with loop: true (#757).
    if (loop) void np.play(pa.jobFrom(itemId || null));
    else np.stop();
  } else if (id !== "all" || status === "stopped-mid") np.stop();
}
