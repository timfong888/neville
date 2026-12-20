// Tests for issue #694: reference code on network failure, retry on network error,
// and idempotent debit+refund when the same attempt ID is sent twice.
import { describe, expect, it } from "vitest";
import { makeManifestation } from "@/lib/create";
import { ApiError } from "@/lib/api/client";
import type { Recording, WishRequest } from "@/lib/api/client";

const WISH = { want: "I am calm and confident", name: "Alex" };

// A minimal Recording that satisfies the shape makeManifestation expects.
function fakeRecording(opts: { attemptId?: string } = {}): Recording {
  return {
    audio: new ArrayBuffer(4),
    mime: "audio/mpeg",
    lines: ["I am calm.", "I am confident."],
    voiceId: "",        // resolveVoice("") falls back to the default voice
    source: "model",
    ...(opts.attemptId ? { attemptId: opts.attemptId } : {}),
  };
}

// ── Item 2 ────────────────────────────────────────────────────────────────────
// makeManifestation retries once on a network error with the SAME attempt ID.
// This test fails on main (no retry = api.manifest called only once).

describe("#694 — network-error retry", () => {
  it("retries once on TypeError (network error) and uses the same attempt ID both times", async () => {
    const capturedIds: Array<string | undefined> = [];
    let callCount = 0;

    const fakeApi = {
      manifest: async (_req: WishRequest, opts: { attemptId?: string } = {}): Promise<Recording> => {
        capturedIds.push(opts.attemptId);
        callCount++;
        if (callCount === 1) throw new TypeError("Failed to fetch");
        return fakeRecording({ attemptId: opts.attemptId });
      },
    };

    await makeManifestation(fakeApi, WISH, false, "attempt-694-retry");

    expect(callCount).toBe(2);
    expect(capturedIds[0]).toBe("attempt-694-retry");
    expect(capturedIds[1]).toBe("attempt-694-retry"); // same ID on retry — no second debit
  });

  it("does not retry on ApiError — server responded, no second charge possible", async () => {
    let callCount = 0;
    const fakeApi = {
      manifest: async (): Promise<Recording> => {
        callCount++;
        throw new ApiError("Recording is not available.", 503, "off");
      },
    };
    await makeManifestation(fakeApi, WISH, false, "attempt-694-api");
    expect(callCount).toBe(1);
  });

  it("succeeds on retry — recording is not null when second attempt succeeds", async () => {
    let callCount = 0;
    const fakeApi = {
      manifest: async (_req: WishRequest, opts: { attemptId?: string } = {}): Promise<Recording> => {
        callCount++;
        if (callCount === 1) throw new TypeError("network error");
        return fakeRecording({ attemptId: opts.attemptId });
      },
    };
    const made = await makeManifestation(fakeApi, WISH, false, "attempt-694-ok");
    expect(made.recording).not.toBeNull();
    expect(made.networkError).toBeUndefined(); // cleared on success
  });
});

// ── Item 1 ────────────────────────────────────────────────────────────────────
// Reference code shown even when the request never reached the server.

describe("#694 — reference code on network failure", () => {
  it("sets supportCode from the client attempt ID when both attempts fail with a network error", async () => {
    const fakeApi = {
      manifest: async (): Promise<Recording> => { throw new TypeError("Failed to fetch"); },
    };
    const made = await makeManifestation(fakeApi, WISH, false, "abcd1234-0000-0000-0000-000000000000");
    expect(made.recording).toBeNull();
    expect(made.supportCode).toBe("abcd1234"); // codeRef of the attempt ID
  });

  it("sets networkError:true so callers can fire a client PostHog event", async () => {
    const fakeApi = {
      manifest: async (): Promise<Recording> => { throw new TypeError("Failed to fetch"); },
    };
    const made = await makeManifestation(fakeApi, WISH, false, "attempt-694-net");
    expect(made.networkError).toBe(true);
  });

  it("does not set networkError when ApiError — the server responded", async () => {
    const fakeApi = {
      manifest: async (): Promise<Recording> => {
        throw new ApiError("Server error", 503, "off");
      },
    };
    const made = await makeManifestation(fakeApi, WISH, false, "attempt-694-api2");
    expect(made.networkError).toBeUndefined();
  });

  it("passes hint from ApiError through to Made — fails on main without #253 fix", async () => {
    const fakeApi = {
      manifest: async (): Promise<Recording> => {
        throw new ApiError(
          "The voice could not be recorded just now.",
          502,
          "voice_failed",
          undefined,
          { hint: "Provider issues usually clear quickly — tap Retry." },
        );
      },
    };
    const made = await makeManifestation(fakeApi, WISH, true, "attempt-253-hint");
    expect(made.hint).toBe("Provider issues usually clear quickly — tap Retry.");
  });
});

// ── Item 3 ────────────────────────────────────────────────────────────────────
// Same attempt ID sent twice → one debit and one refund.
// This test validates the DB-level idempotency guard that makes client retry safe.
// It fails without the once_key dedup in creditsDb (spendCredit).
import { PGlite } from "@electric-sql/pglite";
import path from "node:path";
// @ts-expect-error plain .mjs script, no type declarations
import { runMigrations } from "../scripts/migrate-core.mjs";
import { creditBalance, refundCredit, spendCredit } from "@/lib/server/creditsDb";
import type { Db } from "@/lib/server/libraryDb";

describe("#694 — same attempt ID: one debit and one refund", () => {
  it("retrying with the same attempt ID does not debit again after a refund", async () => {
    const pg = new PGlite();
    const client = {
      query: async (text: string, params?: unknown[]) => {
        if (params) return pg.query(text, params);
        const r = await pg.exec(text);
        return r[r.length - 1] ?? { rows: [] };
      },
    };
    const quiet = () => undefined;
    await runMigrations(client, path.join(process.cwd(), "db", "migrations"), quiet);

    const db: Db = { query: (q, p) => pg.query(q, p) as Promise<{ rows: Record<string, unknown>[] }> };
    const tx = <T>(fn: (d: Db) => Promise<T>): Promise<T> =>
      pg.transaction((t) => fn({ query: (q, p) => t.query(q, p) as Promise<{ rows: Record<string, unknown>[] }> }));

    // Set up user and credits
    await pg.query(`insert into "user" (id, name, email, "emailVerified") values ('u-694', 'Test', 'u694@x.test', true)`);
    await pg.query(`insert into credit_ledger (user_id, delta, reason) values ('u-694', 3, 'free')`);

    const M = { cost: 1, route: "/api/manifest", action: "manifest" };
    const AID = "attempt-694-idempotent";

    // First attempt: debit
    const r1 = await tx((d) => spendCredit(d, "u-694", { ...M, attemptId: AID }));
    expect(r1.ok).toBe(true);
    expect(r1.balance).toBe(2); // 3 - 1 = 2

    // Server fails → refund
    await refundCredit(db, "u-694", M, r1.spendId!);
    const balanceAfterRefund = await creditBalance(db, "u-694");
    expect(balanceAfterRefund).toBe(3); // back to 3

    // Client retries with SAME attempt ID → must not debit again
    const r2 = await tx((d) => spendCredit(d, "u-694", { ...M, attemptId: AID }));
    expect(r2.ok).toBe(false);
    expect(r2.duplicate).toBe(true);
    expect(r2.duplicateStatus).toBe("refunded");
    expect(r2.balance).toBe(3); // still 3 — no second debit

    // Balance confirms one debit, one refund
    const finalBalance = await creditBalance(db, "u-694");
    expect(finalBalance).toBe(3);
  });
});
