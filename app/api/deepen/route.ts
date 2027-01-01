// TEMPORARY: Phase 1 stand-in for the deepen endpoint.
// Replace with the issue #300 single create pipeline in Phase 2.
// This route reuses the same helpers as app/api/manifest/route.ts
// and calls createVariationRequest from lib/server/variation.ts.
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { type Db, isPendingUpload, uploadRefusal } from "@/lib/server/libraryDb";
import { getPool } from "@/lib/server/db";
import { apiKey } from "@/lib/server/openrouter";
import { LIMITS, generationEnabled, takeSlot, underCeiling } from "@/lib/server/limits";
import { synthesize } from "@/lib/server/tts";
import { writeVisualizationScript } from "@/lib/server/writer";
import { writerFailure } from "@/lib/server/writerFailure";
import { voiceFailure } from "@/lib/server/voiceFailure";
import { vetScript } from "@/lib/server/vet";
import { explicitVoiceRoute } from "@/lib/adult/explicitVoice";
import { isAdultTierUser } from "@/lib/adult/tier";
import { adultGate } from "@/lib/adult/gate";
import { classifyUnvettedScript, mentionsChild } from "@/lib/adult/outputGate";
import { createVariationRequest } from "@/lib/server/variation";
import { estimateSpeech, record } from "@/lib/server/ledger";
import { captureEvent } from "@/lib/server/telemetry";
import { forAttempt } from "@/lib/server/logger";
import { DEFAULT_TONE_ID, MAX_AUDIO_BYTES, pauseFor, resolvePace, resolveTone, speedFor, styleInstruction } from "@/lib/delivery";
import { DEFAULT_SPEED_STEP, DEFAULT_CADENCE_STEP, resolveSpeed, resolveCadence } from "@/lib/voice/options";
import { segmentLines, segmentsToPausedLines, phraseStartsToLineStarts, phraseEndsToLineEnds } from "@/lib/speech/pauses";
import { ALL_VOICES, resolveVoice } from "@/lib/voices";
import { TIMEOUT_MSG, parseTimeoutBody, type PaidState, type StoredReply, charge, priorAttempt, runPaid, timeoutAnswer, voiceBudget, whoIsAsking } from "@/lib/server/paywall";
import { isFilterRelaxed, isUnlimited, paywallEnabled } from "@/lib/credits";
import { MAX_STORED_AUDIO_BYTES, currentUser, readAudio, reserveAudioKey, reserveGuestAudioKey, storeAudio, sweepStaleAudio } from "@/lib/server/accounts";
import { MAX_FOCUS, MAX_LINE, MAX_LINES, VARIATION_DURATIONS, type VariationDuration, isUuid, normaliseFocus } from "@/lib/library/model";
import { scriptStatesMinorAge } from "@/lib/rerecord";
import { alertFailure } from "@/lib/server/alertFailure";
import { BUILD, attemptReply, reply } from "@/lib/server/attemptHeaders";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Response headers that describe the moment of generation and must not be replayed from a stored answer. */
const STALE_ON_REPLAY = new Set(["X-Attempt-Id", "X-Build", "X-Credits-Left"]);

/** Response headers hold bytes, not text: a curly quote or long dash makes them throw. */
const isPlainAscii = (s: string) => /^[ -~]*$/.test(s);
/** JSON with everything outside plain ASCII escaped, so it fits in a header and parses back to the same text. */
const asciiJson = (v: unknown) =>
  JSON.stringify(v).replace(/[^ -~]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** The answer for a recording too long for one response: JSON naming the stored file, under the usual headers. */
function storedAnswer(reply: StoredReply): Response {
  return new NextResponse(JSON.stringify(reply.body), { headers: reply.headers });
}

/**
 * The same answer again for a retry of a finished attempt (#616, #617), while the file can still be fetched: it is
 * served only while blob_tombstone lists it as a pending upload, so once a library row adopts it, or the sweep
 * removes it after ten minutes, there is nothing to send and the caller gets 409 attempt_fulfilled_no_replay.
 */
async function replayStored(attemptId: string, stored: StoredReply): Promise<Response | null> {
  if (typeof stored.body.copyKey === "string") return replayCopy(attemptId, stored, stored.body.copyKey);
  const key = stored.body.audioKey;
  if (typeof key !== "string" || !(await isPendingUpload(getPool() as unknown as Db, key))) return null;
  return storedAnswer(stored);
}

/** The most time a delivered recording may wait for its replay copy, and what is left for the ledger before the deadline. */
const COPY_MAX_MS = 10_000;
const COPY_MARGIN_MS = 2_000;

/**
 * Keeps a copy of a recording that is sent inline, so a retry of the attempt can send it again (NEV-99). Null when it
 * could not be kept in time: the caller still has the recording, so this never fails or refunds the Deepen.
 * The key is outside the account's own prefix, so the copy does not count as one of its pending uploads and block the
 * save of this same recording. Nothing would then check who fetches it, so the key must never be sent to a client.
 */
async function keepCopy(audio: ArrayBuffer, mime: "audio/mpeg" | "audio/wav", deadlineAt: number | undefined): Promise<string | null> {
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
    console.warn("[deepen_copy_fail]", e instanceof Error ? e.message : e);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The recording itself again, from its copy. A storage error is not "gone": it must not end in a second charge. */
async function replayCopy(attemptId: string, stored: StoredReply, key: string): Promise<Response | null> {
  try {
    if (!(await isPendingUpload(getPool() as unknown as Db, key))) return null;
    const stream = await readAudio(key);
    // Still on record, so "not found" is not final either: only the sweep, which removes the record, ends the replay.
    if (!stream) throw new Error("copy not found");
    // Read whole before answering, so a failure part-way is this 503 and not a cut-off recording.
    return new NextResponse(await new Response(stream).arrayBuffer(), { headers: stored.headers });
  } catch (e) {
    console.warn("[deepen_replay_fail]", e instanceof Error ? e.message : e);
    return reply(attemptId, 503, { code: "replay_unavailable", error: "Your recording is made and paid for, but it could not be fetched just now. Tap Try again in a minute. It will not use another recording." });
  }
}

/** A short fingerprint of every generation-affecting input, so a replay is only served when inputs match.
 * Default tone, speed, and cadence are omitted from the hash to preserve backward compatibility with pre-delivery digests. */
export function inputDigest(focus: string, durationMinutes: number, voiceId: string, want: string, parentId: string, name: string, variant: number, toneId: string, speedStep?: string, cadenceStep?: string): string {
  const extra: Record<string, string> = {};
  if (toneId !== DEFAULT_TONE_ID) extra.toneId = toneId;
  if (speedStep && speedStep !== DEFAULT_SPEED_STEP) extra.speedStep = speedStep;
  if (cadenceStep && cadenceStep !== DEFAULT_CADENCE_STEP) extra.cadenceStep = cadenceStep;
  return createHash("sha256").update(JSON.stringify({ focus, durationMinutes, voiceId, want, parentId, name, variant, ...extra })).digest("hex").slice(0, 16);
}

function visitor(req: Request): string {
  return (
    req.headers.get("x-real-ip")?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

export async function POST(req: Request) {
  return attemptReply(req, (attemptId) => runPaid((state) => handle(req, state, attemptId), { deadlineMs: 290_000 }));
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

  let body: {
    parentId?: unknown;
    want?: unknown;
    script?: unknown;
    focus?: unknown;
    name?: unknown;
    voiceId?: unknown;
    durationMinutes?: unknown;
    variant?: unknown;
    tone?: unknown;
    speedStep?: unknown;
    cadenceStep?: unknown;
  };
  try {
    body = await req.json();
    if (!body || typeof body !== "object") throw new Error("not an object");
  } catch {
    return reply(attemptId, 400, { code: "bad_request", error: "Send JSON." });
  }

  const want = typeof body.want === "string" ? body.want.replace(/\s+/g, " ").trim() : "";
  const sourceScript = typeof body.script === "string" ? body.script.replace(/\s+/g, " ").trim().slice(0, MAX_LINES * (MAX_LINE + 1)) : "";
  const name = typeof body.name === "string" ? body.name.replace(/[^\p{L}\p{M}' -]/gu, "").trim().slice(0, 40) : "";
  const rawFocus = typeof body.focus === "string" ? body.focus.trim().slice(0, MAX_FOCUS) : "";
  const focus = normaliseFocus(rawFocus);
  const rawDuration = body.durationMinutes;
  const durationMinutes: VariationDuration = VARIATION_DURATIONS.includes(rawDuration as VariationDuration)
    ? (rawDuration as VariationDuration)
    : 5;
  if (durationMinutes === 10) {
    return reply(attemptId, 422, { code: "duration_unavailable", error: "10-minute Deepens are temporarily unavailable. Please choose 3 or 5 minutes." });
  }
  const parentId = typeof body.parentId === "string" ? body.parentId : "";
  const variant = Number.isSafeInteger(body.variant) ? Math.abs(body.variant as number) % 50 : 0;

  if ((!want && !sourceScript) || want.length > LIMITS.maxWantChars) {
    return reply(attemptId, 400, { code: "bad_request", error: `Say what you want in 1 to ${LIMITS.maxWantChars} characters.` });
  }
  // adultGate is tuned for a short wish and refuses ordinary narration, so a script gets the check re-record gives it.
  if (scriptStatesMinorAge([sourceScript])) {
    return reply(attemptId, 422, { code: "not_recordable", error: "This script states an age under 18. Edit the script and try again. No credit was used." });
  }
  if (!focus) {
    return reply(attemptId, 400, { code: "bad_request", error: "A focus starting with 'I am' is required." });
  }
  if (!isUuid(parentId)) {
    return reply(attemptId, 400, { code: "bad_request", error: "parentId must be the source recording's id." });
  }

  const voice = resolveVoice(typeof body.voiceId === "string" ? body.voiceId : null);
  const pace = resolvePace(undefined);
  const tone = resolveTone(typeof body.tone === "string" ? body.tone : undefined);
  // speedStep / cadenceStep override the pace/tone computed values, matching the Create route pattern.
  const speedOpt = body.speedStep !== undefined ? resolveSpeed(body.speedStep) : null;
  const cadenceOpt = body.cadenceStep !== undefined ? resolveCadence(body.cadenceStep) : null;
  const digest = inputDigest(focus, durationMinutes, voice.id, sourceScript ? `${want}\n${sourceScript}` : want, parentId, name, variant, tone.id, speedOpt?.id, cadenceOpt?.id);

  let session: Awaited<ReturnType<typeof currentUser>> | undefined;
  try {
    session = await currentUser(req);
  } catch (e) {
    if (paywallEnabled()) throw e;
    session = null;
  }
  const tester = isUnlimited(session);
  const relaxed = isFilterRelaxed(session);
  // Adult-tier path (#725): decided on the server from the caller's account alone, exactly as
  // Create does (app/api/manifest/route.ts). The allowlist is an account-level permission, so
  // nothing the client sends about the parent recording can turn it on or off. A caller who is
  // not allowlisted never reaches adultScriptModels; an allowlisted caller always does for Deepen.
  // The adultGate below and the writer's minor pre-check still run on the request for everyone.
  const isAdult = isAdultTierUser(session?.email ?? null);

  // A retry of an attempt this account already paid for is answered from the ledger before any guard counts it:
  // nothing is generated, so neither the daily caps nor the spend ceiling should stand between the caller and it.
  const prior = await priorAttempt(session, attemptId, async (reply) => {
    // Only replay when the stored recording was made for the same inputs (fix d).
    if (reply.body.inputHash !== undefined && reply.body.inputHash !== digest) return null;
    return replayStored(attemptId, reply);
  });
  if (prior) return prior;

  const slot = tester ? null : await takeSlot(visitor(req));
  if (slot?.refusal) {
    const { status, ...slotBody } = slot.refusal;
    return reply(attemptId, status, slotBody);
  }

  const budget = await underCeiling(key);
  if (!budget.ok) {
    await slot?.release();
    const { status, ...budgetBody } = budget.refusal;
    return reply(attemptId, status, budgetBody);
  }

  let who: Awaited<ReturnType<typeof whoIsAsking>>;
  try {
    who = await whoIsAsking(req, session);
  } catch (e) {
    await slot?.release();
    throw e;
  }
  if ("response" in who) {
    if (who.response.status !== 401) await slot?.release();
    return who.response;
  }

  state.charging = true;
  const charged = await charge(who, "deepen", { attemptId }).finally(() => { state.charging = false; });
  if ("response" in charged) {
    await slot?.release();
    return charged.response;
  }
  state.charged = charged;
  if (state.timedOut) {
    const creditReturned = await charged.refund();
    return reply(attemptId, 504, { code: "timeout", error: creditReturned === true ? TIMEOUT_MSG : "The recording took too long. Try again.", creditReturned });
  }

  // Hard-block gate: runs for every account, no off switch, as in Create. `focus` is
  // client-editable and goes into the prompt, so it is gated with `want`. Blocks minor,
  // family-role, real-person, violence, non-consent and prohibited-act input before any
  // model is called; the writer's own minor pre-check runs again after this.
  const gate = adultGate(`${want}\n${focus}`, name);
  if (!gate.allowed) {
    const creditReturned = await charged.refund();
    await slot?.release();
    log.info("[adult_gate_block]", { reason: gate.reason, class: "adult_gate", route: "deepen" });
    return reply(attemptId, 422, { code: "content_policy", reason: gate.guidance, error: gate.guidance, creditReturned });
  }

  log.info("[deepen_start]", { duration: durationMinutes, voice: voice.id });

  const varReq = createVariationRequest({ parentId, want, focus, name, durationMinutes, voiceId: voice.id, attemptId, variant });
  const scriptResult = await writeVisualizationScript({
    key, want, script: sourceScript, focus: varReq.focus, name, durationMinutes, variant, relaxed, attemptId, voiceId: voice.id, toneNote: tone.scriptNote, isAdult,
  });

  if (!scriptResult.ok) {
    // `creditReturned` reports what refund() did, not what it tried: it is false when every
    // refund write failed, so the client keeps the attempt id for the ledger to reconcile.
    const creditReturned = await charged.refund();
    await slot?.release();
    log.warn("[deepen_script_fail]", { reason: scriptResult.reason, duration: durationMinutes, voice: voice.id });
    await record({ route: "deepen", kind: "script", model: scriptResult.model ?? null, chars: 0, estUsd: scriptResult.costUsd ?? null, ok: false, attempt_id: attemptId });
    if (scriptResult.reason === "withheld") {
      return reply(attemptId, 422, { code: "not_recordable", error: "This focus could not be recorded. Try rewording it — for example: \"I am at peace and in flow.\"", creditReturned });
    }
    if (scriptResult.reason === "output_gate") {
      log.event("attempt_failed", { route: "deepen", durationMinutes, step: "script", reason: "output_gate", category: scriptResult.category });
      return reply(attemptId, 422, { code: "content_policy", error: "The script did not pass the content check. Please try again.", creditReturned });
    }
    if (scriptResult.reason === "writer_refused") {
      const failed = writerFailure({ source: "template", reason: "platform_refusal" })!;
      log.event("attempt_failed", { route: "deepen", durationMinutes, step: "script", reason: failed.reason });
      return reply(attemptId, failed.status, {
        code: failed.code, reason: failed.reason,
        error: creditReturned ? `${failed.error} No credit was used.` : failed.error,
        creditReturned,
      });
    }
    const failure = writerFailure({ source: "template", reason: scriptResult.reason, unfunded: scriptResult.unfunded })!;
    alertFailure("script_failed", { route: "deepen", durationMinutes, reason: scriptResult.reason === "word_budget" ? "word_budget" : failure.reason, model: scriptResult.model ?? null, elapsedMs: Date.now() - started, attempt_id: attemptId, voice: voice.id, ...(scriptResult.tries?.length ? { tries: scriptResult.tries } : {}) });
    if (scriptResult.reason === "word_budget") {
      return reply(attemptId, 422, { code: "writer_error", error: "The script did not meet the length target. Try a different duration or focus.", creditReturned });
    }
    return reply(attemptId, failure.status, { code: failure.code, reason: failure.reason, error: creditReturned ? `${failure.error} No credit was used.` : failure.error, creditReturned });
  }

  const script = scriptResult.script;
  // Set scriptLines before the first await so the outer runPaid deadline carries the
  // script even if it fires during vetScript or a subsequent record() call.
  if (script.source === "model") state.scriptLines = script.lines;
  if (script.source === "model" || (script.costUsd ?? 0) > 0) {
    await record({ route: "deepen", kind: "script", source: script.source, model: script.model ?? null, chars: script.lines.join(" ").length, estUsd: script.costUsd ?? null, attempt_id: attemptId });
  }

  // Explicit-content voice isolation for adult Deepen scripts.
  // The adult writer has already applied its hard output gate. The vet call obtains the explicit
  // marker for voice routing. An explicit script goes only to the dedicated adult provider; while
  // none is configured the request fails closed rather than sending flagged material to an
  // ordinary voice. A vet that did not answer leaves the content unknown, and unknown is treated
  // as explicit: never an ordinary provider. A vet that rejected the script stops the request.
  // Standard callers never reach this.
  let routedVoice = voice;
  let voiceRoute: "standard" | "adult" = "standard";
  let voiceProvider: string | null = null;
  if (isAdult) {
    const titled = script.title ? [...script.lines, script.title] : script.lines;
    const childQuestion = mentionsChild(titled);
    const scriptVet = await vetScript(key, childQuestion ? titled : script.lines, true, name || undefined, childQuestion);
    if (scriptVet.ok || scriptVet.reason !== "unavailable") {
      await record({ route: "deepen", kind: "vet", model: scriptVet.model, chars: script.lines.join(" ").length, estUsd: scriptVet.costUsd, attempt_id: attemptId });
    }
    if (!scriptVet.ok && scriptVet.reason === "rejected") {
      // The writer's gate passed the lines and the independent check did not: a disagreement fails closed.
      // Reason code only; never the line or the matched term.
      log.info("[adult_vet_reject]", { route: "deepen", vetCode: scriptVet.vetCode ?? null });
      log.event("attempt_failed", { route: "deepen", durationMinutes, step: "script", reason: "vet_rejected", category: scriptVet.vetCode ?? "unknown" });
      const creditReturned = await charged.refund();
      // Do not release the slot: the vet call already ran and the quota cost is real.
      return reply(attemptId, 422, { code: "content_policy", error: "The script did not pass the content check. Please try again.", creditReturned });
    }
    // The word gate lets ordinary words through because the model check reads them. With no answer, nobody has.
    const unvetted = scriptVet.ok ? null : classifyUnvettedScript(titled);
    if (!scriptVet.ok && unvetted?.verdict === "refuse") {
      log.event("attempt_failed", { route: "deepen", durationMinutes, step: "script", reason: "vet_unavailable", category: unvetted.category });
      const creditReturned = await charged.refund();
      if (scriptVet.reason === "unavailable") await slot?.release();
      return reply(attemptId, 422, { code: "content_policy", error: "The script did not pass the content check. Please try again.", creditReturned });
    }
    // Unanswered (unavailable, empty) is unknown, and unknown is routed as explicit.
    const explicit = scriptVet.ok ? scriptVet.explicit : true;
    const explicitRoute = explicitVoiceRoute({
      allowlistedAdult: explicit,
      providerId: LIMITS.adultExplicitTtsProvider,
      candidates: LIMITS.adultTtsCandidates,
    });
    if (explicit && !explicitRoute.voice) {
      log.info("[voice_route]", { route: "blocked_no_provider", vet: scriptVet.ok ? "explicit" : scriptVet.reason });
      const creditReturned = await charged.refund();
      // A check that never answered gives the slot back; one that ran keeps it, as the quota cost is real.
      if (!scriptVet.ok && scriptVet.reason === "unavailable") await slot?.release();
      return reply(attemptId, 422, {
        code: "adult_voice_provider_unavailable",
        error: "Explicit scripts need an adult voice provider that is not set up yet.",
        creditReturned,
      });
    }
    if (explicitRoute.voice) {
      routedVoice = { ...voice, ...explicitRoute.voice };
      voiceRoute = "adult";
      voiceProvider = explicitRoute.provider;
    }
    log.info("[voice_route]", { route: "deepen", voice_route: voiceRoute, provider: voiceProvider });
  }

  if (state.timedOut) {
    // The outer runPaid deadline already responded; this return is unreachable by the client but
    // stops unnecessary TTS work from continuing in the background.
    alertFailure("manifest_timeout", { route: "deepen", durationMinutes, reason: "timeout", step: "script", model: script.model ?? null, voice: routedVoice.id, elapsedMs: Date.now() - started, attempt_id: attemptId });
    return reply(attemptId, 504, {
      code: "timeout",
      error: TIMEOUT_MSG,
      creditReturned: true,
      ...(script.source === "model" ? { lines: script.lines } : {}),
    });
  }

  const voiceMs = voiceBudget(state, Math.max(3_000, Math.min(280_000, 295_000 - (Date.now() - started))));
  if (voiceMs === null) {
    alertFailure("manifest_timeout", { route: "deepen", durationMinutes, reason: "timeout", step: "audio", model: routedVoice.model, voice: routedVoice.id, elapsedMs: Date.now() - started, attempt_id: attemptId });
    const timeoutRes = await timeoutAnswer(state);
    const timeoutBody = await parseTimeoutBody(timeoutRes);
    return reply(attemptId, 504, timeoutBody);
  }

  const segments = segmentLines(script.lines, 0);
  const { lines: pausedLines, pauseMsPerGap } = segmentsToPausedLines(segments);
  const text = pausedLines.join("\n\n");
  const spoken = pausedLines.join(" ").length;

  const speed = speedOpt ? speedOpt.speed : speedFor(pace, tone);
  const pauseMs = cadenceOpt ? cadenceOpt.pauseMs : pauseFor(pace, tone);
  // ALL_VOICES, not ENABLED_VOICES: the dedicated adult voice is picker-hidden but still needs its format.
  const vcFormat = ALL_VOICES.find((v) => v.id === routedVoice.id)?.format;
  const TAKES_STYLE = /^google\/gemini/;
  const audioStart = Date.now();
  let speech: Awaited<ReturnType<typeof synthesize>>;
  try {
    speech = await synthesize({
      key,
      model: routedVoice.model,
      voice: routedVoice.voice,
      text,
      lines: pausedLines,
      tail: 0,
      pauseMs,
      // When the user has selected a cadence step, omit per-gap overrides so
      // the uniform pauseMs is used instead of the default sentence/phrase gaps.
      pauseMsPerGap: cadenceOpt ? undefined : pauseMsPerGap,
      speed,
      format: vcFormat,
      compact: true,
      timeoutMs: voiceMs,
      atomic: routedVoice.atomic,
      // A Deepen recording runs 3 to 10 minutes, far past what one response may carry.
      // Audio over the response cap is stored and fetched instead (below). Create does
      // not set this and stays under the cap.
      maxBytes: MAX_STORED_AUDIO_BYTES,
      instructions: TAKES_STYLE.test(routedVoice.model) ? styleInstruction(pace, tone) : undefined,
    });
  } catch (e) {
    const eName = e instanceof Error ? e.name : "unknown";
    log.warn("[audio_stage]", { stage: "audio", model: routedVoice.model, voice: routedVoice.id, requested_voice_id: voice.id, outcome: eName, ms: Date.now() - audioStart });
    speech = { ok: false, status: 504, message: eName };
  }

  const audioElapsedMs = Date.now() - audioStart;
  let voiceCostUsd: number | null = null;
  if (speech.ok) {
    voiceCostUsd = await estimateSpeech(routedVoice.model, speech.sentChars);
    await record({ route: "deepen", kind: "speech", model: routedVoice.model, voiceId: routedVoice.id, requested_voice_id: voice.id, chars: speech.sentChars, estUsd: voiceCostUsd, attempt_id: attemptId });
  } else {
    await record({ route: "deepen", kind: "speech", model: routedVoice.model, voiceId: routedVoice.id, requested_voice_id: voice.id, chars: spoken, estUsd: null, ok: false, attempt_id: attemptId });
  }

  if (!speech.ok) {
    const creditReturned = await charged.refund();
    await slot?.release();
    const vf = voiceFailure(speech.refused === true, speech.status);
    if (vf.reason === "voice_refused") {
      log.event("attempt_failed", { route: "deepen", durationMinutes, step: "voice", reason: vf.reason });
    } else {
      alertFailure("voice_failed", { route: "deepen", durationMinutes, model: routedVoice.model, voice: routedVoice.id, status: speech.status, reason: vf.reason, elapsedMs: Date.now() - started, attempt_id: attemptId });
    }
    return reply(attemptId, vf.status, {
      code: vf.code,
      reason: vf.reason,
      error: creditReturned === true ? `${vf.error} No credit was used.` : vf.error,
      creditReturned,
      ...(vf.reason !== "voice_refused" && script.source === "model" ? { lines: script.lines } : {}),
    });
  }

  // Audio over the response cap goes into the private store the library already uses,
  // and the client gets a path to fetch it from (/api/deepen/audio streams it, and the
  // cap does not apply to a streamed response). A signed-in caller's file is reserved
  // under their own prefix, exactly as a library upload is, so the library adopts it by
  // key (PUT /api/library/manifestations/[id] with `audioKey`) rather than sending the
  // bytes back up through the request-body cap. A file nobody saves keeps its `upload`
  // tombstone and the usual sweep removes it after ten minutes.
  let stored: { audioUrl: string; audioKey?: string } | undefined;
  if (speech.audio.byteLength > MAX_AUDIO_BYTES) {
    const mime = speech.mime === "audio/mpeg" ? "audio/mpeg" : "audio/wav";
    let key: string;
    try {
      if (session) {
        // The same ceilings as an upload, checked before the credit is final.
        const refusal = await uploadRefusal(getPool() as unknown as Db, session.id, speech.audio.byteLength);
        if (refusal) {
          const creditReturned = await charged.refund();
          await slot?.release();
          log.warn("[deepen_storage_full]", { duration: durationMinutes, voice: voice.id, bytes: speech.audio.byteLength });
          return reply(attemptId, 413, { code: "storage_full", error: refusal, creditReturned });
        }
        key = await reserveAudioKey(session.id, mime);
      } else {
        key = await reserveGuestAudioKey(mime);
      }
      await storeAudio(key, new Blob([speech.audio], { type: mime }), mime);
    } catch (e) {
      const creditReturned = await charged.refund();
      await slot?.release();
      log.warn("[deepen_store_fail]", { elapsedMs: Date.now() - started, error: e instanceof Error ? e.message : String(e) });
      return reply(attemptId, 502, { code: "voice_failed", error: "The recording was too long to deliver.", creditReturned });
    }
    stored = { audioUrl: `/api/deepen/audio?key=${encodeURIComponent(key)}`, ...(session ? { audioKey: key } : {}) };
    // Files from earlier Deepens that were never saved are removed after the response is sent.
    waitUntil(sweepStaleAudio().catch(() => 0));
  }

  // The library keeps at most MAX_LINES lines, so a longer script is returned with neighbouring lines joined.
  const perLine = Math.ceil(script.lines.length / MAX_LINES);
  const savedLines = script.lines.filter((_, i) => i % perLine === 0).map((_, i) => script.lines.slice(i * perLine, (i + 1) * perLine).join(" "));
  const responseHeaders: Record<string, string> = {
    "Cache-Control": "no-store",
    "X-Attempt-Id": attemptId,
    ...(build ? { "X-Build": build } : {}),
    "X-Script-Lines": asciiJson(savedLines),
    "X-Script-Source": script.source,
    // Left out when not ASCII: clients then use the focus they sent.
    ...(script.title && isPlainAscii(script.title) ? { "X-Script-Title": script.title } : {}),
    "X-Script-Refrain": asciiJson(script.refrain),
    "X-Voice-Id": routedVoice.id,
    "X-Requested-Voice-Id": voice.id,
    // X-Adult marks an adult-tier answer, as Create's does. It is information for clients, not the
    // enforcement: sharing is refused server-side by POST /api/share, which vets the account's saved
    // copy under the standard rules whatever route produced it. The stored answer and its replay
    // derive from these headers, so they carry the mark too.
    ...(isAdult ? { "X-Adult": "1", "X-Voice-Route": voiceRoute } : {}),
    ...(voiceProvider ? { "X-Voice-Provider": voiceProvider } : {}),
    "X-Variation-Parent": parentId,
    ...(isPlainAscii(varReq.focus) ? { "X-Variation-Focus": varReq.focus } : {}),
    "X-Variation-Duration": String(durationMinutes),
    ...(charged.left !== null ? { "X-Credits-Left": charged.left } : {}),
    // phraseStartsToLineStarts/phraseEndsToLineEnds require the last segment to be a
    // sentence or refrain boundary (segmentLines invariant). Guard defensively so a
    // violated invariant omits headers rather than propagating a 500.
    ...(segments.length > 0 && speech.starts?.length === segments.length && segments[segments.length - 1].pauseAfter !== "phrase" ? { "X-Line-Starts": JSON.stringify(phraseStartsToLineStarts(speech.starts, segments).filter((_, i) => i % perLine === 0)) } : {}),
    ...(segments.length > 0 && speech.lineEnds?.length === segments.length && segments[segments.length - 1].pauseAfter !== "phrase" ? { "X-Line-Ends": JSON.stringify(phraseEndsToLineEnds(speech.lineEnds, segments).filter((_, i, all) => (i + 1) % perLine === 0 || i === all.length - 1)) } : {}),
  };
  const replayHeaders = Object.fromEntries(Object.entries(responseHeaders).filter(([k]) => !STALE_ON_REPLAY.has(k)));
  // A stored recording's answer is kept with the spend, so a retry of this attempt gets it again (priorAttempt).
  // It carries every playback header the inline answer does, so a replay keeps the selected voice and its
  // provider. Only the fields that describe the moment of generation are dropped (fix f): the attempt id is
  // re-applied on replay, and the build sha and credit balance would be stale.
  const storedReply: StoredReply | undefined = stored && {
    body: { ...stored, mime: speech.mime, inputHash: digest },
    headers: { ...replayHeaders, "Content-Type": "application/json" },
  };

  // Built before the spend is marked delivered: if this throws, reconciliation must still be able to refund it.
  const answer = storedReply
    ? storedAnswer(storedReply)
    : new NextResponse(speech.audio, { headers: { ...responseHeaders, "Content-Type": speech.mime } });
  // Only an attempt with a spend row can be retried, so nothing is copied for anyone else.
  const copyKey = !storedReply && charged.left !== null
    ? await keepCopy(speech.audio, speech.mime === "audio/mpeg" ? "audio/mpeg" : "audio/wav", state.deadlineAt)
    : null;
  if (copyKey) waitUntil(sweepStaleAudio().catch(() => 0));
  const copyReply: StoredReply | undefined = copyKey
    ? { body: { copyKey, inputHash: digest }, headers: { ...replayHeaders, "Content-Type": speech.mime } }
    : undefined;
  if (!state.timedOut) await charged.fulfil(storedReply ?? copyReply);
  await slot?.release();
  const totalElapsedMs = Date.now() - started;
  log.info("[deepen_done]", { duration: durationMinutes, voice: routedVoice.id, voice_route: voiceRoute, lines: script.lines.length, stored: !!stored, bytes: speech.audio.byteLength, elapsedMs: totalElapsedMs });
  captureEvent("deepen_done", {
    route: "deepen",
    attempt_id: attemptId,
    durationMinutes,
    voice: routedVoice.id,
    model: routedVoice.model,
    ...(voiceProvider ? { provider: voiceProvider } : {}),
    lines: script.lines.length,
    stored: !!stored,
    audioBytes: speech.audio.byteLength,
    chars: speech.sentChars,
    estUsd: voiceCostUsd === null || script.costUsd == null ? null : voiceCostUsd + script.costUsd,
    audioElapsedMs,
    elapsedMs: totalElapsedMs,
  });

  return answer;
}
