import { createHash } from "node:crypto";
import { isFixedRecordingVoice } from "@/lib/adult/voiceContract";
import { NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { apiKey } from "@/lib/server/openrouter";
import { LIMITS, generationEnabled, takeSlot, underCeiling } from "@/lib/server/limits";
import { synthesize } from "@/lib/server/tts";
import { audioSeconds } from "@/lib/ledger";
import { estimateSpeech, record } from "@/lib/server/ledger";
import { voiceFailure } from "@/lib/server/voiceFailure";
import { type RerecordInput, acceptsRecordingLink, findMinorAgeLine, minorAgeResponse, parseRerecord } from "@/lib/rerecord";
import { sameLines } from "@/lib/library/model";
import { ALL_VOICES, DEFAULT_VOICE_ID, resolveVoice } from "@/lib/voices";
import { TIMEOUT_MSG, parseTimeoutBody, type PaidState, charge, priorAttempt, runPaid, timeoutAnswer, voiceBudget, whoIsAsking } from "@/lib/server/paywall";
import { MAX_AUDIO_BYTES, pauseFor, resolvePace, resolveTone, speedFor, styleInstruction, tonePause } from "@/lib/delivery";
import { resolveCadence, resolveSpeed } from "@/lib/voice/options";
import { costOf, isUnlimited, paywallEnabled } from "@/lib/credits";
import { MAX_STORED_AUDIO_BYTES, currentUser, reserveRerecordKey, storeAudio, sweepStaleAudio } from "@/lib/server/accounts";
import { getPool } from "@/lib/server/db";
import { type Db, isPendingUpload } from "@/lib/server/libraryDb";
import { isAdultTierUser } from "@/lib/adult/tier";
import { alertFailure } from "@/lib/server/alertFailure";
import { captureEvent } from "@/lib/server/telemetry";
import { forAttempt } from "@/lib/server/logger";
import { explicitVoiceRoute } from "@/lib/adult/explicitVoice";
import { BUILD, attemptReply, reply } from "@/lib/server/attemptHeaders";
import { keepCopy, replayCopy, replayHeaders } from "@/lib/server/replayCopy";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Same style line /api/manifest sends Gemini voices today.
const STYLE = "Speak slowly, calmly and warmly, like a meditation guide. Leave a short pause after each sentence.";
const TAKES_STYLE = /^google\/gemini/;

// Atomic voices re-record at the default pace and tone (Slow, Calm), with the
// same speed, style instruction and pause /api/manifest sends for them.
const DEFAULT_PACE = resolvePace(undefined);
const DEFAULT_TONE = resolveTone(undefined);
const DEFAULT_DELIVERY = {
  pauseMs: pauseFor(DEFAULT_PACE, DEFAULT_TONE),
  speed: speedFor(DEFAULT_PACE, DEFAULT_TONE),
  instructions: styleInstruction(DEFAULT_PACE, DEFAULT_TONE),
};

function visitor(req: Request): string {
  return (
    req.headers.get("x-real-ip")?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

/** A short fingerprint of what the recording is made from, so a kept one is only sent again for the same request. */
function inputDigest({ lines, voiceId, originalVoiceId, speedStep, cadenceStep, tone }: RerecordInput): string {
  return createHash("sha256").update(JSON.stringify({ lines, voiceId, originalVoiceId, speedStep, cadenceStep, tone })).digest("hex").slice(0, 16);
}

/** The answer for a recording too long for one response: where to fetch it, under the recording's own headers. */
function linkAnswer(key: string, headers: Record<string, string>): Response {
  return NextResponse.json(
    { audioUrl: `/api/rerecord/audio?key=${encodeURIComponent(key)}`, mime: headers["Content-Type"] },
    { headers: { ...headers, "Content-Type": "application/json" } },
  );
}

// Records a script the person edited. Same guards as /api/manifest: the kill
// switch, the daily slots, and the spend ceiling. The deterministic minor-age
// pre-check is the only local content gate; the voice platform handles refusals.
// With PAYWALL_ENABLED=true it also needs sign-in and spends credits (config/credits.json, costs.rerecord);
// the credits are given back if no recording is made (#168).
export async function POST(req: Request) {
  return attemptReply(req, (attemptId) => runPaid((state) => handle(req, state, attemptId)));
}

async function handle(req: Request, state: PaidState, attemptId: string): Promise<Response> {
  const started = Date.now();
  const build = BUILD;
  const log = forAttempt(attemptId, build);
  if (!generationEnabled()) {
    return reply(attemptId, 503, { code: "off", error: "Recording is switched off." });
  }
  const key = apiKey();
  if (!key) return reply(attemptId, 503, { code: "off", error: "Recording is not set up here." });

  // With the paywall off, runPaid does not set deadlineAt. Set one now so
  // voiceBudget caps both voice attempts to remaining time, keeping the total
  // under maxDuration even when the first attempt runs close to its budget.
  if (state.deadlineAt === undefined) {
    state.deadlineAt = Date.now() + (maxDuration * 1_000 - 5_000);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return reply(attemptId, 400, { code: "bad_request", error: "Send JSON." });
  }
  const parsed = parseRerecord(body, LIMITS.maxScriptChars);
  if (!parsed.ok) return reply(attemptId, 400, { code: "bad_request", error: parsed.error });
  const { lines, listenerName, originalLines, hadRecording, voiceId } = parsed.value;
  // Normalise plural forms ("16-year-olds", "sixteen years old") that findMinorAgeLine
  // does not match directly (scriptStatesMinorAge handles these in generated scripts).
  const normalizeAge = (l: string) =>
    l.replace(/\byears(?=\s*[-–]?\s*old)/gi, "year").replace(/\bolds\b/gi, "old");
  const minorAgeLine = findMinorAgeLine(lines.map(normalizeAge));
  if (minorAgeLine !== null) return reply(attemptId, 422, minorAgeResponse(minorAgeLine));
  if (listenerName && findMinorAgeLine([normalizeAge(listenerName)]) !== null) {
    return reply(attemptId, 422, {
      code: "not_recordable",
      error: "This script mentions someone under 18.",
      hint: "The listener name has a stated age under 18. Remove it and try again.",
    });
  }

  let voice = resolveVoice(parsed.value.voiceId);
  const speedOpt = parsed.value.speedStep !== null ? resolveSpeed(parsed.value.speedStep) : null;
  const cadenceOpt = parsed.value.cadenceStep !== null ? resolveCadence(parsed.value.cadenceStep) : null;
  const toneOpt = resolveTone(parsed.value.tone ?? undefined);

  // A configured tester must be signed in before their network slot is skipped.
  // This lookup happens even while the paywall is off, so tester access stays useful during testing.
  let session: Awaited<ReturnType<typeof currentUser>> | undefined;
  try {
    session = await currentUser(req);
  } catch (e) {
    // With the paywall on, an auth/DB outage is fail-closed: re-throw so the route
    // returns a 500 rather than silently treating the caller as a non-tester.
    // With the paywall off, the route is public; treat the caller as signed-out so
    // normal slot limits still apply and the outage does not cause a 500.
    if (paywallEnabled()) throw e;
    session = null;
  }
  const tester = isUnlimited(session);
  if (tester && session) console.info("[tester]", session.id);
  const isAdult = isAdultTierUser(session?.email ?? null);
  // Older Library clients omit the saved voice as well as the original script.
  // On an eligible account that could be either a standard or a fixed recording;
  // require provenance instead of changing a possibly fixed voice for a credit.
  if (isAdult && !parsed.value.originalVoiceId &&
      !isFixedRecordingVoice(parsed.value.voiceId) &&
      req.headers.get("X-Neville-Voice-Contract") !== "fixed-v1") {
    return reply(attemptId, 426, { code: "client_update_required", error: "Update the app to identify this recording before re-recording. No credit was used." });
  }
  const markedVoiceId = isFixedRecordingVoice(parsed.value.originalVoiceId)
    ? parsed.value.originalVoiceId : isFixedRecordingVoice(parsed.value.voiceId) ? parsed.value.voiceId : null;
  if (markedVoiceId && !isAdult) {
    return reply(attemptId, 403, { code: "voice_fixed_unavailable", error: "This recording must keep its fixed voice, which is unavailable for this account. No credit was used." });
  }
  // Eligibility permits dedicated routing; only the recording marker requires it.
  // An eligible account may also own ordinary recordings with a paid voice picker.
  const explicitRoute = explicitVoiceRoute({
    allowlistedAdult: isAdult && !!markedVoiceId,
    providerId: markedVoiceId,
    candidates: LIMITS.adultTtsCandidates,
  });
  // An installed client without comparison metadata cannot distinguish a real
  // edit from an unsupported picker-only retry. Decline before any debit.
  if (explicitRoute.voice && !parsed.value.originalLines &&
      req.headers.get("X-Neville-Voice-Contract") !== "fixed-v1") {
    return reply(attemptId, 426, { code: "client_update_required", error: "Update the app to edit this fixed-voice recording. No credit was used." });
  }
  // A fixed voice cannot fulfil a voice-only edit.
  const unchangedScript = originalLines !== null && sameLines(originalLines, lines);
  if (explicitRoute.voice && hadRecording && unchangedScript && voiceId !== explicitRoute.voice.id) {
    return reply(attemptId, 422, { code: "voice_fixed", error: "This recording has a fixed voice. Edit the script to re-record it." });
  }
  // Legacy Library sent edited lines as both scripts. Fail closed when edit metadata is ambiguous.
  const requireSelectedVoice = !markedVoiceId && hadRecording && voiceId !== null &&
    parsed.value.hasUnrecordedEdit !== true && (originalLines === null || unchangedScript);
  if (requireSelectedVoice && voice.id !== voiceId) {
    return reply(attemptId, 422, {
      code: "voice_failed",
      error: "This voice is unavailable. Choose an available voice and try again. No credit was used.",
    });
  }
  // Only a client that says it can read a link gets one, and only for an account, which /api/rerecord/audio checks.
  const linkOwner = acceptsRecordingLink(req.headers) ? session?.id : undefined;
  // A retry of an attempt this account already paid for is answered from the ledger before any guard counts it (NEV-101).
  const digest = inputDigest(parsed.value);
  let prior: Response | null;
  try {
    prior = await priorAttempt(session, attemptId, async (stored) => {
      const copy = stored.body.copyKey;
      if (stored.body.inputHash !== digest || typeof copy !== "string") return null;
      if (!linkOwner || !copy.startsWith("rerecord/")) return replayCopy("rerecord", attemptId, stored, copy);
      return (await isPendingUpload(getPool() as unknown as Db, copy)) ? linkAnswer(copy, stored.headers) : null;
    }, "rerecord");
  } catch (e) {
    // Unknown is not "new": going on could record a paid attempt twice.
    console.error("[credits] prior attempt lookup failed", e instanceof Error ? e.message : e);
    return reply(attemptId, 503, { code: "credits_unavailable", error: "Neville could not check your recording balance just now. Try again in a minute." });
  }
  if (prior) return prior;

  const slot = tester ? null : await takeSlot(visitor(req));
  if (slot?.refusal) {
    const { status, ...body } = slot.refusal;
    return reply(attemptId, status, body);
  }

  const budget = await underCeiling(key);
  if (!budget.ok) {
    await slot?.release();
    const { status, ...body } = budget.refusal;
    return reply(attemptId, status, body);
  }

  // Sign-in comes after the IP, daily and spend-ceiling guards, which stay the backstop for every request. A
  // signed-out request keeps its slot, so it counts against the limits; a misconfiguration costs nobody one.
  let who: Awaited<ReturnType<typeof whoIsAsking>>;
  try {
    who = await whoIsAsking(req, session);
  } catch (e) {
    // The sign-in lookup failed (an auth or database error): give the slot back, so an outage does not use up the daily limits.
    await slot?.release();
    throw e;
  }
  if ("response" in who) {
    if (who.response.status !== 401) await slot?.release();
    return who.response;
  }

  // Taken before the first paid call; given back below unless a recording is made.
  state.charging = true;
  const charged = await charge(who, "rerecord", { attemptId }).finally(() => {
    state.charging = false;
  });
  if ("response" in charged) {
    await slot?.release();
    return charged.response;
  }
  state.charged = charged;
  if (state.timedOut) {
    await charged.refund();
    await slot?.release();
    return reply(attemptId, 504, { code: "timeout", error: TIMEOUT_MSG, creditReturned: true });
  }

  captureEvent("attempt_started", { route: "rerecord", attempt_id: attemptId, build });

  // Adult recordings always use the dedicated provider, including installed clients.
  // Their submitted picker voice is ignored for genuine script edits.
  if (markedVoiceId && !explicitRoute.voice) {
    log.info("[voice_route]", { attempt_id: attemptId, route: "blocked_no_provider" });
    await charged.refund();
    await slot?.release();
    return reply(attemptId, 422, {
      code: "adult_voice_provider_unavailable",
      error: "The adult voice provider is not set up yet.",
    });
  }
  const requestedVoice = voice;
  if (explicitRoute.voice) {
    voice = { ...voice, ...explicitRoute.voice };
  }
  // Look up the synthesis format from ALL_VOICES so PCM metadata is available even when
  // a voice is picker-hidden (enabled: false). Guard removed: all voice routes need this.
  const synthFormat = ALL_VOICES.find((v) => v.id === voice.id)?.format;
  // Checked again so the switch also stops a request already under way.
  if (!generationEnabled()) {
    await slot?.release();
    await charged.refund();
    return reply(attemptId, 503, { code: "off", error: "Recording is switched off." });
  }

  // A blank line between lines is the pause we can ask of non-PCM voices (e.g. HeyGen);
  // PCM voices that stitch ignore `text` and use `lines` + `pauseMs` directly.
  const text = lines.join("\n\n");
  // The deadline passed during the check: do not start the voice, the credit is already refunded.
  if (state.timedOut) {
    await slot?.release();
    return reply(attemptId, 504, { code: "timeout", error: TIMEOUT_MSG, creditReturned: true });
  }
  // With the paywall on, the voice call also ends before the paywall's deadline (50 s); with it off the budget is the same 42 s as before.
  const voiceMs = voiceBudget(state, 42_000);
  if (voiceMs === null) {
    await slot?.release();
    const timeoutRes = await timeoutAnswer(state);
    const timeoutBody = await parseTimeoutBody(timeoutRes);
    return reply(attemptId, 504, timeoutBody);
  }

  const tryVoice = (v: typeof voice, ms: number, format?: "pcm" | "mp3") =>
    synthesize({
      key,
      model: v.model,
      voice: v.voice,
      text,
      compact: true,
      timeoutMs: ms,
      format,
      // Past the response cap the recording is stored (below), so its pauses are not shortened to fit.
      ...(linkOwner ? { maxBytes: MAX_STORED_AUDIO_BYTES } : {}),
      ...(v.atomic === true
        ? {
            lines,
            speed: speedOpt ? speedOpt.speed : speedFor(DEFAULT_PACE, toneOpt),
            pauseMs: cadenceOpt ? cadenceOpt.pauseMs : pauseFor(DEFAULT_PACE, toneOpt),
            instructions: styleInstruction(DEFAULT_PACE, toneOpt),
            atomic: true,
          }
        : {
            lines,
            instructions: TAKES_STYLE.test(v.model) ? styleInstruction(DEFAULT_PACE, toneOpt) : undefined,
            speed: speedOpt ? speedOpt.speed : speedFor(DEFAULT_PACE, toneOpt),
            // A voice with no style instruction carries the tone in its pauses, chosen ones included (#928).
            pauseMs: !cadenceOpt ? pauseFor(DEFAULT_PACE, toneOpt)
              : TAKES_STYLE.test(v.model) ? cadenceOpt.pauseMs : tonePause(cadenceOpt.pauseMs, toneOpt),
          }),
    });

  let tries = 1;
  let speech = await tryVoice(voice, voiceMs, synthFormat);

  // A different voice cannot fulfil a voice-only change or a fixed voice.
  // A platform refusal is final regardless of the voice.
  if (!speech.ok && !speech.refused && !requireSelectedVoice && explicitRoute.voiceRoute !== "adult" && voice.id !== DEFAULT_VOICE_ID && !state.timedOut) {
    await record({ route: "rerecord", kind: "speech", model: voice.model, voiceId: voice.id, requested_voice_id: requestedVoice.id, chars: speech.sentChars ?? text.length, estUsd: null, ok: false, attempt_id: attemptId, try: 1 });
    console.warn("[voice_failed_retry_fallback]", JSON.stringify({ route: "rerecord", model: voice.model, voiceId: voice.id, status: speech.status }));
    const fallback = resolveVoice(DEFAULT_VOICE_ID);
    const leftMs = voiceBudget(state, 20_000);
    if (leftMs !== null) {
      voice = fallback;
      tries = 2;
      speech = await tryVoice(fallback, leftMs, ALL_VOICES.find((v) => v.id === fallback.id)?.format);
    }
  }

  const giveBack = async () => {
    const refunded = await charged.refund();
    const creditReturned = refunded && charged.left !== null && charged.left !== "unlimited";
    const balanceAfterRefund = refunded && charged.left !== null
      ? charged.left === "unlimited" ? "unlimited" : String(Number(charged.left) + costOf("rerecord"))
      : undefined;
    return {
      ...(creditReturned ? { creditReturned: true } : {}),
      ...(balanceAfterRefund !== undefined ? { creditsBalance: balanceAfterRefund } : {}),
    };
  };

  if (!speech.ok) {
    // A failed recording may still have been billed in part (several requests
    // for a long script), so it is recorded, unpriced.
    await record({ route: "rerecord", kind: "speech", model: voice.model, voiceId: voice.id, requested_voice_id: requestedVoice.id, chars: speech.sentChars ?? text.length, estUsd: null, ok: false, attempt_id: attemptId, try: tries });
    const refused = speech.refused === true;
    if (refused) {
      log.event("attempt_failed", { route: "rerecord", step: "voice", reason: "voice_refused" });
    } else {
      console.warn("[voice_failed]", JSON.stringify({ route: "rerecord", model: voice.model, voiceId: voice.id, status: speech.status, message: speech.message }));
      alertFailure("voice_failed", { route: "rerecord", model: voice.model, voice: voice.id, status: speech.status, attempt_id: attemptId });
    }
    const balance = await giveBack();
    const vf = voiceFailure(refused, speech.status);
    if (vf.code === "budget_spent") return reply(attemptId, vf.status, { code: vf.code, error: vf.error, ...balance });
    return reply(attemptId, refused ? 422 : 502, {
      code: refused ? "not_recordable" : "voice_failed",
      error: refused
        ? "The voice platform cannot record this script."
        : requireSelectedVoice
          ? "The selected voice could not record this script. Try again."
          : "The voice had a problem recording.",
      hint: refused
        ? "Edit the script and try again, or hear it in your device's own voice."
        : "Provider issues usually clear quickly — tap Try again. If it keeps failing, hear the script now in your device's own voice.",
      ...balance,
    });
  }
  const voiceDoneAt = Date.now();
  await record({
    route: "rerecord",
    kind: "speech",
    model: voice.model,
    voiceId: voice.id,
    requested_voice_id: requestedVoice.id,
    // What was sent, as billed: pause tags and any discarded first take included.
    chars: speech.sentChars,
    estUsd: await estimateSpeech(voice.model, speech.sentChars),
    attempt_id: attemptId,
    try: tries,
    audioSec: audioSeconds(speech.audio, speech.mime),
  });
  if (voice.id !== requestedVoice.id) {
    log.info("[voice_mismatch]", { route: "rerecord", requested: requestedVoice.id, used: voice.id });
  }
  // Derive route attribution from the voice that actually produced the audio.
  // If the configured adult voice failed and the default fallback succeeded,
  // report "standard" so telemetry and the client agree with the actual provider.
  const effectiveVoiceRoute: "standard" | "adult" =
    explicitRoute.voiceRoute === "adult" && voice.id === explicitRoute.voice.id ? "adult" : "standard";
  const effectiveProvider = effectiveVoiceRoute === "adult" ? explicitRoute.provider : null;
  log.info("[voice_route]", { route: "rerecord", attempt_id: attemptId, voice_route: effectiveVoiceRoute, provider: effectiveProvider });
  const headers: Record<string, string> = {
    "Content-Type": speech.mime,
    "Cache-Control": "no-store",
    "X-Attempt-Id": attemptId,
    "X-Support-Code": attemptId.replace(/-/g, "").slice(0, 8),
    ...(build ? { "X-Build": build } : {}),
    ...(charged.left !== null ? { "X-Credits-Left": charged.left, "X-Credits-Balance": charged.left } : {}),
    "X-Voice-Id": voice.id,
    "X-Requested-Voice-Id": requestedVoice.id,
    "X-Voice-Route": effectiveVoiceRoute,
    ...(effectiveProvider ? { "X-Voice-Provider": effectiveProvider } : {}),
    "X-Chars": String(text.length),
    ...(speech.starts ? { "X-Line-Starts": JSON.stringify(speech.starts) } : {}),
    ...(speech.lineEnds ? { "X-Line-Ends": JSON.stringify(speech.lineEnds) } : {}),
  };
  const mime = speech.mime === "audio/mpeg" ? "audio/mpeg" : "audio/wav";
  // One stored file is both the delivery and the copy a retry gets.
  let linkKey: string | null = null;
  if (linkOwner && speech.audio.byteLength > MAX_AUDIO_BYTES && !state.timedOut) {
    try {
      linkKey = await reserveRerecordKey(linkOwner, mime);
      await storeAudio(linkKey, new Blob([speech.audio], { type: mime }), mime);
    } catch (e) {
      console.warn("[rerecord_store_fail]", e instanceof Error ? e.message : e);
      alertFailure("voice_failed", { route: "rerecord", step: "store", reason: "storage_failed", model: voice.model, voice: voice.id, attempt_id: attemptId });
      return reply(attemptId, 502, { code: "voice_failed", error: "The recording was made but could not be stored. Try again.", ...(await giveBack()) });
    }
  }
  const answer = linkKey ? linkAnswer(linkKey, headers) : new NextResponse(speech.audio, { headers });
  // Only an attempt with a spend row can be retried, and a timed-out one was already refunded: neither is copied.
  const copyKey = linkKey ?? (charged.left !== null && !state.timedOut
    ? await keepCopy("rerecord", speech.audio, mime, state.deadlineAt)
    : null);
  if (copyKey) waitUntil(sweepStaleAudio().catch(() => 0));
  // The recording is made: mark the spend delivered so it is never refunded by reconciliation.
  // A timed-out request was already refunded or left for reconciliation.
  if (!state.timedOut) await charged.fulfil(copyKey ? { body: { copyKey, inputHash: digest }, headers: replayHeaders(headers) } : undefined);
  // handoffMs: from the voice's last byte to handing the response to the platform. Delivery to the phone is not seen here.
  const audioBytes = speech.audio.byteLength;
  const elapsedMs = Date.now() - started;
  log.info("[rerecord_done]", { audioBytes, elapsedMs, handoffMs: Date.now() - voiceDoneAt, copied: copyKey !== null, stored: linkKey !== null });
  captureEvent("attempt_done", { route: "rerecord", attempt_id: attemptId, audioBytes, elapsedMs, stored: linkKey !== null, ...(effectiveProvider ? { provider: effectiveProvider } : {}) });
  return answer;
}
