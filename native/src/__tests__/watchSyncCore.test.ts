import { allForWatch, blockedBy, describe as say, describeSummary, fileNameOf, pickForWatch, resultFor, shouldRetry, syncKey } from "../watchSyncCore";
import type { Manifestation } from "@/lib/library/model";

const m = (id: string, updatedAt: number, hasAudio = true): Manifestation => ({
  id, title: `T${id}`, want: "", firstName: "", lines: [], voiceId: "", voiceName: "", hasAudio, createdAt: updatedAt, updatedAt,
});
const ready = { supported: true, activated: true, paired: true, installed: true, reachable: true, pending: 0, pendingFiles: [], finished: [] };

describe("allForWatch", () => {
  it("returns all recordings with audio, newest first", () => {
    const lib = { manifestations: [m("a", 1), m("b", 3, false), m("c", 2), m("d", 4)], playlists: [] };
    expect(allForWatch(lib).map((x) => x.id)).toEqual(["d", "c", "a"]);
  });
  it("is empty when no recordings have audio", () => {
    expect(allForWatch({ manifestations: [m("a", 1, false)], playlists: [] })).toEqual([]);
    expect(allForWatch({ manifestations: [], playlists: [] })).toEqual([]);
  });
});

describe("pickForWatch", () => {
  it("takes the newest recording that has audio", () => {
    const lib = { manifestations: [m("a", 1), m("b", 3, false), m("c", 2)], playlists: [] };
    expect(pickForWatch(lib)?.id).toBe("c");
  });
  it("is null with no audio at all", () => {
    expect(pickForWatch({ manifestations: [m("a", 1, false)], playlists: [] })).toBeNull();
    expect(pickForWatch({ manifestations: [], playlists: [] })).toBeNull();
  });
});

describe("describeSummary", () => {
  it('formats "N of M on watch"', () => {
    expect(describeSummary({ synced: 10, total: 10, lastSynced: null, failureReason: null })).toBe("10 of 10 on watch");
  });
  it("shows partial sync", () => {
    expect(describeSummary({ synced: 3, total: 10, lastSynced: null, failureReason: null })).toMatch(/3 of 10/);
  });
  it("appends failure reason when present", () => {
    expect(describeSummary({ synced: 8, total: 10, lastSynced: null, failureReason: "Watch full" })).toMatch(/Watch full/);
  });
  it("shows last synced relative time", () => {
    const ts = Date.now() - 2 * 60 * 1000;
    const result = describeSummary({ synced: 10, total: 10, lastSynced: ts, failureReason: null });
    expect(result).toMatch(/min ago/);
  });
  it("shows just now when synced very recently", () => {
    expect(describeSummary({ synced: 1, total: 1, lastSynced: Date.now(), failureReason: null })).toMatch(/just now/);
  });
});

describe("syncKey", () => {
  it("changes when the recording file changes, so a re-record is sent again", () => {
    const a = syncKey(m("id", 1), "file:///docs/library/id.aaaaaaaa.m4a");
    const b = syncKey(m("id", 1), "file:///docs/library/id.bbbbbbbb.m4a");
    expect(a).not.toBe(b);
    expect(a).toBe(syncKey(m("id", 9), "file:///elsewhere/id.aaaaaaaa.m4a"));
  });
  it("decodes the file name", () => {
    expect(fileNameOf("file:///a/My%20Recording.m4a")).toBe("My Recording.m4a");
    expect(fileNameOf("file:///a/x.m4a?x=1")).toBe("x.m4a");
  });
});

describe("blockedBy", () => {
  it("names the first missing condition", () => {
    expect(blockedBy({ ...ready, supported: false })?.kind).toBe("unsupported");
    expect(blockedBy({ ...ready, activated: false })?.kind).toBe("activating");
    expect(blockedBy({ ...ready, paired: false })?.kind).toBe("not-paired");
    expect(blockedBy({ ...ready, installed: false })?.kind).toBe("not-installed");
    expect(blockedBy(ready)).toBeNull();
  });
  it("retries on a timer only while activating; install and pairing arrive as events", () => {
    expect(shouldRetry({ kind: "activating" })).toBe(true);
    expect(shouldRetry({ kind: "not-installed" })).toBe(false);
    expect(shouldRetry({ kind: "not-paired" })).toBe(false);
    expect(shouldRetry({ kind: "sending", title: "x" })).toBe(false);
  });
});

describe("resultFor", () => {
  it("returns the newest system result for the file, or null", () => {
    const finished = [
      { file: "a.m4a", ok: false, error: "watch unreachable" },
      { file: "b.m4a", ok: true },
      { file: "a.m4a", ok: true },
    ];
    expect(resultFor(finished, "a.m4a")).toEqual({ file: "a.m4a", ok: true });
    expect(resultFor(finished, "b.m4a")?.ok).toBe(true);
    expect(resultFor(finished, "c.m4a")).toBeNull();
    expect(resultFor([], "a.m4a")).toBeNull();
  });
});

describe("describe", () => {
  it("tells queued, delivered and failed apart", () => {
    expect(say({ kind: "sending", title: "Calm" }, { ...ready, reachable: false })).toMatch(/queued/);
    expect(say({ kind: "sending", title: "Calm" }, ready)).toMatch(/Sending/);
    expect(say({ kind: "delivered", title: "Calm" }, ready)).toMatch(/is on your watch/);
    expect(say({ kind: "failed", title: "Calm", error: "gone" }, ready)).toMatch(/did not reach.*gone.*Sync now/);
    expect(say(null, ready)).toMatch(/Checking/);
  });
});
