// Tests for watchSync.ts: in-flight guard (PR 689) + full multi-sync (issue 691).
// Mocks the three seams (watch-connectivity, library, kv) so the logic
// can be exercised without a native iOS build.

import { getWatchState, sendFileToWatch, sendUserInfoToWatch, takeWatchMusicChoices } from "watch-connectivity";
import { act, waitFor } from "@testing-library/react-native";
import type { Library } from "@/lib/library/model";
import { syncToWatch, startWatchSync, _resetInflight } from "../watchSync";
import { watchMusicFile } from "../player/watchMusicFile";
import { makeLoopStore } from "../player/loop";
import { makeSessionStore } from "../player/sessionStore";
import { makeMusicStore } from "../player/music";
import { writeOrder } from "../player/playlistOrder";
import { subscribeWatchSettings } from "../player/watchSettingsEvents";

jest.mock("watch-connectivity", () => ({
  getWatchState: jest.fn(),
  sendFileToWatch: jest.fn().mockReturnValue(true),
  sendUserInfoToWatch: jest.fn().mockReturnValue(true),
  onWatchStateChange: jest.fn().mockReturnValue(() => {}),
  takeWatchMusicChoices: jest.fn().mockReturnValue([]),
}));

jest.mock("../player/watchMusicFile", () => ({
  watchMusicFile: jest.fn((id: string) => Promise.resolve(`file:///music/watch-music-${id}.mp3`)),
}));

jest.mock("../player/musicStore", () => ({
  MUSIC_ENABLED: true,
  musicStore: {
    read: jest.fn(async () => {
      const { kv } = require("../seams/kv");
      const { parseMusic, parseVolume } = require("../player/music");
      return { choice: parseMusic(await kv.get("nv_music")), volume: parseVolume(await kv.get("nv_music_volume")) };
    }),
    write: jest.fn(async ({ choice }: { choice: string }) => {
      await require("../seams/kv").kv.set("nv_music", choice);
    }),
  },
}));

jest.mock("../seams/library", () => ({
  library: {
    load: jest.fn(),
    audioUri: jest.fn().mockResolvedValue("file:///recordings/session-1.m4a"),
    subscribe: jest.fn().mockReturnValue(() => {}),
  },
}));

jest.mock("../seams/kv", () => ({
  kv: {
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue(true),
    remove: jest.fn().mockResolvedValue(undefined),
  },
}));

import { library } from "../seams/library";
import { kv } from "../seams/kv";

const mockGetWatchState = getWatchState as jest.Mock;
const mockSendFile = sendFileToWatch as jest.Mock;
const mockSendUserInfo = sendUserInfoToWatch as jest.Mock;
const mockLoad = (library as jest.Mocked<typeof library>).load;
const mockAudioUri = (library as jest.Mocked<typeof library>).audioUri;
const mockKvGet = (kv as jest.Mocked<typeof kv>).get;
const mockKvSet = (kv as jest.Mocked<typeof kv>).set;

const MUSIC_FILES = ["night-tide", "morning-light", "rise"].map((id) => `watch-music-${id}.mp3`);

const ACTIVE_STATE = {
  supported: true,
  activated: true,
  paired: true,
  installed: true,
  reachable: true,
  pending: 0,
  pendingFiles: MUSIC_FILES,
  finished: [],
};

const ONE_RECORDING = {
  manifestations: [
    { id: "r1", title: "Session 1", hasAudio: true, updatedAt: 1000 },
  ],
  playlists: [],
} as unknown as Library;

beforeEach(() => {
  mockSendFile.mockReset().mockReturnValue(true);
  mockSendUserInfo.mockReset().mockReturnValue(true);
  (takeWatchMusicChoices as jest.Mock).mockReset().mockReturnValue([]);
  (watchMusicFile as jest.Mock).mockReset().mockImplementation((id: string) => Promise.resolve(`file:///music/watch-music-${id}.mp3`));
  mockKvGet.mockReset().mockResolvedValue(null);
  mockKvSet.mockReset().mockResolvedValue(true);
  (kv as jest.Mocked<typeof kv>).remove.mockReset().mockResolvedValue(undefined);
  mockGetWatchState.mockReturnValue(ACTIVE_STATE);
  mockLoad.mockResolvedValue(ONE_RECORDING);
  mockAudioUri.mockResolvedValue("file:///recordings/session-1.m4a");
  _resetInflight();
});

describe("watch playback settings", () => {
  it("only notifies on saved preferences, except music's live in-memory setting", async () => {
    const changed = jest.fn();
    const off = subscribeWatchSettings(changed);
    mockKvSet.mockResolvedValue(false);
    try {
      await makeLoopStore(kv).write("one");
      await makeSessionStore(kv).writeTarget(10);
      await writeOrder(kv, ["r1"]);
      expect(changed).not.toHaveBeenCalled();
      await makeMusicStore(kv).write({ choice: "rise" });
      expect(changed).toHaveBeenCalledTimes(1);
    } finally {
      off();
    }
  });

  it("notifies sync after each relevant preference write", async () => {
    const changed = jest.fn();
    const off = subscribeWatchSettings(changed);
    try {
      await makeLoopStore(kv).write("all");
      await makeSessionStore(kv).writeTarget(15);
      await writeOrder(kv, ["r1"]);
      await makeMusicStore(kv).write({ choice: "rise" });
      expect(changed).toHaveBeenCalledTimes(4);
    } finally {
      off();
    }
  });

  it("does not send a session length stored by an older build, so the watch loops too (#916)", async () => {
    mockKvGet.mockImplementation(async (k: string) =>
      k === "nvn_session_mode" ? "time" : k === "nvn_session_target" ? "5" : null);
    await syncToWatch();
    const settings = JSON.parse(mockSendUserInfo.mock.calls.find(([v]) => v.watchSettings)[0].watchSettings);
    expect(settings).toMatchObject({ loop: "all", sessionMode: "until-stopped" });
  });

  it("sends every phone option and queues its asset even when music is off", async () => {
    mockGetWatchState.mockReturnValue({ ...ACTIVE_STATE, pendingFiles: [] });
    mockLoad.mockResolvedValue({ manifestations: [], playlists: [] } as unknown as Library);
    await syncToWatch();
    const settings = JSON.parse(mockSendUserInfo.mock.calls.find(([v]) => v.watchSettings)[0].watchSettings);
    expect(settings.musicFile).toBeNull();
    expect(settings.musicOptions).toEqual([
      { id: "none", title: "Off", file: null },
      expect.objectContaining({ id: "night-tide", file: MUSIC_FILES[0] }),
      expect.objectContaining({ id: "morning-light", file: MUSIC_FILES[1] }),
      expect.objectContaining({ id: "rise", file: MUSIC_FILES[2] }),
    ]);
    expect(mockSendFile.mock.calls.map(([uri]) => uri)).toEqual(MUSIC_FILES.map((file) => `file:///music/${file}`));
  });

  it("confirms each music asset independently and does not resend delivered files", async () => {
    const values: Record<string, string> = {};
    mockKvGet.mockImplementation(async (key: string) => values[key] ?? null);
    mockKvSet.mockImplementation(async (key: string, value: string) => { values[key] = value; return true; });
    mockGetWatchState.mockReturnValue({ ...ACTIVE_STATE, pendingFiles: [] });
    mockLoad.mockResolvedValue({ manifestations: [], playlists: [] } as unknown as Library);
    await syncToWatch();
    mockGetWatchState.mockReturnValue({ ...ACTIVE_STATE, pendingFiles: [], finished: MUSIC_FILES.map((file) => ({ file, ok: true })) });
    await syncToWatch();
    expect(JSON.parse(values["watch.musicDelivered"])).toEqual(MUSIC_FILES);
    mockSendFile.mockClear();
    await syncToWatch();
    expect(mockSendFile).not.toHaveBeenCalled();
    await syncToWatch(true);
    expect(mockSendFile).toHaveBeenCalledTimes(3);
  });

  it("retries a failed delivery only once until forced and clears the failure after success", async () => {
    const values: Record<string, string> = {};
    mockKvGet.mockImplementation(async (key: string) => values[key] ?? null);
    mockKvSet.mockImplementation(async (key: string, value: string) => { values[key] = value; return true; });
    (kv.remove as jest.Mock).mockImplementation(async (key: string) => { delete values[key]; });
    mockLoad.mockResolvedValue({ manifestations: [], playlists: [] } as unknown as Library);
    mockGetWatchState.mockReturnValue({ ...ACTIVE_STATE, pendingFiles: MUSIC_FILES.slice(1) });
    await syncToWatch();
    const failure = { file: MUSIC_FILES[0], ok: false, error: "disk full" };
    mockGetWatchState.mockReturnValue({ ...ACTIVE_STATE, pendingFiles: MUSIC_FILES.slice(1), finished: [failure] });
    await syncToWatch();
    expect(mockSendFile).toHaveBeenCalledTimes(2);
    expect(values["watch.failureReason"]).toContain("disk full");
    await syncToWatch();
    mockGetWatchState.mockReturnValue({ ...ACTIVE_STATE, pendingFiles: MUSIC_FILES.slice(1), finished: [failure, failure] });
    await syncToWatch();
    expect(mockSendFile).toHaveBeenCalledTimes(2);
    await syncToWatch(true);
    expect(mockSendFile).toHaveBeenCalledTimes(3);
    mockGetWatchState.mockReturnValue({ ...ACTIVE_STATE, pendingFiles: MUSIC_FILES.slice(1), finished: [failure, failure, { file: MUSIC_FILES[0], ok: true }] });
    await syncToWatch();
    expect(JSON.parse(values["watch.musicDelivered"])).toContain(MUSIC_FILES[0]);
    expect(values["watch.failureReason"]).toBeUndefined();
  });

  it("includes playlist and session preferences alongside the selected track", async () => {
    const values: Record<string, string> = {
      nvn_playlist_order: JSON.stringify(["r1", "r2"]),
      nvn_loop: "one", nvn_session_mode: "loops", nvn_session_target: "4",
      nv_music: "rise", nv_music_volume: "0.5",
    };
    mockKvGet.mockImplementation(async (key: string) => values[key] ?? null);
    mockLoad.mockResolvedValue({
      manifestations: [
        { id: "r2", title: "Second", hasAudio: true, createdAt: 2, updatedAt: 2 },
        { id: "r1", title: "First", hasAudio: true, createdAt: 1, updatedAt: 1 },
      ], playlists: [],
    } as unknown as Library);
    mockAudioUri.mockImplementation(async (id: string) => `file:///recordings/${id}.m4a`);
    await syncToWatch();
    const settings = JSON.parse(mockSendUserInfo.mock.calls.find(([v]) => v.watchSettings)[0].watchSettings);
    expect(settings).toMatchObject({
      loop: "one", sessionMode: "until-stopped", sessionTarget: 4,
      musicFile: "watch-music-rise.mp3", musicGain: expect.any(Number), playlist: ["r1.m4a", "r2.m4a"],
    });
  });

  it("disables watch choices and skips music transfers when the phone music feature is disabled", async () => {
    const store = require("../player/musicStore");
    store.MUSIC_ENABLED = false;
    try {
      mockKvGet.mockImplementation(async (key: string) => key === "nv_music" ? "rise" : null);
      mockGetWatchState.mockReturnValue({ ...ACTIVE_STATE, pendingFiles: [] });
      await syncToWatch();
      const settings = JSON.parse(mockSendUserInfo.mock.calls.find(([v]) => v.watchSettings)[0].watchSettings);
      expect(settings).toMatchObject({ musicFile: "watch-music-rise.mp3", musicGain: 0, musicOptions: [] });
      expect(mockSendFile.mock.calls.filter(([, metadata]) => metadata.kind === "music")).toHaveLength(0);
    } finally {
      store.MUSIC_ENABLED = true;
    }
  });

  it("keeps a muted selection and sends zero gain", async () => {
    mockKvGet.mockImplementation(async (key: string) => ({ nv_music: "rise", nv_music_volume: "0" } as Record<string, string>)[key] ?? null);
    await syncToWatch();
    const settings = JSON.parse(mockSendUserInfo.mock.calls.find(([v]) => v.watchSettings)[0].watchSettings);
    expect(settings).toMatchObject({ musicFile: "watch-music-rise.mp3", musicGain: 0 });
  });

  it("applies watch selections to the phone music store", async () => {
    const values: Record<string, string> = {};
    mockKvGet.mockImplementation(async (key: string) => values[key] ?? null);
    mockKvSet.mockImplementation(async (key: string, value: string) => { values[key] = value; return true; });
    (takeWatchMusicChoices as jest.Mock).mockReturnValueOnce(["rise", "invalid", "night-tide"]);
    startWatchSync();
    await waitFor(() => expect(values.nv_music).toBe("night-tide"));
    await waitFor(() => {
      const settings = mockSendUserInfo.mock.calls.filter(([v]) => v.watchSettings).map(([v]) => JSON.parse(v.watchSettings));
      expect(settings.at(-1)?.musicFile).toBe("watch-music-night-tide.mp3");
    });
  });

  it("automatically retries asset preparation after a temporary failure", async () => {
    jest.useFakeTimers();
    try {
      mockGetWatchState.mockReturnValue({ ...ACTIVE_STATE, pendingFiles: MUSIC_FILES.slice(1) });
      (watchMusicFile as jest.Mock).mockRejectedValueOnce(new Error("missing asset"));
      await syncToWatch();
      expect(mockSendFile).not.toHaveBeenCalledWith(expect.stringContaining(MUSIC_FILES[0]), expect.anything());
      await act(async () => { await jest.advanceTimersByTimeAsync(1000); });
      expect(mockSendFile).toHaveBeenCalledWith(`file:///music/${MUSIC_FILES[0]}`, { kind: "music" });
    } finally {
      _resetInflight();
      jest.useRealTimers();
    }
  });
});

describe("syncToWatch — in-flight guard", () => {
  it("sends the file once on a single call", async () => {
    await syncToWatch();
    expect(mockSendFile).toHaveBeenCalledTimes(1);
    expect(mockSendFile).toHaveBeenCalledWith(
      "file:///recordings/session-1.m4a",
      expect.objectContaining({ id: "r1", title: "Session 1" })
    );
  });

  it("coalesces two concurrent calls — sends at most once", async () => {
    // Defer library.load() so the first call is suspended mid-flight,
    // giving the second call time to observe _inFlight = true.
    let resolveLoad!: (v: Library) => void;
    const deferred = new Promise<Library>((r) => { resolveLoad = r; });
    mockLoad.mockReturnValueOnce(deferred);

    const p1 = syncToWatch();
    const p2 = syncToWatch(); // sees _inFlight = true, returns early

    resolveLoad(ONE_RECORDING);
    await Promise.all([p1, p2]);

    expect(mockSendFile).toHaveBeenCalledTimes(1);
  });

  it("coalesces five concurrent calls — sends at most once", async () => {
    let resolveLoad!: (v: Library) => void;
    const deferred = new Promise<Library>((r) => { resolveLoad = r; });
    mockLoad.mockReturnValueOnce(deferred);

    const calls = Array.from({ length: 5 }, () => syncToWatch());
    resolveLoad(ONE_RECORDING);
    await Promise.all(calls);

    expect(mockSendFile).toHaveBeenCalledTimes(1);
  });

  it("allows a second sync after the first completes", async () => {
    await syncToWatch();
    await syncToWatch();
    expect(mockSendFile).toHaveBeenCalledTimes(2);
  });

  it("sends nothing when the library is empty", async () => {
    mockLoad.mockResolvedValueOnce({ manifestations: [], playlists: [] } as unknown as Library);
    await syncToWatch();
    expect(mockSendFile).not.toHaveBeenCalled();
  });
});

// Issue #691: sync all recordings.
describe("syncToWatch — full multi-sync (#691)", () => {
  it("criterion 1: syncs all 10 recordings with audio", async () => {
    const tenRecordings = {
      manifestations: Array.from({ length: 10 }, (_, i) => ({
        id: `r${i + 1}`,
        title: `Session ${i + 1}`,
        hasAudio: true,
        updatedAt: 1000 * (i + 1),
      })),
      playlists: [],
    } as unknown as Library;
    mockLoad.mockResolvedValueOnce(tenRecordings);
    mockAudioUri.mockImplementation((id: string) =>
      Promise.resolve(`file:///recordings/${id}.m4a`)
    );

    await syncToWatch();

    expect(mockSendFile).toHaveBeenCalledTimes(10);
  });

  it("criterion 1: idempotency — recording already in delivered map is not re-sent", async () => {
    // Delivered map has r1 confirmed → skip on next sync.
    mockKvGet.mockImplementation((key: string) => {
      if (key === "watch.delivered")
        return Promise.resolve(JSON.stringify({ r1: "session-1.m4a" }));
      return Promise.resolve(null);
    });

    await syncToWatch();

    expect(mockSendFile).not.toHaveBeenCalled();
  });

  it("criterion 1: sends only recordings not yet in delivered map", async () => {
    const twoRecordings = {
      manifestations: [
        { id: "r1", title: "Session 1", hasAudio: true, updatedAt: 2000 },
        { id: "r2", title: "Session 2", hasAudio: true, updatedAt: 1000 },
      ],
      playlists: [],
    } as unknown as Library;
    mockLoad.mockResolvedValueOnce(twoRecordings);
    mockAudioUri.mockImplementation((id: string) =>
      Promise.resolve(`file:///recordings/${id}.m4a`)
    );
    // r1 already delivered, only r2 should be sent
    mockKvGet.mockImplementation((key: string) => {
      if (key === "watch.delivered")
        return Promise.resolve(JSON.stringify({ r1: "r1.m4a" }));
      return Promise.resolve(null);
    });

    await syncToWatch();

    expect(mockSendFile).toHaveBeenCalledTimes(1);
    expect(mockSendFile).toHaveBeenCalledWith(
      "file:///recordings/r2.m4a",
      expect.objectContaining({ id: "r2" })
    );
  });

  it("criterion 3: sends removeFile for a deleted recording", async () => {
    // r2 was delivered previously but is no longer in the library
    mockKvGet.mockImplementation((key: string) => {
      if (key === "watch.delivered")
        return Promise.resolve(JSON.stringify({ r2: "session-2.m4a" }));
      return Promise.resolve(null);
    });
    mockLoad.mockResolvedValueOnce(ONE_RECORDING); // only r1

    await syncToWatch();

    expect(mockSendUserInfo).toHaveBeenCalledWith({ removeFile: "session-2.m4a" });
  });

  it("criterion 5: persists lastSynced after a successful sync", async () => {
    await syncToWatch();

    expect(mockKvSet).toHaveBeenCalledWith("watch.lastSynced", expect.any(String));
  });

  it("P1-fix3: delivered map does not contain a queued-but-unconfirmed recording", async () => {
    // sendFileToWatch returns true (queued), but result.ok hasn't arrived → not in delivered map.
    await syncToWatch();

    expect(mockSendFile).toHaveBeenCalledTimes(1); // was queued
    const deliveredCall = mockKvSet.mock.calls.find((args) => args[0] === "watch.delivered");
    expect(deliveredCall).toBeDefined();
    const map = JSON.parse(deliveredCall![1] as string);
    expect(map).not.toHaveProperty("r1"); // not confirmed yet
  });

  it("P1-fix3: delivered map is updated only when result.ok is confirmed", async () => {
    mockGetWatchState.mockReturnValue({
      ...ACTIVE_STATE,
      finished: [{ file: "session-1.m4a", ok: true }],
    });

    await syncToWatch();

    const deliveredCall = mockKvSet.mock.calls.find((args) => args[0] === "watch.delivered");
    expect(deliveredCall).toBeDefined();
    const map = JSON.parse(deliveredCall![1] as string);
    expect(map).toHaveProperty("r1", "session-1.m4a");
  });

  it("criterion 5: clears failure reason after a clean sync", async () => {
    const mockKvRemove = (kv as jest.Mocked<typeof kv>).remove;
    await syncToWatch();

    expect(mockKvRemove).toHaveBeenCalledWith("watch.failureReason");
  });

  it("skips recordings already pending transfer (pendingFiles idempotency)", async () => {
    mockGetWatchState.mockReturnValue({
      ...ACTIVE_STATE,
      pendingFiles: [...MUSIC_FILES, "session-1.m4a"],
    });

    await syncToWatch();

    expect(mockSendFile).not.toHaveBeenCalled();
  });
});

// P1 fixes — one test per finding from the review.
describe("syncToWatch — P1 fixes", () => {
  it("P1-fix1: sends removeFile when the last recording is deleted (empty library)", async () => {
    // r1 was delivered; now library has no audio recordings at all.
    mockKvGet.mockImplementation((key: string) => {
      if (key === "watch.delivered")
        return Promise.resolve(JSON.stringify({ r1: "session-1.m4a" }));
      return Promise.resolve(null);
    });
    mockLoad.mockResolvedValueOnce({ manifestations: [], playlists: [] } as unknown as Library);

    await syncToWatch();

    expect(mockSendUserInfo).toHaveBeenCalledWith({ removeFile: "session-1.m4a" });
  });

  it("P1-fix1: persists empty delivered map and publishes 0-of-0 summary on empty library", async () => {
    mockKvGet.mockImplementation((key: string) => {
      if (key === "watch.delivered")
        return Promise.resolve(JSON.stringify({ r1: "session-1.m4a" }));
      return Promise.resolve(null);
    });
    mockLoad.mockResolvedValueOnce({ manifestations: [], playlists: [] } as unknown as Library);

    await syncToWatch();

    const deliveredCall = mockKvSet.mock.calls.find((args) => args[0] === "watch.delivered");
    expect(deliveredCall).toBeDefined();
    expect(JSON.parse(deliveredCall![1] as string)).toEqual({});
    expect(mockKvSet).toHaveBeenCalledWith("watch.lastSynced", expect.any(String));
  });

  it("P1-fix5: retries removal on next cycle when pendingRemovals exist from prior cycle", async () => {
    // Simulate a prior cycle that queued a removal but couldn't confirm it was enqueued.
    mockKvGet.mockImplementation((key: string) => {
      if (key === "watch.pendingRemovals")
        return Promise.resolve(JSON.stringify(["old-session.m4a"]));
      return Promise.resolve(null);
    });

    await syncToWatch();

    // The retry cycle must re-send the removal for the pending entry.
    expect(mockSendUserInfo).toHaveBeenCalledWith({ removeFile: "old-session.m4a" });
    // pendingRemovals should be cleared after the retry.
    const pendingCall = mockKvSet.mock.calls.find((args) => args[0] === "watch.pendingRemovals");
    expect(pendingCall).toBeDefined();
    expect(JSON.parse(pendingCall![1] as string)).toEqual([]);
  });

  it("P1-fix5: adds to pendingRemovals when a recording is deleted, so removal is retried", async () => {
    mockKvGet.mockImplementation((key: string) => {
      if (key === "watch.delivered")
        return Promise.resolve(JSON.stringify({ r1: "session-1.m4a" }));
      return Promise.resolve(null);
    });
    mockLoad.mockResolvedValueOnce({ manifestations: [], playlists: [] } as unknown as Library);

    await syncToWatch();

    const pendingCall = mockKvSet.mock.calls.find((args) => args[0] === "watch.pendingRemovals");
    expect(pendingCall).toBeDefined();
    expect(JSON.parse(pendingCall![1] as string)).toContain("session-1.m4a");
  });

  it("P1-fix2: sends removeFile for the old filename when a recording is re-recorded", async () => {
    // r1 was previously delivered as "old-recording.m4a"
    mockKvGet.mockImplementation((key: string) => {
      if (key === "watch.delivered")
        return Promise.resolve(JSON.stringify({ r1: "old-recording.m4a" }));
      return Promise.resolve(null);
    });
    // Now r1 has a new audio URI (re-recorded)
    mockAudioUri.mockResolvedValue("file:///recordings/new-recording.m4a");

    await syncToWatch();

    expect(mockSendUserInfo).toHaveBeenCalledWith({ removeFile: "old-recording.m4a" });
    expect(mockSendFile).toHaveBeenCalledWith(
      "file:///recordings/new-recording.m4a",
      expect.objectContaining({ id: "r1" })
    );
  });

  it("P1-fix2: does not send removeFile when filename is unchanged", async () => {
    // r1 was delivered as the same file that is current
    mockKvGet.mockImplementation((key: string) => {
      if (key === "watch.delivered")
        return Promise.resolve(JSON.stringify({ r1: "session-1.m4a" }));
      return Promise.resolve(null);
    });
    // audioUri returns the same file basename
    mockAudioUri.mockResolvedValue("file:///recordings/session-1.m4a");

    await syncToWatch();

    expect(mockSendUserInfo).not.toHaveBeenCalledWith(expect.objectContaining({ removeFile: expect.anything() }));
  });

  it("P1-fix4: non-forced in-flight call is coalesced into a follow-up that picks up result.ok", async () => {
    // Suspend the first cycle at audioUri so a second call can observe _inFlight = true.
    let resolveAudioUri!: (v: string | null) => void;
    const deferredUri = new Promise<string | null>((r) => { resolveAudioUri = r; });
    mockAudioUri.mockReturnValueOnce(deferredUri);

    const p1 = syncToWatch();

    // Simulate the onWatchStateChange completion callback: non-forced, arrives mid-loop.
    // Before this fix it was silently dropped; now it sets _pendingNonForce = true.
    const p2 = syncToWatch();

    // Update watch state so the follow-up cycle sees result.ok for session-1.m4a.
    mockGetWatchState.mockReturnValue({
      ...ACTIVE_STATE,
      finished: [{ file: "session-1.m4a", ok: true }],
    });

    // Unblock the first cycle (which captured the old state — no finished entries).
    resolveAudioUri("file:///recordings/session-1.m4a");
    await p1;
    await p2;

    // Allow the fire-and-forget follow-up cycle to complete.
    await new Promise((r) => setTimeout(r, 0));

    // The follow-up must have written r1 to the delivered map (result.ok in new state).
    const deliveredCalls = mockKvSet.mock.calls.filter((args) => args[0] === "watch.delivered");
    expect(deliveredCalls.length).toBeGreaterThanOrEqual(2);
    const lastMap = JSON.parse(deliveredCalls.at(-1)![1] as string);
    expect(lastMap).toHaveProperty("r1", "session-1.m4a");
  });
});

// Regression tests — one per new finding, each fails without its specific fix.
describe("syncToWatch — P2 / follow-up fixes", () => {
  it("P1-91: deletion adds filename to pendingRemovals so the next cycle retries the removal", async () => {
    // r2 was delivered; now the library only has r1.
    mockKvGet.mockImplementation((key: string) => {
      if (key === "watch.delivered")
        return Promise.resolve(JSON.stringify({ r2: "session-2.m4a" }));
      return Promise.resolve(null);
    });
    mockLoad.mockResolvedValueOnce(ONE_RECORDING);

    await syncToWatch();

    const prCall = mockKvSet.mock.calls.find((args) => args[0] === "watch.pendingRemovals");
    expect(prCall).toBeDefined();
    expect(JSON.parse(prCall![1] as string)).toContain("session-2.m4a");

    // Simulate a fresh cycle that loads the persisted pendingRemovals → retries sendUserInfo.
    mockSendUserInfo.mockClear();
    mockKvGet.mockReset().mockImplementation((key: string) => {
      if (key === "watch.pendingRemovals")
        return Promise.resolve(JSON.stringify(["session-2.m4a"]));
      return Promise.resolve(null);
    });
    mockLoad.mockResolvedValueOnce(ONE_RECORDING);

    await syncToWatch();

    expect(mockSendUserInfo).toHaveBeenCalledWith({ removeFile: "session-2.m4a" });
  });

  it("P1-120: re-record removal adds superseded filename to pendingRemovals", async () => {
    mockKvGet.mockImplementation((key: string) => {
      if (key === "watch.delivered")
        return Promise.resolve(JSON.stringify({ r1: "old-recording.m4a" }));
      return Promise.resolve(null);
    });
    mockAudioUri.mockResolvedValue("file:///recordings/new-recording.m4a");

    await syncToWatch();

    const prCall = mockKvSet.mock.calls.find((args) => args[0] === "watch.pendingRemovals");
    expect(prCall).toBeDefined();
    expect(JSON.parse(prCall![1] as string)).toContain("old-recording.m4a");
  });

  it("Sinatra-P1: syncToWatch queues a transfer even when the watch is unreachable", async () => {
    // WCSession.transferFile supports offline delivery; reachable=false must not block sync.
    mockGetWatchState.mockReturnValue({ ...ACTIVE_STATE, reachable: false });

    await syncToWatch();

    expect(mockSendFile).toHaveBeenCalledTimes(1);
  });

  it("P2-85: sends removeFile for a recording deleted while its transfer was still queued", async () => {
    // First cycle: r1 is queued (sendFileToWatch returns true, stored in queuedMap).
    await syncToWatch();

    const queuedCall = mockKvSet.mock.calls.find((args) => args[0] === "watch.queued");
    expect(queuedCall).toBeDefined();
    expect(JSON.parse(queuedCall![1] as string)).toHaveProperty("r1", "session-1.m4a");

    // Second cycle: r1 deleted from library; it was only queued, not in deliveredMap.
    mockSendUserInfo.mockClear();
    mockKvGet.mockReset().mockImplementation((key: string) => {
      if (key === "watch.queued")
        return Promise.resolve(JSON.stringify({ r1: "session-1.m4a" }));
      return Promise.resolve(null);
    });
    mockLoad.mockResolvedValueOnce({ manifestations: [], playlists: [] } as unknown as Library);

    await syncToWatch();

    expect(mockSendUserInfo).toHaveBeenCalledWith({ removeFile: "session-1.m4a" });
  });

  it("P2-135: re-recording after a failed transfer auto-syncs without force", async () => {
    // First cycle: r1 as "old.m4a" cannot be queued.
    mockSendFile.mockReturnValueOnce(false);
    mockAudioUri.mockResolvedValueOnce("file:///recordings/old.m4a");

    await syncToWatch();

    expect(mockSendFile).toHaveBeenCalledTimes(1);

    // Second cycle: r1 is re-recorded as "new.m4a". Without the fix, failed.has("r1") would
    // suppress it. With the fix keyed by "r1:filename", "r1:new.m4a" is not in failed.
    mockSendFile.mockReturnValue(true);
    mockAudioUri.mockResolvedValue("file:///recordings/new.m4a");

    await syncToWatch(); // non-forced

    expect(mockSendFile).toHaveBeenCalledWith(
      "file:///recordings/new.m4a",
      expect.objectContaining({ id: "r1" }),
    );
  });

  it("P1-65: a silently-dropped retry keeps the entry in pendingRemovals for the next cycle", async () => {
    // Bridge returns false (session deactivated between JS snapshot and native call).
    mockSendUserInfo.mockReturnValue(false);
    mockKvGet.mockImplementation((key: string) => {
      if (key === "watch.pendingRemovals")
        return Promise.resolve(JSON.stringify(["session-2.m4a"]));
      return Promise.resolve(null);
    });

    await syncToWatch();

    const prCall = mockKvSet.mock.calls.find((args) => args[0] === "watch.pendingRemovals");
    expect(prCall).toBeDefined();
    expect(JSON.parse(prCall![1] as string)).toContain("session-2.m4a");
  });

  it("P1-51: non-forced mid-cycle state-change arrival triggers a follow-up cycle", async () => {
    // mockLoad is never reset between tests, so check the delta from this test only.
    const loadsBefore = mockLoad.mock.calls.length;

    let resolveLoad!: (v: Library) => void;
    const deferred = new Promise<Library>((r) => { resolveLoad = r; });
    mockLoad.mockReturnValueOnce(deferred);

    const p1 = syncToWatch();
    // Simulates onWatchStateChange callback arriving while the loop is awaiting audioUri.
    void syncToWatch(false); // non-forced — sets _pendingNonForced

    resolveLoad(ONE_RECORDING);
    await p1;

    // Allow the follow-up cycle's microtasks to settle.
    await new Promise<void>((r) => setTimeout(r, 0));

    // library.load is called once for cycle 1 and once for the follow-up cycle.
    expect(mockLoad.mock.calls.length - loadsBefore).toBe(2);
  });
});
