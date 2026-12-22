/**
 * Shared scaffolding for route-level tests of POST /api/deepen.
 *
 * Each test file keeps its own `vi.mock(...)` calls (vitest hoists them per file) but points the
 * factories here, so the mock bodies live once. Per-test control goes through a `DeepenState`
 * created in `vi.hoisted` and read by the factories at call time.
 *
 * Usage:
 *   const { state } = await vi.hoisted(async () => ({
 *     state: (await import("./helpers/deepen-route-mocks")).newDeepenState(),
 *   }));
 *   vi.mock("@/lib/server/paywall", async () => (await import("./helpers/deepen-route-mocks")).paywallMock(state));
 */

export type VizResult =
  | { ok: true; script: { lines: string[]; refrain: string; title?: string; source: "model"; model: string; costUsd: number } }
  | { ok: false; reason: string };

export type SpeechResult =
  | { ok: true; audio: ArrayBuffer; mime: "audio/wav" | "audio/mpeg"; requests: number; ids: string[]; speedApplied: boolean; sentChars: number; starts?: number[] }
  | { ok: false; status: number; message: string };

/** What the paywall keeps for a retry of a finished attempt (lib/server/paywall.ts StoredReply). */
export type StoredReplyLike = { body: Record<string, unknown>; headers: Record<string, string> };

export type DeepenState = {
  /** isAdultTierUser() answer. */
  allowlisted: boolean;
  /** currentUser() answer. */
  user: { id: string; email: string } | null;
  /** writeVisualizationScript() answer, and the options it was called with. */
  writer: VizResult;
  writerArgs: Array<Record<string, unknown>>;
  /** vetScript() answer. */
  vet: Record<string, unknown>;
  /** synthesize() answer, and the (model, voice, format, atomic) of each call. */
  speech: SpeechResult;
  synthCalls: Array<Record<string, unknown>>;
  /** charged.refund() count and every value handed to charged.fulfil(). */
  refunds: number;
  fulfilled: unknown[];
  /** When set, priorAttempt() hands it to the route's replay callback. */
  prior: StoredReplyLike | null;
  /** isPendingUpload() answer, for the replay path. */
  pendingUpload: boolean;
  /** Mutable copy of the real LIMITS, filled in by limitsMock(). */
  limits: Record<string, unknown> | null;
};

export const PARENT_UUID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";

export function okSpeech(bytes = 1000): SpeechResult {
  return { ok: true, audio: new ArrayBuffer(bytes), mime: "audio/wav", requests: 1, ids: [], speedApplied: true, sentChars: 10 };
}

export function newDeepenState(): DeepenState {
  return {
    allowlisted: false,
    user: null,
    writer: { ok: false, reason: "no_model" },
    writerArgs: [],
    vet: { ok: true, model: "vet-model", costUsd: 0, explicit: false },
    speech: okSpeech(),
    synthCalls: [],
    refunds: 0,
    fulfilled: [],
    prior: null,
    pendingUpload: false,
    limits: null,
  };
}

/** Resets the per-test fields; the limits copy keeps its identity so the route's import stays bound to it. */
export function resetDeepenState(state: DeepenState): void {
  const fresh = newDeepenState();
  for (const k of Object.keys(fresh) as Array<keyof DeepenState>) {
    if (k === "limits") continue;
    (state as Record<string, unknown>)[k] = fresh[k];
  }
}

/** A POST /api/deepen request with safe defaults; override any body field. */
export function deepenRequest(overrides: Record<string, unknown> = {}): Request {
  return new Request("http://localhost/api/deepen", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-real-ip": "1.2.3.4" },
    body: JSON.stringify({
      parentId: PARENT_UUID,
      want: "wake up refreshed every morning",
      focus: "I am at peace",
      name: "Sam",
      voiceId: "heygen-bram",
      durationMinutes: 3,
      ...overrides,
    }),
  });
}

// ── vi.mock factory bodies ────────────────────────────────────────────────────

export function writerMock(state: DeepenState) {
  return {
    writeVisualizationScript: async (opts: Record<string, unknown>) => {
      state.writerArgs.push({ ...opts });
      return state.writer;
    },
  };
}

export function vetMock(state: DeepenState) {
  return { vetScript: async () => state.vet };
}

export function tierMock(state: DeepenState) {
  return { isAdultTierUser: () => state.allowlisted, adultTierEnabled: () => true };
}

export function ttsMock(state: DeepenState) {
  return {
    synthesize: async (opts: Record<string, unknown>) => {
      state.synthCalls.push({ model: opts.model, voice: opts.voice, format: opts.format, atomic: opts.atomic });
      return state.speech;
    },
  };
}

export function libraryDbMock(state: DeepenState) {
  return { uploadRefusal: async () => null, isPendingUpload: async () => state.pendingUpload, parentRecordingExists: async () => false };
}

export function dbMock() {
  return { getPool: () => ({}), dbConfigured: () => true, withTx: (fn: (db: object) => unknown) => fn({}) };
}

export function vercelFunctionsMock() {
  return { waitUntil: () => undefined };
}

export function paywallMock(state: DeepenState) {
  return {
    runPaid: (fn: (s: { deadlineAt?: number; charged?: unknown; charging?: boolean; timedOut?: boolean }) => Promise<Response>) =>
      fn({
        deadlineAt: Date.now() + 60_000,
        get timedOut() { return false; },
        set timedOut(_v: boolean | undefined) {},
      }),
    charge: async () => ({
      left: 10,
      refund: async () => { state.refunds++; return true; },
      fulfil: async (reply?: unknown) => { state.fulfilled.push(reply); },
    }),
    priorAttempt: async (_session: unknown, _attemptId: string, replay: (reply: StoredReplyLike) => Promise<Response | null>) =>
      state.prior ? replay(state.prior) : null,
    whoIsAsking: async () => ({ email: "test@test.com", id: "u1" }),
    timeoutResponse: (creditReturned?: boolean) =>
      new Response(JSON.stringify({ code: "timeout", ...(creditReturned !== undefined ? { creditReturned } : {}) }), { status: 504 }),
    timeoutAnswer: () => new Response("timeout", { status: 503 }),
    voiceBudget: (_: unknown, ms: number) => ms,
    paywallEnabled: () => false,
  };
}

/**
 * The real limits (config/limits.json) with only the slot and ceiling helpers replaced. LIMITS is a
 * mutable copy kept on `state.limits` so a test can, for example, switch the dedicated adult voice off.
 */
export function limitsMock(state: DeepenState, actual: Record<string, unknown>) {
  state.limits = { ...(actual.LIMITS as Record<string, unknown>) };
  return {
    ...actual,
    LIMITS: state.limits,
    takeSlot: async () => null,
    underCeiling: async () => ({ ok: true, usage: 0 }),
  };
}

export function creditsMock() {
  return { isFilterRelaxed: () => false, isUnlimited: () => false, paywallEnabled: () => false };
}

export function accountsMock(state: DeepenState) {
  return {
    MAX_STORED_AUDIO_BYTES: 50_000_000,
    accountsEnabled: () => true,
    PRIMARY_ORIGIN: "https://neville.test",
    LEGACY_ORIGINS: [] as string[],
    currentUser: async () => state.user,
    reserveAudioKey: async (userId: string, mime: string) => `audio/${userId}/test.${mime === "audio/mpeg" ? "mp3" : "wav"}`,
    reserveGuestAudioKey: async (mime: string) => `deepen/test.${mime === "audio/mpeg" ? "mp3" : "wav"}`,
    storeAudio: async () => undefined,
    sweepStaleAudio: async () => 0,
  };
}

export function ledgerMock() {
  return { record: async () => undefined, estimateSpeech: async () => 0 };
}

export function alertFailureMock() {
  return { alertFailure: () => undefined };
}

export function telemetryMock() {
  return { captureEvent: () => undefined };
}

export function loggerMock() {
  return { forAttempt: () => ({ info: () => {}, warn: () => {} }) };
}
