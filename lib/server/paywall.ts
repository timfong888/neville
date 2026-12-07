// The paywall on /api/manifest (#168): sign-in, then one credit per recording.
// Off unless PAYWALL_ENABLED=true; then none of this runs and the route is as it was.
import "server-only";
import { NextResponse } from "next/server";
import { type Action, CREDITS, costOf, isUnlimited, paywallEnabled } from "@/lib/credits";
import { type SignedIn, accountsEnabled, currentUser } from "@/lib/server/accounts";
import { ensureFreeCredit, logTesterSpend, markFulfilled, reconcileUnfulfilledSpends, refundCredit, spendCredit } from "@/lib/server/creditsDb";
import { dbConfigured, getPool, withTx } from "@/lib/server/db";
import { type Db, isPendingUpload } from "@/lib/server/libraryDb";

export type Who = { enabled: false } | { enabled: true; user: SignedIn | null };

/** Step 1, before any guard counts the request: who is asking, or the refusal to send. */
export async function whoIsAsking(req: Request, session?: SignedIn | null): Promise<Who | { response: Response }> {
  if (!paywallEnabled()) return { enabled: false };
  // With the paywall on, accounts and the database must both be there, or nobody could sign in or be charged.
  if (!accountsEnabled() || !dbConfigured()) {
    return { response: NextResponse.json({ code: "off", error: "Recording is not set up here." }, { status: 503 }) };
  }
  const user = session === undefined ? await currentUser(req) : session;
  if (!user && CREDITS.signInRequired) {
    return { response: NextResponse.json({ code: "sign_in_required", error: "Sign in to create a recording." }, { status: 401 }) };
  }
  return { enabled: true, user };
}

export type Charged = {
  /** Value for the X-Credits-Left header: a number, or "unlimited" for a tester. Null when nothing was charged. */
  left: string | null;
  /** Gives the credit back; safe to call more than once. True once the credit is back (or there was nothing to give back), false if every try failed. */
  refund: () => Promise<boolean>;
  /** Marks the recording as delivered, so reconciliation never refunds this spend. Call it just before the success response.
   * Pass `responseMeta` for Deepen with stored audio so a retry can get the stored result back. */
  fulfil: (responseMeta?: Record<string, unknown>) => Promise<void>;
};
const nothing: Charged = { left: null, refund: async () => true, fulfil: async () => undefined };

/** Step 2, after the guards let the request through and before any paid call: spend one credit or refuse with 402. */
export async function charge(who: Who, action: Action, opts?: { attemptId?: string }): Promise<Charged | { response: Response }> {
  if (!who.enabled || !who.user) return nothing; // paywall off, or signed out where sign-in is not required
  const user = who.user;
  const c = { cost: costOf(action), route: `/api/${action}`, action, attemptId: opts?.attemptId };
  if (c.cost <= 0) return nothing; // a free action
  try {
    if (isUnlimited(user)) {
      await logTesterSpend(getPool() as unknown as Db, user.id, c);
      return { left: "unlimited", refund: async () => true, fulfil: async () => undefined };
    }
    const out = await withTx(async (db) => {
      // Heal first: a spend of this account's that a killed function left behind is refunded before the balance is read.
      // Threshold 350 s: longer than Deepen's maxDuration (300 s) so an in-flight Deepen spend is never refunded here.
      await reconcileUnfulfilledSpends(db, { userId: user.id, olderThanSeconds: 350 });
      await ensureFreeCredit(db, user.id, CREDITS.freeCredits);
      return spendCredit(db, user.id, c);
    });
    if (out.duplicate) {
      if (out.duplicateStatus === "fulfilled") {
        if (out.responseMeta && typeof out.responseMeta.audioUrl === "string") {
          // Stored audio pointer available (Deepen large-audio path). Verify the blob tombstone
          // still marks the key as a pending upload — the pointer is stale after the client
          // adopts the recording (clearTombstones) or the 10-minute sweep expires it.
          const audioKey = typeof out.responseMeta.audioKey === "string" ? out.responseMeta.audioKey : null;
          const available = audioKey ? await isPendingUpload(getPool() as unknown as Db, audioKey) : false;
          if (!available) {
            return {
              response: NextResponse.json(
                { code: "attempt_fulfilled_no_replay", error: "The recording was already delivered but is no longer available for replay.", balance: out.balance },
                { status: 409 },
              ),
            };
          }
          return {
            response: NextResponse.json(
              { ...out.responseMeta, balance: out.balance },
              { status: 200 },
            ),
          };
        }
        // No stored pointer (manifest / rerecord / small-audio deepen): cannot replay the result.
        return {
          response: NextResponse.json(
            { code: "attempt_fulfilled_no_replay", error: "This recording was already delivered. Start a new recording to try again.", balance: out.balance },
            { status: 409 },
          ),
        };
      }
      if (out.duplicateStatus === "refunded") {
        return {
          response: NextResponse.json(
            { code: "attempt_refunded", error: "The previous recording for this request failed. Start a new recording to try again.", balance: out.balance },
            { status: 409 },
          ),
        };
      }
      // inflight or unknown status: original request is still in progress
      return {
        response: NextResponse.json(
          { code: "attempt_already_used", error: "This recording request was already received. Start a new recording to try again.", balance: out.balance },
          { status: 409 },
        ),
      };
    }
    if (!out.ok) {
      return {
        response: NextResponse.json(
          { code: "no_credits", error: "You have no recordings left. Get more to keep going.", balance: out.balance },
          { status: 402 },
        ),
      };
    }
    let refunded = false;
    const spendId = out.spendId!;
    return {
      left: String(out.balance),
      fulfil: async (responseMeta?: Record<string, unknown>) => {
        if (refunded) return; // already given back: this recording was not delivered
        try {
          await markFulfilled(getPool() as unknown as Db, spendId, responseMeta);
        } catch (e) {
          // The recording is delivered either way; an unmarked spend could at worst be refunded by reconciliation.
          console.error("[credits] could not mark spend fulfilled", JSON.stringify({ spendId }), e instanceof Error ? e.message : e);
        }
      },
      // Done only when the insert succeeded. A database error is retried a few times (the insert is keyed to this
      // spend, so a retry can never refund twice); if every try fails the spend id is logged so it can be fixed by hand.
      refund: async () => {
        if (refunded) return true;
        for (const wait of [0, 100, 400]) {
          if (wait) await new Promise((r) => setTimeout(r, wait));
          try {
            await refundCredit(getPool() as unknown as Db, user.id, c, spendId);
            refunded = true;
            return true;
          } catch (e) {
            if (wait === 400) console.error("[credits] refund failed", JSON.stringify({ spendId, userId: user.id, action }), e instanceof Error ? e.message : e);
          }
        }
        return false;
      },
    };
  } catch (e) {
    console.error("[credits] spend failed", e instanceof Error ? e.message : e);
    return { response: NextResponse.json({ code: "credits_unavailable", error: "Recording is paused for a moment." }, { status: 503 }) };
  }
}

/** What a paid route holds while it runs, so a deadline or an error can give the credit back. */
export type PaidState = { charged?: Charged; charging?: boolean; timedOut?: boolean; deadlineAt?: number };

/**
 * The answer when the work did not finish before the deadline. `creditReturned` is true only once the refund was written,
 * false when nothing was charged or the refund failed, and left out while it is not yet known (the credit is still being taken).
 */
export function timeoutResponse(creditReturned?: boolean): Response {
  const error =
    creditReturned === true ? "The recording took too long. Your recording balance was restored." : "The recording took too long. Try again.";
  return NextResponse.json({ code: "timeout", error, ...(creditReturned === undefined ? {} : { creditReturned }) }, { status: 504 });
}

/** Time kept between the end of the voice call and the deadline, for the ledger writes and the refund. */
const VOICE_MARGIN_MS = 2_000;
/** A voice call given less than this is not started: it could not finish a recording. */
const VOICE_MIN_MS = 3_000;

/**
 * The budget for the voice call. With the paywall off it is `base`, as it always was. With it on, it is also capped at the
 * time left before the deadline minus a 2 s margin, so a recording that is billed is never thrown away by the deadline.
 * Null when less than 3 s would be left: do not start the voice call, call timeoutAnswer() instead.
 */
export function voiceBudget(state: PaidState, base: number): number | null {
  if (state.deadlineAt === undefined) return base;
  const left = state.deadlineAt - Date.now() - VOICE_MARGIN_MS;
  return left < VOICE_MIN_MS ? null : Math.min(base, left);
}

/** Gives the credit back and answers with the timeout, for a deadline that passed or a voice call that could not be started. */
export async function timeoutAnswer(state: PaidState): Promise<Response> {
  state.timedOut = true;
  // The credit is still being taken: nothing is known yet. handle() refunds it as soon as it lands.
  if (!state.charged && state.charging) return timeoutResponse(undefined);
  const returned = state.charged ? await state.charged.refund() : false;
  const refundable = Boolean(state.charged && state.charged.left !== null && state.charged.left !== "unlimited");
  return timeoutResponse(refundable ? returned : false);
}

/**
 * Runs a paid route's work with a deadline just under the platform's maxDuration (config deadlineMs, 50 s of 60). If the
 * deadline passes, the credit is refunded (keyed, so a late finish cannot refund twice) and a clear 504 is returned; an
 * error refunds too. Only with the paywall on: otherwise the route is exactly as it was. A function killed outright
 * (past maxDuration, or the host dies) is caught later by reconcileUnfulfilledSpends().
 */
export async function runPaid(work: (state: PaidState) => Promise<Response>, opts?: { deadlineMs?: number }): Promise<Response> {
  const state: PaidState = {};
  if (!paywallEnabled()) return work(state);
  const dl = opts?.deadlineMs ?? CREDITS.deadlineMs;
  state.deadlineAt = Date.now() + dl;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), dl);
  });
  try {
    const out = await Promise.race([work(state), deadline]);
    if (out === "timeout") return await timeoutAnswer(state);
    return out;
  } catch (e) {
    await state.charged?.refund();
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
