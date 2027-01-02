// #587: a failed re-record or Deepen is reported by the app.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Manifestation } from "@/lib/library/model";

const m = vi.hoisted(() => ({
  rerecord: vi.fn(), deepen: vi.fn(), clientEvent: vi.fn(), save: vi.fn(),
  /** The phone's storage. It outlives a restart. */
  disk: new Map<string, string>(),
  items: new Map<string, Manifestation>(), pending: new Map<string, { variation: Manifestation }>(),
}));

vi.mock("@/native/src/api", () => ({ api: { rerecord: m.rerecord, deepen: m.deepen, clientEvent: m.clientEvent } }));
vi.mock("@/native/src/config", () => ({ PAYWALL_ENABLED: false }));
vi.mock("@/native/src/seams/kv", () => ({ kv: {
  get: async (k: string) => m.disk.get(k) ?? null,
  set: async (k: string, v: string) => m.disk.set(k, v) !== undefined,
  remove: async (k: string) => void m.disk.delete(k),
} }));
vi.mock("@/native/src/seams/library", () => ({ library: {
  save: async (x: Manifestation, audio: unknown) => { await m.save(x, audio); m.items.set(x.id, x); },
  get: async (id: string) => m.items.get(id) ?? item(id),
  audioUri: vi.fn(),
} }));
vi.mock("@/native/src/seams/pendingStore", () => ({ pendingStore: {
  put: async (x: { variation: Manifestation }) => void m.pending.set(x.variation.id, x),
  list: async () => [...m.pending.values()],
  remove: async (id: string) => void m.pending.delete(id),
} }));
vi.mock("@/native/src/seams/audio", () => ({ audio: { play: vi.fn() } }));
vi.mock("@/native/src/player/nowPlayingStore", () => ({ nowPlaying: { play: vi.fn() } }));
vi.mock("@/native/src/creditsStore", () => ({ refreshCredits: vi.fn().mockResolvedValue(undefined) }));

import { editSaved, startRecording, initSession } from "@/native/src/rerecordSession";
import { SAVE_DELAYS_MS } from "@/native/src/create/saveRecovery";
import { startDeepen } from "@/native/src/create/deepenSession";
import { ApiError, createApi } from "@/lib/api/client";

const item = (id: string): Manifestation => ({
  id, title: "t", want: "w", firstName: "", lines: ["I am calm."], voiceId: "v", voiceName: "V",
  hasAudio: false, createdAt: 1, updatedAt: 1,
} as Manifestation);
const reply = { audio: new ArrayBuffer(1), mime: "audio/mpeg", lines: ["I am calm."], voiceId: "v" };
const wait = () => new Promise<void>((r) => setTimeout(r, 20));
const params = { parentId: "p", want: "w", focus: "I am", name: "", voiceId: "v", durationMinutes: 5 as const };
const attemptId = expect.stringMatching(/^[0-9a-f-]{36}$/);

async function rerecord(id: string) {
  initSession(id, false);
  await startRecording(item(id));
  await wait();
}

beforeEach(() => {
  Object.values(m).forEach((f) => { if (typeof f === "function") f.mockReset(); });
  for (const store of [m.disk, m.items, m.pending]) store.clear();
  SAVE_DELAYS_MS.length = 1;
  m.clientEvent.mockResolvedValue(undefined);
});

describe("#587 re-record", () => {
  it("reports a network failure once", async () => {
    m.rerecord.mockRejectedValue(new TypeError("Network request failed"));
    await rerecord("a");
    expect(m.clientEvent.mock.calls).toEqual([["attempt_failed", { attempt_id: attemptId, route: "rerecord", stage: "network", reason_code: "network_error", error_class: "other" }]]);
  });

  it("reports a paid recording that could not be saved", async () => {
    m.rerecord.mockResolvedValue(reply);
    m.save.mockRejectedValue(new Error("disk full"));
    await rerecord("b");
    expect(m.clientEvent.mock.calls).toEqual([["attempt_failed", { attempt_id: attemptId, route: "rerecord", stage: "save", reason_code: "save_error", error_class: "save" }]]);
  });

  it("saves a paid recording when another item is opened while it is made (NEV-102)", async () => {
    m.rerecord.mockImplementation(async () => { initSession("other", false); editSaved("other"); return reply; });
    await rerecord("d");
    expect(m.save).toHaveBeenCalledWith(expect.objectContaining({ id: "d", hasAudio: true }), expect.anything());
    expect(m.clientEvent).not.toHaveBeenCalled();
  });

  it("sends one request at a time, and a request that never answers gives up its place (NEV-102)", async () => {
    vi.useFakeTimers();
    try {
      m.rerecord.mockImplementationOnce((_lines, _voice, { signal }: { signal: AbortSignal }) => new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      })).mockResolvedValue(reply);
      const hung = startRecording(item("hung"));
      await startRecording(item("hung"));
      await startRecording(item("next"));
      await vi.advanceTimersByTimeAsync(0);
      expect(m.rerecord).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(90_000);
      await hung;
      await startRecording(item("next"));
      expect(m.rerecord).toHaveBeenCalledTimes(2);
      expect(m.save).toHaveBeenCalledWith(expect.objectContaining({ id: "next" }), expect.anything());
    } finally { vi.useRealTimers(); }
  });

  it("the download of an answer gets its own time limit, and a stalled one gives up its place (NEV-102)", async () => {
    vi.useFakeTimers();
    try {
      // The real client: headers arrive after 80 s, and the audio `downloadMs` later.
      const answering = (downloadMs: number) => async (...args: Parameters<ReturnType<typeof createApi>["rerecord"]>) => createApi({
        baseUrl: "https://x.test",
        fetch: (async (_url: string, init: RequestInit) => {
          await new Promise((r) => setTimeout(r, 80_000));
          return new Response(new ReadableStream({ start(c) {
            const done = setTimeout(() => { c.enqueue(new Uint8Array([1])); c.close(); }, downloadMs);
            init.signal?.addEventListener("abort", () => { clearTimeout(done); c.error(new DOMException("Aborted", "AbortError")); });
          } }), { headers: { "content-type": "audio/mpeg", "X-Voice-Id": "v" } });
        }) as typeof fetch,
      }).rerecord(...args);

      m.rerecord.mockImplementationOnce(answering(60_000));
      const slow = startRecording(item("slow"));
      await vi.advanceTimersByTimeAsync(140_000);
      await slow;
      expect(m.save).toHaveBeenCalledWith(expect.objectContaining({ id: "slow" }), expect.anything());

      m.rerecord.mockImplementationOnce(answering(10 * 60_000)).mockResolvedValue(reply);
      const stalled = startRecording(item("stalled"));
      await vi.advanceTimersByTimeAsync(170_000);
      await stalled;
      await startRecording(item("after"));
      expect(m.save.mock.calls.map(([saved]) => saved.id)).toEqual(["slow", "after"]);
    } finally { vi.useRealTimers(); }
  });

  it("reports a server error answer", async () => {
    m.rerecord.mockRejectedValue(new ApiError("slow", 504, "timeout", undefined, { attemptId: "a" }));
    await rerecord("e");
    expect(m.clientEvent.mock.calls).toEqual([["attempt_failed", { attempt_id: attemptId, route: "rerecord", stage: "network", reason_code: "timeout", error_class: "timeout" }]]);
  });

});

describe("NEV-101: the failure event names the kind of error, never its text", () => {
  it.each([
    ["fetch failed: The network connection was lost.", "connection_reset"],
    ["java.net.SocketException: Connection reset", "connection_reset"],
    ["unexpected end of stream", "connection_reset"],
    ["fetch failed: The request timed out.", "timeout"],
    ["fetch failed: The Internet connection appears to be offline.", "offline"],
    ["Unable to resolve host \"getneville.vercel.app\"", "connect_failed"],
    ["Something private about my wish", "other"],
  ])("%s -> %s", async (message, error_class) => {
    m.rerecord.mockRejectedValue(new Error(message));
    await rerecord(`class-${message}`);
    expect(m.clientEvent.mock.calls).toEqual([["attempt_failed", { attempt_id: attemptId, route: "rerecord", stage: "network", reason_code: "network_error", error_class }]]);
  });
});

describe("NEV-101: Try again on a failed re-record", () => {
  const sentId = (i: number) => m.rerecord.mock.calls[i][2].attemptId as string;
  const answered = (status: number, code: string, data = {}) => new ApiError("x", status, code, undefined, { attemptId: "a", ...data });
  /** Fails once with `e`, then taps Record again with `again`. */
  async function twoTaps(id: string, e: unknown, again = item(id)) {
    m.rerecord.mockRejectedValueOnce(e).mockResolvedValue(reply);
    await rerecord(id);
    await startRecording(again);
    expect(m.rerecord).toHaveBeenCalledTimes(2);
    return sentId(0) === sentId(1);
  }

  it.each([
    ["no answer arrived", new TypeError("Network request failed")],
    ["the platform answered without an attempt id", new ApiError("x", 504)],
    ["the first try is still running", answered(409, "attempt_already_used")],
    ["the kept copy could not be read", answered(503, "replay_unavailable")],
    ["the session had expired", answered(401, "sign_in_required")],
  ])("sends the same attempt id when %s", async (why, e) => {
    expect(await twoTaps(`same-${why}`, e)).toBe(true);
  });

  it.each([
    ["the credit was returned", answered(502, "voice_failed", { creditReturned: true })],
    ["a tester's voice failed", answered(502, "voice_failed")],
    ["the kept recording is gone", answered(409, "attempt_fulfilled_no_replay")],
    ["the first try was refunded", answered(409, "attempt_refunded")],
  ])("sends a new attempt id when %s", async (why, e) => {
    expect(await twoTaps(`new-${why}`, e)).toBe(false);
  });

  it("sends nothing when the recording arrived but was not saved: the kept copy is saved", async () => {
    m.rerecord.mockResolvedValue(reply);
    m.save.mockRejectedValueOnce(new Error("disk full"));
    await rerecord("unsaved");
    await startRecording(item("unsaved"));
    expect(m.rerecord).toHaveBeenCalledTimes(1);
    expect(m.items.get("unsaved")?.hasAudio).toBe(true);
  });

  it("sends a new attempt id when the script, voice or tone changed", async () => {
    const lost = new TypeError("Network request failed");
    expect(await twoTaps("lines", lost, { ...item("lines"), lines: ["I am new."] })).toBe(false);
    m.rerecord.mockClear();
    expect(await twoTaps("tone", lost, { ...item("tone"), tone: "sleep" })).toBe(false);
  });

  it("a Record tap after a success is a new attempt", async () => {
    await twoTaps("fresh", new TypeError("Network request failed"));
    initSession("elsewhere", true);
    await rerecord("fresh");
    expect(sentId(2)).not.toBe(sentId(1));
  });

  it("stops waiting for a first try the server can no longer be running", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    m.rerecord.mockRejectedValue(answered(409, "attempt_already_used"));
    await rerecord("dead");
    now.mockReturnValue(1_091_000);
    await startRecording(item("dead"));
    await startRecording(item("dead"));
    now.mockRestore();
    expect(sentId(1)).toBe(sentId(0));
    expect(sentId(2)).not.toBe(sentId(1));
  });
});

describe("NEV-102 (5): the attempt id of an unfinished re-record is saved on the phone", () => {
  const lost = new TypeError("Network request failed");
  const refunded = new ApiError("x", 502, "voice_failed", undefined, { attemptId: "a", creditReturned: true });
  const ids = () => m.rerecord.mock.calls.map((c) => c[2].attemptId as string);
  const rec = (over: Partial<Manifestation> = {}): Manifestation => ({ ...item("kept"), hasAudio: true, recordedAt: 5, ...over });
  const restart = async () => { vi.resetModules(); return import("@/native/src/rerecordSession"); };

  it("is saved with its request before the request is sent", async () => {
    let saved = "";
    m.rerecord.mockImplementation(async () => { saved = [...m.disk.values()].join(); throw lost; });
    await startRecording(rec({ id: "before" }));
    expect(saved).toContain(ids()[0]);
    expect(saved).toContain("I am calm.");
  });

  it.each([
    ["the same request", {}, true],
    ["a new title", { title: "Renamed", updatedAt: 9 }, true],
    ["an edit that was undone", { hasUnrecordedEdit: true }, true],
    ["a changed script", { lines: ["I am new."] }, false],
    ["a changed tone", { tone: "sleep" }, false],
    ["a changed speed", { speedStep: "faster" }, false],
    ["changed pauses", { cadenceStep: "long" }, false],
    ["a newer recording already saved", { recordedAt: 6 }, false],
  ] as [string, Partial<Manifestation>, boolean][])("after a restart, %s", async (_name, over, same) => {
    m.rerecord.mockRejectedValue(lost);
    await (await restart()).startRecording(rec());
    await (await restart()).startRecording(rec(over));
    expect(ids()).toHaveLength(2);
    expect(ids()[1] === ids()[0]).toBe(same);
  });

  it("a changed voice sends a new id, and a refund of that one does not drop the first", async () => {
    m.rerecord.mockRejectedValueOnce(lost).mockRejectedValueOnce(refunded).mockRejectedValue(lost);
    const first = rec({ id: "two" });
    await startRecording(first, "heygen-nadine");
    await startRecording(first, "heygen-tabitha");
    await startRecording(first, "heygen-nadine");
    await startRecording(first, "heygen-tabitha");
    expect(ids()[2]).toBe(ids()[0]);
    expect(new Set(ids()).size).toBe(3);
  });

  describe("how long a resumed id waits for a run that is still being made", () => {
    const stillMade = "attempt_already_used";
    const T0 = 1_000_000;
    /** Taps Record at each time, restarting the app before the taps named in `restarts`. */
    async function taps(id: string, steps: [seconds: number, answer: unknown][], restarts: number[] = []) {
      const now = vi.spyOn(Date, "now");
      let session = await restart();
      for (const [i, [seconds, answer]] of steps.entries()) {
        if (restarts.includes(i)) session = await restart();
        now.mockReturnValue(T0 + seconds * 1000);
        // A restart loads the ApiError class again, so the answer is built from the one the session checks against.
        const { ApiError: Current } = await import("@/lib/api/client");
        m.rerecord.mockRejectedValueOnce(answer === stillMade ? new Current("x", 409, stillMade, undefined, { attemptId: "a" }) : answer);
        await session.startRecording(rec({ id }));
      }
      now.mockRestore();
      expect(ids()).toHaveLength(steps.length);
      return ids().map((sent) => ids().indexOf(sent));
    }

    it.each([["in one app run", [1]], ["with a restart before every tap", [1, 2, 3]]])("the wait starts at the send that reached the server, %s", async (_name, restarts) => {
      // Offline; 5 minutes later the send is charged and its answer lost; 15 s later the server is still making it.
      expect(await taps("resumed", [[0, lost], [300, lost], [315, stillMade], [330, lost]], restarts)).toEqual([0, 0, 0, 0]);
    });

    it("asking again does not extend the wait, so a run that died on the server does not block Re-Record", async () => {
      expect(await taps("died", [[0, lost], [300, lost], [315, stillMade], [380, stillMade], [391, stillMade], [400, lost]], [3, 5])).toEqual([0, 0, 0, 0, 0, 5]);
    });
  });

  it.each(["not json", '"id"', "null", "{}", "7", "[null]", "[{}]", '[{"attemptId":"x","sentAt":1,"request":null}]'])("a stored value that is not a list of attempts counts as empty: %s", async (value) => {
    m.disk.set("unfinishedRerecord:kept", value);
    m.rerecord.mockRejectedValue(lost);
    const session = await restart();
    const { loadAttempts, unfinishedChoices } = await import("@/native/src/unfinishedRerecord");
    await loadAttempts("kept");
    expect(unfinishedChoices(rec())).toBeUndefined();
    await session.startRecording(rec());
    expect(ids()).toEqual([attemptId]);
    expect(session.getRerecordState("kept").status).toBe("failed");
  });

  it("an attempt stored beside a broken entry is still used", async () => {
    m.rerecord.mockRejectedValue(lost);
    await (await restart()).startRecording(rec());
    const [key, value] = [...m.disk][0];
    m.disk.set(key, JSON.stringify([null, ...JSON.parse(value)]));
    await (await restart()).startRecording(rec());
    expect(ids()[1]).toBe(ids()[0]);
  });

  it("a phone that refuses to store anything still records, and keeps the id until the app closes", async () => {
    const full = vi.spyOn(m.disk, "set").mockReturnValue(undefined as never);
    m.rerecord.mockRejectedValue(lost);
    await startRecording(rec({ id: "full" }));
    await startRecording(rec({ id: "full" }));
    full.mockRestore();
    expect(ids()).toHaveLength(2);
    expect(ids()[1]).toBe(ids()[0]);
  });

  it("a refunded attempt leaves no id behind, and the next tap after a restart sends a new one", async () => {
    m.rerecord.mockRejectedValue(refunded);
    await startRecording(rec({ id: "refunded" }));
    expect(m.disk.size).toBe(0);
    await (await restart()).startRecording(rec({ id: "refunded" }));
    expect(ids()[1]).not.toBe(ids()[0]);
  });

  it("a saved recording leaves no id behind, also of an earlier lost attempt", async () => {
    m.rerecord.mockRejectedValueOnce(lost).mockResolvedValue(reply);
    m.items.set("saved", rec({ id: "saved" }));
    await startRecording(rec({ id: "saved" }), "heygen-nadine");
    expect(m.disk.size).toBe(1);
    await startRecording(rec({ id: "saved" }), "heygen-tabitha");
    expect(m.disk.size).toBe(0);
  });
});

describe("#587 deepen", () => {
  it("reports a network failure once", async () => {
    m.deepen.mockRejectedValue(new TypeError("Network request failed"));
    startDeepen(params);
    await wait();
    expect(m.clientEvent.mock.calls).toEqual([["attempt_failed", { attempt_id: attemptId, route: "deepen", stage: "network", reason_code: "network_error", error_class: "other" }]]);
  });

  it("reports a paid result that could not be saved", async () => {
    m.deepen.mockResolvedValue(reply);
    m.save.mockRejectedValue(new Error("disk full"));
    startDeepen(params);
    await wait();
    expect(m.clientEvent.mock.calls).toEqual([["attempt_failed", { attempt_id: attemptId, route: "deepen", stage: "save", reason_code: "save_error", error_class: "save" }]]);
  });

  it.each([401, 404])("reports a failed audio download (%i, no attempt header)", async (status) => {
    m.deepen.mockRejectedValue(new ApiError("Not found.", status, undefined, undefined, {}));
    startDeepen(params);
    await wait();
    expect(m.clientEvent.mock.calls).toEqual([["attempt_failed", { attempt_id: attemptId, route: "deepen", stage: "network", reason_code: "server_error", error_class: "server" }]]);
  });

  it("reports a writer failure even when the server supplied an attempt ID", async () => {
    m.deepen.mockRejectedValue(new ApiError("private script text", 422, "writer_error", undefined, { attemptId: "a" }));
    startDeepen(params);
    await vi.waitFor(() => expect(m.clientEvent.mock.calls).toEqual([["attempt_failed", { attempt_id: attemptId, route: "deepen", stage: "network", reason_code: "server_error", error_class: "server" }]]));
  });

  it("stays quiet on a deliberate refusal", async () => {
    m.deepen.mockRejectedValue(new ApiError("none left", 402, "no_credits", undefined, { attemptId: "a" }));
    startDeepen(params);
    await wait();
    expect(m.clientEvent).not.toHaveBeenCalled();
  });
});
