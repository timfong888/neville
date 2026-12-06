// TEMPORARY: Phase 1 stand-in for the deepen endpoint.
// Replace with the issue #300 single create pipeline in Phase 2.
// This route reuses the same helpers as app/api/manifest/route.ts
// and calls createVariationRequest from lib/server/variation.ts.
import { NextResponse } from "next/server";
import { put } from "@vercel/blob";
import { addTombstones } from "@/lib/server/libraryDb";
import { getPool } from "@/lib/server/db";
import type { Db } from "@/lib/server/libraryDb";
import { apiKey } from "@/lib/server/openrouter";
import { LIMITS, generationEnabled, takeSlot, underCeiling } from "@/lib/server/limits";
import { synthesize } from "@/lib/server/tts";
import { writeVisualizationScript } from "@/lib/server/writer";
import { createVariationRequest } from "@/lib/server/variation";
import { newAttemptId } from "@/lib/attemptId";
import { randomUUID } from "node:crypto";
import { estimateSpeech, record } from "@/lib/server/ledger";
import { forAttempt } from "@/lib/server/logger";
import { MAX_AUDIO_BYTES, pauseFor, resolvePace, resolveTone, speedFor } from "@/lib/delivery";
import { segmentLines, segmentsToPausedLines } from "@/lib/speech/pauses";
import { ENABLED_VOICES, resolveVoice } from "@/lib/voices";
import { type PaidState, charge, runPaid, timeoutAnswer, timeoutResponse, voiceBudget, whoIsAsking } from "@/lib/server/paywall";
import { isFilterRelaxed, isUnlimited, paywallEnabled } from "@/lib/credits";
import { currentUser } from "@/lib/server/accounts";
import { MAX_FOCUS, VARIATION_DURATIONS, type VariationDuration, normaliseFocus } from "@/lib/library/model";
import { alertFailure } from "@/lib/server/alertFailure";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function reply(attemptId: string, status: number, body: Record<string, unknown>): Response {
  const supportCode = attemptId.replace(/-/g, "").slice(0, 8);
  const r = NextResponse.json({ ...body, attemptId, supportCode }, { status });
  r.headers.set("X-Attempt-Id", attemptId);
  r.headers.set("X-Support-Code", supportCode);
  return r;
}

function withAttemptHeaders(res: Response, attemptId: string): Response {
  res.headers.set("X-Attempt-Id", attemptId);
  res.headers.set("X-Support-Code", attemptId.replace(/-/g, "").slice(0, 8));
  return res;
}

function visitor(req: Request): string {
  return (
    req.headers.get("x-real-ip")?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

export async function POST(req: Request) {
  return runPaid((state) => handle(req, state));
}

async function handle(req: Request, state: PaidState): Promise<Response> {
  const started = Date.now();
  const attemptId = req.headers.get("X-Attempt-Id") || newAttemptId();
  const build = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 8) ?? "";
  const log = forAttempt(attemptId, build);

  if (!generationEnabled()) {
    return reply(attemptId, 503, { code: "off", error: "Recording is switched off." });
  }
  const key = apiKey();
  if (!key) return reply(attemptId, 503, { code: "off", error: "Recording is not set up here." });

  let body: {
    parentId?: unknown;
    want?: unknown;
    focus?: unknown;
    name?: unknown;
    voiceId?: unknown;
    durationMinutes?: unknown;
    variant?: unknown;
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
  const parentId = typeof body.parentId === "string" ? body.parentId : "";
  const variant = Number.isSafeInteger(body.variant) ? Math.abs(body.variant as number) % 50 : 0;

  if (!want || want.length > LIMITS.maxWantChars) {
    return reply(attemptId, 400, { code: "bad_request", error: `Say what you want in 1 to ${LIMITS.maxWantChars} characters.` });
  }
  if (!focus) {
    return reply(attemptId, 400, { code: "bad_request", error: "A focus starting with 'I am' is required." });
  }
  if (!parentId) {
    return reply(attemptId, 400, { code: "bad_request", error: "parentId is required." });
  }

  const voice = resolveVoice(typeof body.voiceId === "string" ? body.voiceId : null);
  const pace = resolvePace(undefined);
  const tone = resolveTone(undefined);

  let session: Awaited<ReturnType<typeof currentUser>> | undefined;
  try {
    session = await currentUser(req);
  } catch (e) {
    if (paywallEnabled()) throw e;
    session = null;
  }
  const tester = isUnlimited(session);
  const relaxed = isFilterRelaxed(session);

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
    return withAttemptHeaders(who.response, attemptId);
  }

  state.charging = true;
  const charged = await charge(who, "manifest").finally(() => { state.charging = false; });
  if ("response" in charged) {
    await slot?.release();
    return withAttemptHeaders(charged.response, attemptId);
  }
  state.charged = charged;
  if (state.timedOut) {
    await charged.refund();
    return withAttemptHeaders(timeoutResponse(true), attemptId);
  }

  log.info("[deepen_start]", { duration: durationMinutes, voice: voice.id });

  const varReq = createVariationRequest({ parentId, want, focus, name, durationMinutes, voiceId: voice.id, attemptId, variant });
  const scriptResult = await writeVisualizationScript({
    key, want, focus: varReq.focus, name, durationMinutes, variant, relaxed, attemptId, voiceId: voice.id,
  });

  if (!scriptResult.ok) {
    await charged.refund();
    await slot?.release();
    log.warn("[deepen_script_fail]", { reason: scriptResult.reason, duration: durationMinutes, voice: voice.id });
    if (scriptResult.reason === "withheld") {
      return reply(attemptId, 422, { code: "not_recordable", error: "This focus could not be recorded." });
    }
    if (scriptResult.reason === "word_budget") {
      return reply(attemptId, 422, { code: "writer_error", error: "The script did not meet the length target. Try a different duration or focus." });
    }
    return reply(attemptId, 422, { code: "writer_error", error: "The script writer could not complete your request. Please try again." });
  }

  const script = scriptResult.script;
  if (script.source === "model" || (script.costUsd ?? 0) > 0) {
    await record({ route: "deepen", kind: "script", source: script.source, model: script.model ?? null, chars: script.lines.join(" ").length, estUsd: script.costUsd ?? null, attempt_id: attemptId });
  }

  if (state.timedOut) {
    return withAttemptHeaders(timeoutResponse(true), attemptId);
  }

  const voiceMs = voiceBudget(state, Math.max(3_000, Math.min(42_000, 52_000 - (Date.now() - started))));
  if (voiceMs === null) {
    return withAttemptHeaders(await timeoutAnswer(state), attemptId);
  }

  const segments = segmentLines(script.lines, 0);
  const { lines: pausedLines, pauseMsPerGap } = segmentsToPausedLines(segments);
  const text = pausedLines.join("\n\n");
  const spoken = pausedLines.join(" ").length;

  const speed = speedFor(pace, tone);
  const pauseMs = pauseFor(pace, tone);
  const vcFormat = ENABLED_VOICES.find((v) => v.id === voice.id)?.format;
  const audioStart = Date.now();
  let speech: Awaited<ReturnType<typeof synthesize>>;
  try {
    speech = await synthesize({
      key,
      model: voice.model,
      voice: voice.voice,
      text,
      lines: pausedLines,
      tail: 0,
      pauseMs,
      pauseMsPerGap,
      speed,
      format: vcFormat,
      compact: true,
      timeoutMs: voiceMs,
      atomic: voice.atomic,
      // Deepen scripts are long; allow oversized audio so we can upload it to blob
      // instead of sending it inline. Create does not set this — stays under 4 MB.
      maxBytes: 50_000_000,
    });
  } catch (e) {
    const eName = e instanceof Error ? e.name : "unknown";
    log.warn("[audio_stage]", { stage: "audio", model: voice.model, voice: voice.id, outcome: eName, ms: Date.now() - audioStart });
    speech = { ok: false, status: 504, message: eName };
  }

  if (speech.ok) {
    await record({ route: "deepen", kind: "speech", model: voice.model, voiceId: voice.id, chars: speech.sentChars, estUsd: await estimateSpeech(voice.model, speech.sentChars), attempt_id: attemptId });
  } else {
    await record({ route: "deepen", kind: "speech", model: voice.model, voiceId: voice.id, chars: spoken, estUsd: null, ok: false, attempt_id: attemptId });
  }

  if (!speech.ok) {
    await charged.refund();
    await slot?.release();
    alertFailure("voice_failed", { route: "deepen", model: voice.model, voice: voice.id, status: speech.status, elapsedMs: Date.now() - started, attempt_id: attemptId });
    return reply(attemptId, 502, { code: "voice_failed", error: "The voice could not be recorded just now.", ...(script.source === "model" ? { lines: script.lines } : {}) });
  }

  // Web signed-in users re-upload audio through AccountStore.put (PUT /api/library/…),
  // which Vercel caps at ~4.5 MB. Native clients and guest web clients (IndexedDB)
  // have no such limit. If the audio is too large for web upload, refuse BEFORE
  // calling charged.fulfil() so the credit is never consumed on a doomed request.
  const isNativeClient = (req.headers.get("authorization") ?? "").startsWith("Bearer ");
  if (session && !isNativeClient && speech.audio.byteLength > MAX_AUDIO_BYTES) {
    await charged.refund();
    await slot?.release();
    return reply(attemptId, 422, {
      code: "audio_too_large",
      error: "This duration is not yet supported for web delivery. Please use the mobile app or choose a shorter duration.",
    });
  }

  // Upload audio to blob when it exceeds the Vercel response body limit (~4.5 MB).
  // Audio is stored privately; client fetches it via /api/deepen/audio (authenticated).
  let audioUrl: string | undefined;
  if (speech.audio.byteLength > MAX_AUDIO_BYTES) {
    try {
      const ext = speech.mime === "audio/mpeg" ? "mp3" : "wav";
      // Key includes ownerId so the serving endpoint can verify ownership.
      // blobId is server-generated (not client-controlled) to prevent path injection.
      // ownerId must not come from the client-controlled attemptId header.
      // Use a server-generated UUID when there is no session so callers
      // cannot inject path segments into the blob key.
      const ownerId = session?.id ?? randomUUID();
      const blobId = randomUUID();
      const blobKey = `deepen/${ownerId}/${blobId}.${ext}`;
      // Register for lifecycle cleanup before uploading (mandatory — without this
      // record purgeAudio has no way to find and delete the blob on failure).
      await addTombstones(getPool() as unknown as Db, [blobKey], "upload");
      await put(blobKey, speech.audio, {
        access: "private",
        addRandomSuffix: false,
        contentType: speech.mime,
      });
      // Return a relative path so the client fetches from the same origin.
      // Relative paths cannot be used for SSRF; web uses fetch(), native uses call().
      audioUrl = `/api/deepen/audio?key=${encodeURIComponent(blobKey)}`;
    } catch (e) {
      await charged.refund();
      await slot?.release();
      log.warn("[deepen_blob_fail]", { elapsedMs: Date.now() - started });
      return reply(attemptId, 502, { code: "voice_failed", error: "The recording was too long to deliver." });
    }
  }

  if (!state.timedOut) await charged.fulfil();
  await slot?.release();
  log.info("[deepen_done]", { duration: durationMinutes, voice: voice.id, lines: script.lines.length, blob: !!audioUrl, elapsedMs: Date.now() - started });

  const responseHeaders: Record<string, string> = {
    "Cache-Control": "no-store",
    "X-Attempt-Id": attemptId,
    ...(build ? { "X-Build": build } : {}),
    "X-Script-Lines": JSON.stringify(script.lines),
    "X-Script-Source": script.source,
    ...(script.title ? { "X-Script-Title": script.title } : {}),
    "X-Script-Refrain": script.refrain,
    "X-Voice-Id": voice.id,
    "X-Variation-Parent": parentId,
    "X-Variation-Focus": varReq.focus,
    "X-Variation-Duration": String(durationMinutes),
    ...(charged.left !== null ? { "X-Credits-Left": charged.left } : {}),
    ...(speech.starts ? { "X-Line-Starts": JSON.stringify(speech.starts) } : {}),
  };

  if (audioUrl) {
    return new NextResponse(JSON.stringify({ audioUrl, mime: speech.mime }), {
      headers: { ...responseHeaders, "Content-Type": "application/json" },
    });
  }
  return new NextResponse(speech.audio, {
    headers: { ...responseHeaders, "Content-Type": speech.mime },
  });
}
