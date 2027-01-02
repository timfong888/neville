// The private copy of a recording that was sent inline, so a retry of the same paid attempt gets it
// again without a second charge (NEV-99 Deepen, NEV-101 re-record). The key lives on the spend row.
import "server-only";
import { NextResponse } from "next/server";
import { type Db, isPendingUpload } from "@/lib/server/libraryDb";
import { getPool } from "@/lib/server/db";
import { MAX_AUDIO_BYTES } from "@/lib/delivery";
import { readAudio, reserveGuestAudioKey, storeAudio } from "@/lib/server/accounts";
import { BUILD, reply } from "@/lib/server/attemptHeaders";
import { forAttempt } from "@/lib/server/logger";
import type { StoredReply } from "@/lib/server/paywall";

/** Response headers that describe the moment of generation and must not be replayed from a stored answer. */
const STALE_ON_REPLAY = new Set(["X-Attempt-Id", "X-Support-Code", "X-Build", "X-Credits-Left", "X-Credits-Balance"]);

/** The headers of an answer that are still true when it is sent again. */
export const replayHeaders = (headers: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(headers).filter(([k]) => !STALE_ON_REPLAY.has(k)));

/** The most time a delivered recording may wait for its replay copy, and what is left for the ledger before the deadline. */
const COPY_MAX_MS = 10_000;
const COPY_MARGIN_MS = 2_000;

/**
 * Keeps a copy of a recording that is sent inline, so a retry of the attempt can send it again (NEV-99). Null when it
 * could not be kept in time: the caller still has the recording, so this never fails or refunds the attempt.
 * The key is outside the account's own prefix, so the copy does not count as one of its pending uploads and block the
 * save of this same recording. Nothing would then check who fetches it, so the key must never be sent to a client.
 */
export async function keepCopy(route: "deepen" | "rerecord", audio: ArrayBuffer, mime: "audio/mpeg" | "audio/wav", deadlineAt: number | undefined): Promise<string | null> {
  const budget = Math.min(COPY_MAX_MS, (deadlineAt ?? Infinity) - Date.now() - COPY_MARGIN_MS);
  if (budget <= 0) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), budget); });
  const store = async () => {
    const key = await reserveGuestAudioKey(mime);
    await storeAudio(key, new Blob([audio], { type: mime }), mime);
    return key;
  };
  try {
    return await Promise.race([store(), late]);
  } catch (e) {
    console.warn(`[${route}_copy_fail]`, e instanceof Error ? e.message : e);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The recording itself again, from its copy. A storage error is not "gone": it must not end in a second charge. */
export async function replayCopy(route: "deepen" | "rerecord", attemptId: string, stored: StoredReply, key: string): Promise<Response | null> {
  const started = Date.now();
  try {
    if (!(await isPendingUpload(getPool() as unknown as Db, key))) return null;
    const stream = await readAudio(key);
    // Still on record, so "not found" is not final either: only the sweep, which removes the record, ends the replay.
    if (!stream) throw new Error("copy not found");
    // Read whole before answering, so a failure part-way is this 503 and not a cut-off recording.
    const audio = await new Response(stream).arrayBuffer();
    forAttempt(attemptId, BUILD).info("[replay_sent]", { route, audioBytes: audio.byteLength, elapsedMs: Date.now() - started });
    // The platform caps a buffered answer but not a streamed one.
    return new NextResponse(audio.byteLength > MAX_AUDIO_BYTES ? new Blob([audio]).stream() : audio, { headers: stored.headers });
  } catch (e) {
    console.warn(`[${route}_replay_fail]`, e instanceof Error ? e.message : e);
    return reply(attemptId, 503, { code: "replay_unavailable", error: "Your recording is made and paid for, but it could not be fetched just now. Tap Try again in a minute. It will not use another recording." });
  }
}
