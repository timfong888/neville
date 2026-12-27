// Read-along helpers shared by the web players and the phone's playback seam.

/** How often a player reads the audio position. A line must change within 150 ms of the voice (#811). */
export const READ_ALONG_TICK_MS = 100;

/**
 * Sets `a.ontimeupdate` to `tick` and also runs it between the browser's own events, which can be
 * 250 ms apart. Stops by itself when the audio pauses or ends, or the handler is replaced or cleared.
 */
export function followClock(a: HTMLAudioElement, tick: () => void): void {
  let next: ReturnType<typeof setTimeout> | undefined;
  const run = () => {
    clearTimeout(next);
    if (a.ontimeupdate !== run) return;
    tick();
    if (!a.paused && a.ontimeupdate === run) next = setTimeout(run, READ_ALONG_TICK_MS);
  };
  a.ontimeupdate = run;
}

/** Where each line starts, as a share of the whole script, for read-along. */
export function lineStarts(lines: string[]): number[] {
  const total = lines.reduce((n, l) => n + l.length, 0) || 1;
  let at = 0;
  return lines.map((l) => {
    const start = at / total;
    at += l.length;
    return start;
  });
}
