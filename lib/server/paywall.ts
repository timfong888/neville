// The paywall on /api/manifest (#168): sign-in, then one credit per recording.
// Off unless PAYWALL_ENABLED=true; then none of this runs and the route is as it was.
import "server-only";
import { NextResponse } from "next/server";
import { type Action, CREDITS, costOf, isUnlimited, paywallEnabled } from "@/lib/credits";
import { type SignedIn, accountsEnabled, currentUser } from "@/lib/server/accounts";
import { type DuplicateStatus, attemptOutcome, clearResponseMeta, ensureFreeCredit, logTesterSpend, markFulfilled, releaseAttempt, reconcileUnfulfilledSpends, refundCredit, spendCredit } from "@/lib/server/creditsDb";
import { dbConfigured, getPool, withTx } from "@/lib/server/db";
import type { Db } from "@/lib/server/libraryDb";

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

/** A success response kept with its spend, so a retry of the same attempt can be answered with it (#616, #617). */
export type StoredReply = { body: Record<string, unknown>; headers: Record<string, string> };

export type Charged = {
  /** Value for the X-Credits-Left header: a number, or "unlimited" for a tester. Null when nothing was charged. */
  left: string | null;
  /** Gives the credit back; safe to call more than once. True once the credit is back (or there was nothing to give back), false if every try failed. */
  refund: () => Promise<boolean>;
  /** Marks the recording as delivered, so reconciliation never refunds this spend. Call it just before the success response.
   * A route whose answer can be sent again (Deepen, re-record) passes it as `reply`; priorAttempt() replays it. */
  fulfil: (reply?: StoredReply) => Promise<void>;
};
const nothing: Charged = { left: null, refund: async () => true, fulfil: async () => undefined };

/** The refusal for an attempt id this account already used, by how the first try ended. Nothing is charged for a retry. */
const DUPLICATE: Record<DuplicateStatus, { code: string; error: string }> = {
  fulfilled: { code: "attempt_fulfilled_no_replay", error: "This recording was already delivered. Start a new recording to try again." },
  refunded: { code: "attempt_refunded", error: "The previous recording for this request failed. Start a new recording to try again." },
  inflight: { code: "attempt_already_used", error: "This recording is already being made, so it was not started twice. Wait a minute. If it does not arrive, start a new recording." },
};
/** A Deepen may run for almost 5 minutes, and only "Try again" (same attempt id) gets its recording without a second charge. */
const DEEPEN_INFLIGHT = { ...DUPLICATE.inflight, error: "This recording is already being made, so it was not started twice. It can take up to 5 minutes. Wait 5 minutes, then tap Try again. Do not start a new one: that can use another recording." };
/** A finished re-record is kept for its attempt id, so "Try again" gets it without a second charge (NEV-101). */
const RERECORD_INFLIGHT = { ...DUPLICATE.inflight, error: "This recording is already being made, so it was not started twice. Wait a minute, then tap Try again. That will not use another recording." };
const INFLIGHT: Partial<Record<Action, typeof DUPLICATE.inflight>> = { deepen: DEEPEN_INFLIGHT, rerecord: RERECORD_INFLIGHT };
function duplicateAnswer(status: DuplicateStatus = "inflight", balance: number, action: Action): Response {
  const body = (status === "inflight" && INFLIGHT[action]) || DUPLICATE[status];
  return NextResponse.json({ ...body, balance }, { status: 409 });
}

/**
 * Step 1b, before any guard counts the request: a retry of an attempt id this account already used is answered from the
 * ledger, since nothing is generated. A finished recording whose reply was stored is sent again through `replay` (it
 * returns null once the file is gone); every other prior try gets the 409 charge() would give. Null when the id is new.
 */
export async function priorAttempt(
  session: SignedIn | null | undefined,
  attemptId: string,
  replay: (reply: StoredReply) => Promise<Response | null>,
  action: Action,
): Promise<Response | null> {
  if (!paywallEnabled() || !session || !dbConfigured()) return null;
  const prior = await attemptOutcome(getPool() as unknown as Db, session.id, attemptId);
  if (!prior) return null;
  if (prior.status === "fulfilled" && prior.responseMeta) {
    const sent = await replay(prior.responseMeta as StoredReply);
    if (sent) return sent;
    // File is gone: null the metadata so personal data doesn't remain on the ledger indefinitely.
    await clearResponseMeta(getPool() as unknown as Db, prior.spendId).catch(() => undefined);
  }
  return duplicateAnswer(prior.status, prior.balance, action);
}

/** Step 2, after the guards let the request through and before any paid call: spend one credit or refuse with 402. */
export async function charge(who: Who, action: Action, opts?: { attemptId?: string }): Promise<Charged | { response: Response }> {
  if (!who.enabled || !who.user) return nothing; // paywall off, or signed out where sign-in is not required
  const user = who.user;
  const c = { cost: costOf(action), route: `/api/${action}`, action, attemptId: opts?.attemptId };
  if (c.cost <= 0) return nothing; // a free action
  try {
    if (isUnlimited(user)) {
      const testerRowId = await logTesterSpend(getPool() as unknown as Db, user.id, c);
      return {
        left: "unlimited",
        refund: async () => {
          // Nothing to give back, but the try is over: free its id, or a retry would be told it is still running.
          if (testerRowId) await releaseAttempt(getPool() as unknown as Db, testerRowId).catch((e) => console.error("[credits] could not release tester attempt", JSON.stringify({ testerRowId }), e instanceof Error ? e.message : e));
          return true;
        },
        fulfil: async (reply?: StoredReply) => {
          if (!testerRowId) return;
          try {
            await markFulfilled(getPool() as unknown as Db, testerRowId, reply);
          } catch (e) {
            console.error("[credits] could not mark tester spend fulfilled", JSON.stringify({ testerRowId }), e instanceof Error ? e.message : e);
          }
        },
      };
    }
    const out = await withTx(async (db) => {
      // Heal first: a spend of this account's that a killed function left behind is refunded before the balance is read.
      // Threshold 350 s: longer than Deepen's maxDuration (300 s) so an in-flight Deepen spend is never refunded here.
      await reconcileUnfulfilledSpends(db, { userId: user.id, olderThanSeconds: 350 });
      await ensureFreeCredit(db, user.id, CREDITS.freeCredits);
      return spendCredit(db, user.id, c);
    });
    if (out.duplicate) return { response: duplicateAnswer(out.duplicateStatus, out.balance, action) };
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
      fulfil: async (reply?: StoredReply) => {
        if (refunded) return; // already given back: this recording was not delivered
        try {
          await markFulfilled(getPool() as unknown as Db, spendId, reply);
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
    return { response: NextResponse.json({ code: "credits_unavailable", error: "Neville could not check your recording balance just now. Try again in a minute." }, { status: 503 }) };
  }
}

/** What a paid route holds while it runs, so a deadline or an error can give the credit back. */
export type PaidState = { charged?: Charged; charging?: boolean; timedOut?: boolean; deadlineAt?: number; scriptLines?: string[] };

/**
 * The answer when the work did not finish before the deadline. `creditReturned` is true only once the refund was written,
 * false when nothing was charged or the refund failed, and left out while it is not yet known (the credit is still being taken).
 */
export const TIMEOUT_MSG = "The recording took too long. Your recording balance was restored.";

export function timeoutResponse(creditReturned?: boolean, lines?: string[]): Response {
  const error =
    creditReturned === true ? TIMEOUT_MSG : "The recording took too long. Try again.";
  return NextResponse.json(
    { code: "timeout", error, ...(creditReturned === undefined ? {} : { creditReturned }), ...(lines ? { lines } : {}) },
    { status: 504 },
  );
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
export function parseTimeoutBody(timeoutRes: Response): Promise<Record<string, unknown>> {
  return timeoutRes.json() as Promise<Record<string, unknown>>;
}

export async function timeoutAnswer(state: PaidState): Promise<Response> {
  state.timedOut = true;
  // The credit is still being taken: nothing is known yet. handle() refunds it as soon as it lands.
  if (!state.charged && state.charging) return timeoutResponse(undefined, state.scriptLines);
  const returned = state.charged ? await state.charged.refund() : false;
  const refundable = Boolean(state.charged && state.charged.left !== null && state.charged.left !== "unlimited");
  return timeoutResponse(refundable ? returned : false, state.scriptLines);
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
