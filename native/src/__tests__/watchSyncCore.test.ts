import { blockedBy, describe as say, fileNameOf, pickForWatch, shouldRetry, syncKey } from "../watchSyncCore";
import type { Manifestation } from "@/lib/library/model";

const m = (id: string, updatedAt: number, hasAudio = true): Manifestation => ({
  id, title: `T${id}`, want: "", firstName: "", lines: [], voiceId: "", voiceName: "", hasAudio, createdAt: updatedAt, updatedAt,
});
const ready = { supported: true, activated: true, paired: true, installed: true, reachable: true, pending: 0 };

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
  it("retries only while activating", () => {
    expect(shouldRetry({ kind: "activating" })).toBe(true);
    expect(shouldRetry({ kind: "not-paired" })).toBe(false);
    expect(shouldRetry({ kind: "sent", title: "x" })).toBe(false);
  });
});

describe("describe", () => {
  it("tells the difference between queued and delivered", () => {
    expect(say({ kind: "already", title: "Calm" }, { ...ready, pending: 1 })).toMatch(/on its way/);
    expect(say({ kind: "already", title: "Calm" }, ready)).toMatch(/is on your watch/);
    expect(say(null, ready)).toMatch(/Checking/);
    expect(say({ kind: "sent", title: "Calm" }, ready)).toContain("Calm");
  });
});
