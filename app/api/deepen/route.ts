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
import { vetScript } from "@/lib/server/vet";
import { explicitVoiceRoute } from "@/lib/adult/explicitVoice";
import { isAdultTierUser } from "@/lib/adult/tier";
import { adultGate } from "@/lib/adult/gate";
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
import { MAX_STORED_AUDIO_BYTES, currentUser, reserveAudioKey, reserveGuestAudioKey, storeAudio, sweepStaleAudio } from "@/lib/server/accounts";
import { MAX_DEEPEN_SOURCE_CHARS, MAX_FOCUS, VARIATION_DURATIONS, type VariationDuration, normaliseFocus } from "@/lib/library/model";
import { alertFailure } from "@/lib/server/alertFailure";
import { BUILD, attemptReply, reply } from "@/lib/server/attemptHeaders";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Response headers that describe the moment of generation and must not be replayed from a stored answer. */
const STALE_ON_REPLAY = new Set(["X-Attempt-Id", "X-Build", "X-Credits-Left"]);

/** The answer for a recording too long for one response: JSON naming the stored file, under the usual headers. */
function storedAnswer(reply: StoredReply): Response {
  return new NextResponse(JSON.stringify(reply.body), { headers: reply.headers });
}

/**
 * The same answer again for a retry of a finished attempt (#616, #617), while the file can still be fetched: it is
 * served only while blob_tombstone lists it as a pending upload, so once a library row adopts it, or the sweep
 * removes it after ten minutes, there is nothing to send and the caller gets 409 attempt_fulfilled_no_replay.
 */
async function replayStored(reply: StoredReply): Promise<Response | null> {
  const key = reply.body.audioKey;
  if (typeof key !== "string" || !(await isPendingUpload(getPool() as unknown as Db, key))) return null;
  return storedAnswer(reply);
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
    isScript?: unknown;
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

  // Deepen sends the recording's script (up to MAX_DEEPEN_SOURCE_CHARS), not the original 280-char wish.
  if (!want || want.length > MAX_DEEPEN_SOURCE_CHARS) {
    return reply(attemptId, 400, { code: "bad_request", error: `Script must be 1 to ${MAX_DEEPEN_SOURCE_CHARS} characters.` });
  }
  if (!focus) {
    return reply(attemptId, 400, { code: "bad_request", error: "A focus starting with 'I am' is required." });
  }
  if (!parentId) {
    return reply(attemptId, 400, { code: "bad_request", error: "parentId is required." });
  }

  const voice = resolveVoice(typeof body.voiceId === "string" ? body.voiceId : null);
  const pace = resolvePace(undefined);
  const tone = resolveTone(typeof body.tone === "string" ? body.tone : undefined);
  // speedStep / cadenceStep override the pace/tone computed values, matching the Create route pattern.
  const speedOpt = body.speedStep !== undefined ? resolveSpeed(body.speedStep) : null;
  const cadenceOpt = body.cadenceStep !== undefined ? resolveCadence(body.cadenceStep) : null;
  const digest = inputDigest(focus, durationMinutes, voice.id, want, parentId, name, variant, tone.id, speedOpt?.id, cadenceOpt?.id);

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
    return replayStored(reply);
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

  // Hard-block gate: runs for every account, no off switch, as in Create.
  // When the client sends an existing script (isScript: true), gating it with the
  // wish-oriented adultGate produces false positives — terms like "children", "girls",
  // "boys" appear in many benign family or youth recordings and would unconditionally block.
  // The focus is still gated; the writer's own minor pre-check (wishSexualisesMinor) and
  // the script output gate (classifyScript in fallback) cover the want on the script path.
  const gateInput = body.isScript === true ? focus : `${want}\n${focus}`;
  const gate = adultGate(gateInput, name);
  if (!gate.allowed) {
    const creditReturned = await charged.refund();
    await slot?.release();
    log.info("[adult_gate_block]", { reason: gate.reason, class: "adult_gate", route: "deepen" });
    return reply(attemptId, 422, { code: "content_policy", reason: gate.guidance, error: gate.guidance, creditReturned });
  }

  log.info("[deepen_start]", { duration: durationMinutes, voice: voice.id });

  const varReq = createVariationRequest({ parentId, want, focus, name, durationMinutes, voiceId: voice.id, attemptId, variant });
  const scriptResult = await writeVisualizationScript({
    key, want, focus: varReq.focus, name, durationMinutes, variant, relaxed, attemptId, voiceId: voice.id, toneNote: tone.scriptNote, isAdult,
    // Only the explicit flag: legacy native clients send the wish, whatever its length, and no flag.
    isScript: body.isScript === true,
  });

  if (!scriptResult.ok) {
    // `creditReturned` reports what refund() did, not what it tried: it is false when every
    // refund write failed, so the client keeps the attempt id for the ledger to reconcile.
    const creditReturned = await charged.refund();
    await slot?.release();
    log.warn("[deepen_script_fail]", { reason: scriptResult.reason, duration: durationMinutes, voice: voice.id });
    if (scriptResult.reason === "withheld") {
      return reply(attemptId, 422, { code: "not_recordable", error: "This focus could not be recorded. Try rewording it — for example: \"I am at peace and in flow.\"", creditReturned });
    }
    if (scriptResult.reason === "output_gate") {
      return reply(attemptId, 422, { code: "content_policy", error: "The script did not pass the content check. Please try again.", creditReturned });
    }
    alertFailure("script_failed", { route: "deepen", reason: scriptResult.reason, model: scriptResult.model ?? null, elapsedMs: Date.now() - started, attempt_id: attemptId, voice: voice.id, ...(scriptResult.tries?.length ? { tries: scriptResult.tries } : {}) });
    const error = scriptResult.sourceDoesNotFit
      ? `The script writer is unavailable, and your current script does not fit a ${durationMinutes}-minute recording without cutting it. Try another length, or try again later.`
      : "The script writer could not complete your request. Please try again.";
    return reply(attemptId, 422, { code: "writer_error", error, creditReturned });
  }

  const script = scriptResult.script;
  // Set scriptLines before the first await so the outer runPaid deadline carries the
  // script even if it fires during vetScript or a subsequent record() call.
  if (script.source === "model") state.scriptLines = script.lines;
  if (script.source === "model" || (script.costUsd ?? 0) > 0) {
    await record({ route: "deepen", kind: "script", source: script.source, model: script.model ?? null, chars: script.lines.join(" ").length, estUsd: script.costUsd ?? null, attempt_id: attemptId });
  }

  // Explicit-content voice isolation, as in Create (app/api/manifest/route.ts) and rerecord.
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
    const scriptVet = await vetScript(key, script.lines, true, name || undefined);
    if (scriptVet.ok || scriptVet.reason !== "unavailable") {
      await record({ route: "deepen", kind: "vet", model: scriptVet.model, chars: script.lines.join(" ").length, estUsd: scriptVet.costUsd, attempt_id: attemptId });
    }
    if (!scriptVet.ok && scriptVet.reason === "rejected") {
      // The writer's gate passed the lines and the independent check did not: a disagreement fails closed.
      // Reason code only; never the line or the matched term.
      log.info("[adult_vet_reject]", { route: "deepen", vetCode: scriptVet.vetCode ?? null });
      const creditReturned = await charged.refund();
      // Do not release the slot: the vet call already ran and the quota cost is real.
      return reply(attemptId, 422, { code: "content_policy", error: "The script did not pass the content check. Please try again.", creditReturned });
    }
    // Unanswered (unavailable, empty) is unknown, and unknown is routed as explicit.
    const explicit = scriptVet.ok ? scriptVet.explicit : true;
    const explicitRoute = explicitVoiceRoute({
      allowlistedAdult: true,
      explicit,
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
    alertFailure("manifest_timeout", { route: "deepen", reason: "timeout", step: "script", model: script.model ?? null, voice: routedVoice.id, elapsedMs: Date.now() - started, attempt_id: attemptId });
    return reply(attemptId, 504, {
      code: "timeout",
      error: TIMEOUT_MSG,
      creditReturned: true,
      ...(script.source === "model" ? { lines: script.lines } : {}),
    });
  }

  const voiceMs = voiceBudget(state, Math.max(3_000, Math.min(280_000, 295_000 - (Date.now() - started))));
  if (voiceMs === null) {
    alertFailure("manifest_timeout", { route: "deepen", reason: "timeout", step: "audio", model: routedVoice.model, voice: routedVoice.id, elapsedMs: Date.now() - started, attempt_id: attemptId });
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
    alertFailure("voice_failed", { route: "deepen", model: routedVoice.model, voice: routedVoice.id, status: speech.status, elapsedMs: Date.now() - started, attempt_id: attemptId });
    return reply(attemptId, 502, { code: "voice_failed", error: "The voice could not be recorded just now.", creditReturned, ...(script.source === "model" ? { lines: script.lines } : {}) });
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
          // Speech synthesis already ran; keep the slot so the quota cost is not erased.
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
      // Speech synthesis already ran; keep the slot so the quota cost is not erased.
      log.warn("[deepen_store_fail]", { elapsedMs: Date.now() - started, error: e instanceof Error ? e.message : String(e) });
      return reply(attemptId, 502, { code: "voice_failed", error: "The recording was too long to deliver.", creditReturned });
    }
    stored = { audioUrl: `/api/deepen/audio?key=${encodeURIComponent(key)}`, ...(session ? { audioKey: key } : {}) };
    // Files from earlier Deepens that were never saved are removed after the response is sent.
    waitUntil(sweepStaleAudio().catch(() => 0));
  }

  // escapeHeader: escapes non-ASCII characters as \uXXXX so header values stay within ASCII.
  // Supplementary code points (> U+FFFF) are written as surrogate-pair escapes.
  // Also escapes ASCII backslash (\x5c → \) so plain-string header values
  // contain no literal backslashes; clients can safely JSON.parse-decode them without
  // special backslash handling.
  const escapeHeader = (s: string) => s.replace(/[\x00-\x1F\x7F]|[^\x00-\x7F]|\\/gu, (c) => {
    const cp = c.codePointAt(0)!;
    if (cp > 0xFFFF) {
      const hi = 0xD800 + Math.floor((cp - 0x10000) / 0x400);
      const lo = 0xDC00 + ((cp - 0x10000) % 0x400);
      return `\\u${hi.toString(16).padStart(4, "0")}\\u${lo.toString(16).padStart(4, "0")}`;
    }
    return `\\u${cp.toString(16).padStart(4, "0")}`;
  });
  // escapeTitleHeader: for X-Script-Title only. Latin-1 characters (0x80–0xFF) are valid
  // HTTP/1.1 obs-text bytes, so released native clients that read the header without decoding
  // receive them correctly. Only characters outside Latin-1 (> U+00FF) and backslash are
  // escaped; clients with the JSON.parse decoder handle the resulting \uXXXX sequences.
  const escapeTitleHeader = (s: string) => s.replace(/[\x00-\x1F\x7F]|[^\x00-\xFF]|\\/gu, (c) => {
    const cp = c.codePointAt(0)!;
    if (cp > 0xFFFF) {
      const hi = 0xD800 + Math.floor((cp - 0x10000) / 0x400);
      const lo = 0xDC00 + ((cp - 0x10000) % 0x400);
      return `\\u${hi.toString(16).padStart(4, "0")}\\u${lo.toString(16).padStart(4, "0")}`;
    }
    return `\\u${cp.toString(16).padStart(4, "0")}`;
  });
  // escapeJsonHeader: for JSON.stringify output — only escapes non-ASCII (backslashes
  // are already escaped within the JSON string values by JSON.stringify itself).
  const escapeJsonHeader = (s: string) => s.replace(/[^\x00-\x7F]/gu, (c) => {
    const cp = c.codePointAt(0)!;
    if (cp > 0xFFFF) {
      const hi = 0xD800 + Math.floor((cp - 0x10000) / 0x400);
      const lo = 0xDC00 + ((cp - 0x10000) % 0x400);
      return `\\u${hi.toString(16).padStart(4, "0")}\\u${lo.toString(16).padStart(4, "0")}`;
    }
    return `\\u${cp.toString(16).padStart(4, "0")}`;
  });
  const responseHeaders: Record<string, string> = {
    "Cache-Control": "no-store",
    "X-Attempt-Id": attemptId,
    ...(build ? { "X-Build": build } : {}),
    // ASCII-safe JSON: non-ASCII is \uXXXX-escaped so the header value stays within ASCII.
    // The `u` flag + codePointAt handles supplementary characters (emoji, etc.) as proper
    // surrogate pairs rather than lone surrogate escapes which some validators reject.
    "X-Script-Lines": escapeJsonHeader(JSON.stringify(script.lines)),
    "X-Script-Source": script.source,
    ...(script.title ? { "X-Script-Title": escapeTitleHeader(script.title) } : {}),
    "X-Script-Refrain": escapeHeader(script.refrain),
    "X-Voice-Id": routedVoice.id,
    "X-Requested-Voice-Id": voice.id,
    // X-Adult marks an adult-tier answer, as Create's does. It is information for clients, not the
    // enforcement: sharing is refused server-side by POST /api/share, which vets the account's saved
    // copy under the standard rules whatever route produced it. The stored answer and its replay
    // derive from these headers, so they carry the mark too.
    ...(isAdult ? { "X-Adult": "1", "X-Voice-Route": voiceRoute } : {}),
    ...(voiceProvider ? { "X-Voice-Provider": voiceProvider } : {}),
    "X-Variation-Parent": parentId,
    "X-Variation-Focus": varReq.focus,
    "X-Variation-Duration": String(durationMinutes),
    ...(charged.left !== null ? { "X-Credits-Left": charged.left } : {}),
    // phraseStartsToLineStarts/phraseEndsToLineEnds require the last segment to be a
    // sentence or refrain boundary (segmentLines invariant). Guard defensively so a
    // violated invariant omits headers rather than propagating a 500.
    ...(segments.length > 0 && speech.starts?.length === segments.length && segments[segments.length - 1].pauseAfter !== "phrase" ? { "X-Line-Starts": JSON.stringify(phraseStartsToLineStarts(speech.starts, segments)) } : {}),
    ...(segments.length > 0 && speech.lineEnds?.length === segments.length && segments[segments.length - 1].pauseAfter !== "phrase" ? { "X-Line-Ends": JSON.stringify(phraseEndsToLineEnds(speech.lineEnds, segments)) } : {}),
  };
  // A stored recording's answer is kept with the spend, so a retry of this attempt gets it again (priorAttempt).
  // It carries every playback header the inline answer does, so a replay keeps the selected voice and its
  // provider. Only the fields that describe the moment of generation are dropped (fix f): the attempt id is
  // re-applied on replay, and the build sha and credit balance would be stale.
  const storedReply: StoredReply | undefined = stored && {
    body: { ...stored, mime: speech.mime, inputHash: digest },
    headers: {
      ...Object.fromEntries(Object.entries(responseHeaders).filter(([k]) => !STALE_ON_REPLAY.has(k))),
      "Content-Type": "application/json",
    },
  };

  // Guard: X-Script-Lines must fit within HTTP header limits before we finalise the charge.
  // \uXXXX encoding expands each non-ASCII code unit up to 6×; a full CJK fallback script
  // can exceed 16 KiB, causing clients or intermediaries to reject the response after the
  // charge is committed. Fail closed here (and on replay) rather than delivering an
  // unreadable recording. TTS already ran so the slot cost is real; credit is refunded.
  const SCRIPT_LINES_HEADER_LIMIT = 15360; // 15 KiB — safe margin below the common 16 KiB proxy limit
  const scriptLinesHeaderSize = (responseHeaders["X-Script-Lines"] ?? "").length;
  if (scriptLinesHeaderSize > SCRIPT_LINES_HEADER_LIMIT) {
    const creditReturned = await charged.refund();
    log.warn("[deepen_header_overflow]", { scriptLinesHeaderSize, duration: durationMinutes });
    return reply(attemptId, 503, { code: "script_too_large", error: "Recording is unavailable due to header size limits.", creditReturned });
  }

  if (!state.timedOut) await charged.fulfil(storedReply);
  await slot?.release();
  const totalElapsedMs = Date.now() - started;
  log.info("[deepen_done]", { duration: durationMinutes, voice: routedVoice.id, voice_route: voiceRoute, lines: script.lines.length, fallback: script.source === "fallback", stored: !!stored, bytes: speech.audio.byteLength, elapsedMs: totalElapsedMs });
  captureEvent("deepen_done", {
    route: "deepen",
    attempt_id: attemptId,
    durationMinutes,
    voice: routedVoice.id,
    model: routedVoice.model,
    ...(voiceProvider ? { provider: voiceProvider } : {}),
    lines: script.lines.length,
    fallback: script.source === "fallback",
    stored: !!stored,
    audioBytes: speech.audio.byteLength,
    chars: speech.sentChars,
    estUsd: voiceCostUsd === null || script.costUsd == null ? null : voiceCostUsd + script.costUsd,
    audioElapsedMs,
    elapsedMs: totalElapsedMs,
  });

  if (storedReply) return storedAnswer(storedReply);
  return new NextResponse(speech.audio, {
    headers: { ...responseHeaders, "Content-Type": speech.mime },
  });
}
