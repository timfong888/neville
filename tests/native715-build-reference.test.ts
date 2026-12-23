// Issue #715, PR #718 review P1s: the build tag reached the clipboard formatter on no native
// failure path. The Create generation store and the Library re-record store both read the
// server's error and dropped `build` before saving the failure. Each test here fails on the
// PR head before the fix (807b7c9) and passes with it.
//
// Runs in the "native" Vitest project (tests/native*.test.ts); needs `npm ci --prefix native`.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import { failureRef } from "@/lib/failureRef";
import { makeManifestation } from "@/lib/create";
import { transition, type RerecordState } from "@/lib/rerecordState";
import { DEFAULT_VOICE_ID } from "@/lib/voices";

const { apiMock } = vi.hoisted(() => ({ apiMock: { manifest: vi.fn(), rerecord: vi.fn(), deepen: vi.fn(), clientEvent: vi.fn().mockResolvedValue(undefined) } }));
const signedIn = { enabled: true as const, user: { id: "u1", name: "Tim", email: "t@test.com", image: null } };
const resolved = <T,>(v: T) => vi.fn().mockResolvedValue(v);

vi.mock("@/native/src/api", () => ({ api: apiMock }));
vi.mock("@/native/src/config", () => ({ PAYWALL_ENABLED: true, SHOW_VOICE_MODEL: false }));
vi.mock("@/native/src/accountStore", () => ({ currentView: () => ({ account: signedIn, checked: true }) }));
vi.mock("@/native/src/seams/kv", () => ({ kv: { get: resolved(null), set: resolved(true), remove: vi.fn() } }));
vi.mock("@/native/src/seams/library", () => ({ library: { save: resolved(undefined), audioUri: resolved(null), get: vi.fn(), subscribe: () => () => {} } }));
vi.mock("@/native/src/seams/settings", () => ({
  settings: { read: resolved({ voiceId: DEFAULT_VOICE_ID, speedStep: "normal", cadenceStep: "natural" }), write: resolved(true), subscribe: () => () => {} },
}));
vi.mock("@/native/src/seams/audio", () => ({ audio: { play: vi.fn() } }));
vi.mock("@/native/src/player/nowPlayingStore", () => ({ nowPlaying: { play: vi.fn() } }));
vi.mock("@/native/src/creditsStore", () => ({ refreshCredits: resolved(undefined) }));
vi.mock("@/native/src/seams/pendingStore", () => ({ pendingStore: { put: resolved(undefined), list: resolved([]), remove: resolved(undefined) } }));

const ATTEMPT_ID = "f4ed7135-5b44-42b3-8f92-d29db7a12577";
const SUPPORT_CODE = "f4ed7135";
const BUILD = "1a2b3c4d";
/** A 502 from a paid route, with the headers the client keeps: X-Attempt-Id, X-Support-Code, X-Build. */
const voiceFailed = () =>
  new ApiError("The voice had a problem recording.", 502, "voice_failed", undefined, { attemptId: ATTEMPT_ID, supportCode: SUPPORT_CODE, build: BUILD, creditReturned: true });
const settle = () => new Promise<void>((r) => setTimeout(r, 50));
/** A failure with no server answer: no ApiError, so no ids or build from the response. */
const noAnswer = () => new Error("Network request failed");
const UUID = /^[0-9a-f-]{36}$/;

describe("failureRef: one reading of an API failure's reference", () => {
  it("keeps attemptId, supportCode and build from the error", () => {
    expect(failureRef(voiceFailed())).toEqual({ attemptId: ATTEMPT_ID, supportCode: SUPPORT_CODE, build: BUILD });
  });

  it("fills the ids from the fallback when nothing answered, but never a build", () => {
    const ref = failureRef(new Error("Network request failed"), { attemptId: "a-1", supportCode: "a1" });
    expect(ref).toEqual({ attemptId: "a-1", supportCode: "a1" });
    expect(ref.build).toBeUndefined();
  });
});

describe("P1: Create generation failure keeps the build for its reference", () => {
  let session: typeof import("@/native/src/create/session");

  beforeAll(async () => {
    session = await import("@/native/src/create/session");
    session.edit({ want: "I am calm and confident" });
  });
  afterEach(async () => {
    session.leave();
    apiMock.manifest.mockReset();
    await settle();
  });

  it("native session (paywall path): made.build is the server's build from the error", async () => {
    apiMock.manifest.mockRejectedValueOnce(voiceFailed());
    expect(session.create()).toBe(true);
    await settle();
    const made = session.getCreateState().made;
    expect(made?.recording).toBeNull();
    expect(made?.supportCode).toBe(SUPPORT_CODE);
    expect(made?.build).toBe(BUILD);
  });

  it("shared makeManifestation (non-paywall path): the failed Made carries the build too", async () => {
    const api = { manifest: vi.fn().mockRejectedValue(voiceFailed()) };
    const made = await makeManifestation(api, { want: "I am calm", name: "Tim" }, false, "client-attempt");
    expect(made.recording).toBeNull();
    expect(made.build).toBe(BUILD);
  });
});

describe("P1: Library re-record failure keeps the build for its reference", () => {
  const recording: RerecordState = { status: "recording", balance: null, failReason: null, creditReturned: false };

  it("state machine: server_failed stores the build next to attemptId and supportCode", () => {
    const next = transition(recording, { type: "server_failed", reason: "Voice error.", creditReturned: true, supportCode: SUPPORT_CODE, attemptId: ATTEMPT_ID, build: BUILD });
    expect(next.status).toBe("failed");
    expect(next.build).toBe(BUILD);
  });

  it("re-record session: the failed state the Library row renders has the server's build", async () => {
    const rr = await import("@/native/src/rerecordSession");
    const m = { id: "m-715", title: "Calm", want: "I am calm", firstName: "Tim", lines: ["You are calm."], voiceId: DEFAULT_VOICE_ID, voiceName: "Voice", hasAudio: true, createdAt: 0, updatedAt: 0 };
    apiMock.rerecord.mockRejectedValueOnce(voiceFailed());
    rr.initSession(m.id, true);
    await rr.startRecording(m);
    const state = rr.getRerecordState(m.id);
    expect(state.status).toBe("failed");
    expect(state.attemptId).toBe(ATTEMPT_ID);
    expect(state.supportCode).toBe(SUPPORT_CODE);
    expect(state.build).toBe(BUILD);
  });

  it("re-record session, no answer: the failed state keeps the attempt id that was sent, so the row still copies", async () => {
    const rr = await import("@/native/src/rerecordSession");
    const m = { id: "m-715-b", title: "Calm", want: "I am calm", firstName: "Tim", lines: ["You are calm."], voiceId: DEFAULT_VOICE_ID, voiceName: "Voice", hasAudio: true, createdAt: 0, updatedAt: 0 };
    apiMock.rerecord.mockRejectedValueOnce(noAnswer());
    rr.initSession(m.id, true);
    await rr.startRecording(m);
    const sent = (apiMock.rerecord.mock.calls.at(-1)?.[2] as { attemptId?: string }).attemptId;
    expect(sent).toMatch(UUID);
    const state = rr.getRerecordState(m.id);
    expect(state.status).toBe("failed");
    expect(state.attemptId).toBe(sent);
    expect(state.build).toBeUndefined();
  });
});

describe("P1: Deepen failure with no answer keeps the attempt id that was sent", () => {
  it("deepen session: failed state carries the sent attempt id, so GeneratingScreen shows the copy row", async () => {
    const deepen = await import("@/native/src/create/deepenSession");
    apiMock.deepen.mockRejectedValueOnce(noAnswer());
    deepen.startDeepen({ parentId: "m1", want: "I am calm", focus: "I am calm", name: "Tim", voiceId: DEFAULT_VOICE_ID, durationMinutes: 5 });
    await settle();
    const sent = (apiMock.deepen.mock.calls.at(-1)?.[1] as { attemptId?: string }).attemptId;
    expect(sent).toMatch(UUID);
    const state = deepen.getDeepenState();
    expect(state.making).toBe(false);
    expect(state.failedNote).toBe("Network request failed");
    expect(state.attemptId).toBe(sent);
    expect(state.build).toBeNull();
  });
});
