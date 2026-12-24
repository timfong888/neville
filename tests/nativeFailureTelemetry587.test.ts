// #587: a failed re-record or Deepen is reported by the app.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Manifestation } from "@/lib/library/model";

const m = vi.hoisted(() => ({
  rerecord: vi.fn(), deepen: vi.fn(), clientEvent: vi.fn(), save: vi.fn(), keepAndSave: vi.fn(),
}));

vi.mock("@/native/src/api", () => ({ api: { rerecord: m.rerecord, deepen: m.deepen, clientEvent: m.clientEvent } }));
vi.mock("@/native/src/config", () => ({ PAYWALL_ENABLED: false }));
vi.mock("@/native/src/seams/kv", () => ({ kv: { get: vi.fn().mockResolvedValue(null), set: vi.fn(), remove: vi.fn() } }));
vi.mock("@/native/src/seams/library", () => ({ library: { save: m.save, get: vi.fn(), audioUri: vi.fn() } }));
vi.mock("@/native/src/seams/audio", () => ({ audio: { play: vi.fn() } }));
vi.mock("@/native/src/player/nowPlayingStore", () => ({ nowPlaying: { play: vi.fn() } }));
vi.mock("@/native/src/creditsStore", () => ({ refreshCredits: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/native/src/create/saveRecovery", () => ({ keepAndSave: m.keepAndSave, retryPendingSave: vi.fn() }));

import { startRecording, initSession } from "@/native/src/rerecordSession";
import { startDeepen } from "@/native/src/create/deepenSession";
import { ApiError } from "@/lib/api/client";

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
  Object.values(m).forEach((f) => f.mockReset());
  m.clientEvent.mockResolvedValue(undefined);
  m.keepAndSave.mockResolvedValue({ ok: true });
});

describe("#587 re-record", () => {
  it("reports a network failure once", async () => {
    m.rerecord.mockRejectedValue(new TypeError("Network request failed"));
    await rerecord("a");
    expect(m.clientEvent.mock.calls).toEqual([["attempt_failed", { attempt_id: attemptId, route: "rerecord", stage: "network", reason_code: "network_error" }]]);
  });

  it("reports a paid recording that could not be saved", async () => {
    m.rerecord.mockResolvedValue(reply);
    m.save.mockRejectedValue(new Error("disk full"));
    await rerecord("b");
    expect(m.clientEvent.mock.calls).toEqual([["attempt_failed", { attempt_id: attemptId, route: "rerecord", stage: "save", reason_code: "save_error" }]]);
  });

  it("reports a paid recording dropped because another item took over", async () => {
    m.rerecord.mockImplementation(async () => { initSession("other", false); return reply; });
    await rerecord("d");
    expect(m.save).not.toHaveBeenCalled();
    expect(m.clientEvent.mock.calls).toEqual([["attempt_failed", { attempt_id: attemptId, route: "rerecord", stage: "save", reason_code: "save_error" }]]);
  });

  it("reports a server error answer", async () => {
    m.rerecord.mockRejectedValue(new ApiError("slow", 504, "timeout", undefined, { attemptId: "a" }));
    await rerecord("e");
    expect(m.clientEvent.mock.calls).toEqual([["attempt_failed", { attempt_id: attemptId, route: "rerecord", stage: "network", reason_code: "timeout" }]]);
  });

});

describe("#587 deepen", () => {
  it("reports a network failure once", async () => {
    m.deepen.mockRejectedValue(new TypeError("Network request failed"));
    startDeepen(params);
    await wait();
    expect(m.clientEvent.mock.calls).toEqual([["attempt_failed", { attempt_id: attemptId, route: "deepen", stage: "network", reason_code: "network_error" }]]);
  });

  it("reports a paid result that could not be saved", async () => {
    m.deepen.mockResolvedValue(reply);
    m.keepAndSave.mockResolvedValue({ ok: false, reason: "disk full" });
    startDeepen(params);
    await wait();
    expect(m.clientEvent.mock.calls).toEqual([["attempt_failed", { attempt_id: attemptId, route: "deepen", stage: "save", reason_code: "save_error" }]]);
  });

  it.each([401, 404])("reports a failed audio download (%i, no attempt header)", async (status) => {
    m.deepen.mockRejectedValue(new ApiError("Not found.", status, undefined, undefined, {}));
    startDeepen(params);
    await wait();
    expect(m.clientEvent.mock.calls).toEqual([["attempt_failed", { attempt_id: attemptId, route: "deepen", stage: "network", reason_code: "server_error" }]]);
  });

  it("reports a writer failure even when the server supplied an attempt ID", async () => {
    m.deepen.mockRejectedValue(new ApiError("private script text", 422, "writer_error", undefined, { attemptId: "a" }));
    startDeepen(params);
    await vi.waitFor(() => expect(m.clientEvent.mock.calls).toEqual([["attempt_failed", { attempt_id: attemptId, route: "deepen", stage: "network", reason_code: "server_error" }]]));
  });

  it("stays quiet on a deliberate refusal", async () => {
    m.deepen.mockRejectedValue(new ApiError("none left", 402, "no_credits", undefined, { attemptId: "a" }));
    startDeepen(params);
    await wait();
    expect(m.clientEvent).not.toHaveBeenCalled();
  });
});
