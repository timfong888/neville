import { NextResponse } from "next/server";
import { apiKey } from "@/lib/server/openrouter";
import { LIMITS, generationEnabled, takeSlot, underCeiling } from "@/lib/server/limits";
import { synthesize } from "@/lib/server/tts";
import { vetScript } from "@/lib/server/vet";
import { estimateSpeech, record } from "@/lib/server/ledger";
import { parseRerecord } from "@/lib/rerecord";
import { ALL_VOICES, DEFAULT_VOICE_ID, resolveVoice } from "@/lib/voices";
import { TIMEOUT_MSG, parseTimeoutBody, type PaidState, charge, runPaid, timeoutAnswer, voiceBudget, whoIsAsking } from "@/lib/server/paywall";
import { pauseFor, resolvePace, resolveTone, speedFor, styleInstruction } from "@/lib/delivery";
import { resolveCadence, resolveSpeed } from "@/lib/voice/options";
import { isFilterRelaxed, isUnlimited, paywallEnabled } from "@/lib/credits";
import { currentUser } from "@/lib/server/accounts";
import { adultTierEnabled, isAdultTierUser } from "@/lib/adult/tier";
import { alertFailure } from "@/lib/server/alertFailure";
import { captureEvent } from "@/lib/server/telemetry";
import { forAttempt } from "@/lib/server/logger";
import { explicitVoiceRoute } from "@/lib/adult/explicitVoice";
import { classifyScript } from "@/lib/adult/outputGate";
import { BUILD, attemptReply, reply } from "@/lib/server/attemptHeaders";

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

/** Returns a loggable reason code for the adult-tier allowlist check. Never logs the email. */
function allowlistReason(session: { email?: string | null } | null | undefined): "flag_off" | "no_email" | "not_listed" | "listed" {
  if (!adultTierEnabled()) return "flag_off";
  if (!session?.email) return "no_email";
  return isAdultTierUser(session.email) ? "listed" : "not_listed";
}

// Records a script the person edited. Same guards as /api/manifest: the kill
// switch, the daily slots, and the spend ceiling. The text model vets the
// script but does not rewrite it. Nothing is stored.
// With PAYWALL_ENABLED=true it also needs sign-in and spends credits (config/credits.json, costs.rerecord);
// the credits are given back if no recording is made (#168).
export async function POST(req: Request) {
  return attemptReply(req, (attemptId) => runPaid((state) => handle(req, state, attemptId)));
}

async function handle(req: Request, state: PaidState, attemptId: string): Promise<Response> {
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
  const { lines } = parsed.value;
  let voice = resolveVoice(parsed.value.voiceId);
  const requestedVoice = voice;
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
  const relaxed = isFilterRelaxed(session);
  if (relaxed && session) console.info("[relaxed]", session.id);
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

  // Taken before the first paid call (the vet); given back below unless a recording is made.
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
    // The deadline already passed while the credit was being taken: give it back and stop.
    await charged.refund();
    return reply(attemptId, 504, { code: "timeout", error: TIMEOUT_MSG, creditReturned: true });
  }

  captureEvent("attempt_started", { route: "rerecord", attempt_id: attemptId, build });
  // Use the relaxed (adult) vet when the account is on either allowlist.
  // isAdult checks ADULT_TIER_EMAILS; relaxed checks RELAXED_FILTER_EMAILS or RELAXED_FILTER_IDS
  // (the ID path lets Apple private-relay accounts match without an email change).
  // Listener first name: prefer the name stored with the recording (from the client), fall back to
  // the signed-in profile name. Passed to the vet so the model does not flag it as a real-person
  // reference. Never logged — only the boolean presence is tracked.
  const listenerFirstName =
    parsed.value.listenerName ||
    session?.name?.split(/\s+/)[0]?.trim() ||
    undefined;
  const vet = await vetScript(key, lines, isAdult || relaxed, listenerFirstName);
  for (const call of vet.modelCalls) {
    await record({ route: "rerecord", kind: "vet", model: call.model, chars: lines.join(" ").length, estUsd: call.costUsd, ok: call.status === 200, attempt_id: attemptId });
  }
  // block_line_words: word count of the blocked line — diagnostic, never the text itself.
  const blockLineWords =
    vet.ok === false && vet.reason === "rejected" && vet.lineIndex !== null
      ? lines[vet.lineIndex]?.split(/\s+/).filter(Boolean).length ?? null
      : null;
  log.info("[vet_decision]", {
    route: "rerecord",
    tier_flag: adultTierEnabled(),
    allowlisted: isAdult || relaxed,
    reason: allowlistReason(session),
    relaxed,
    has_listener_name: !!listenerFirstName,
    verdict: vet.ok ? "yes" : "no",
    ...(vet.ok === false && vet.reason === "rejected" && vet.vetCode ? { block_code: vet.vetCode } : {}),
    // Log the 0-based line index and word count only — never the script text.
    ...(vet.ok === false && vet.reason === "rejected" && vet.lineIndex !== null ? { block_line: vet.lineIndex } : {}),
    ...(blockLineWords !== null ? { block_line_words: blockLineWords } : {}),
    ...(vet.ok === false && vet.reason !== "unavailable" ? { block_class: vet.reason } : {}),
  });
  if (!vet.ok) {
    // A rejection was a paid model call, so it keeps its slot: otherwise a
    // caller could loop rejected scripts past the daily limits. Only a check
    // that never answered gives the slot back.
    if (vet.reason === "unavailable") await slot?.release();
    await charged.refund();
    if (vet.reason === "rejected") {
      // 1-based line number for the user message; lineIndex is 0-based internally.
      const vetLine = vet.lineIndex !== null ? vet.lineIndex + 1 : null;
      const lineMsg = vetLine !== null ? ` Line ${vetLine} may be the issue — reword it and try again.` : "";
      const hint =
        isAdult || relaxed
          ? `This script has content that won't record even on the adult tier. Hard limits apply to all accounts: minors, real named people, non-consent, harm to others, and family roles. Remove any of those and try again.${lineMsg}`
          : `Sexual, violent, or harmful wording triggers this. To raise the chance it records: replace explicit body or desire language with general terms (warm, alive, connected); keep each line as a personal affirmation about your own feelings or goals; shorten the script if any lines are long. You can also hear the script now in your device's own voice.${lineMsg}`;
      return reply(attemptId, 422, {
        code: "not_recordable",
        error: "The script has content this service won't record in a synthetic voice.",
        hint,
        ...(vet.vetCode ? { vetCode: vet.vetCode } : {}),
        ...(vetLine !== null ? { vetLine } : {}),
      });
    }
    alertFailure("script_failed", { route: "rerecord", reason: "vet_unavailable", attempt_id: attemptId });
    return reply(attemptId, 503, { code: "vet_unavailable", error: "Recording is paused for a moment." });
  }
  // Output gate: keyword classifier catches content the vet model may have approved.
  // Scoped to adult-tier and relaxed-filter: standard-tier is already moderated by the
  // vet model, and broader keyword patterns (e.g. VIOLENCE_OUT) fire on common idioms
  // ("killing it at work") that the vet correctly allows.
  // Slot is intentionally kept — the vet call ran and its quota cost is real.
  if (isAdult || relaxed) {
    const outputGate = classifyScript(lines);
    if (outputGate.verdict === "refuse") {
      await charged.refund();
      const hint = `This script has content that won't record even on the adult tier. Hard limits apply to all accounts: minors, real named people, non-consent, harm to others, and family roles. Remove any of those and try again.`;
      return reply(attemptId, 422, { code: "not_recordable", error: "The script has content this service won't record in a synthetic voice.", hint });
    }
  }

  // A dedicated explicit route is available only to the adult-tier allowlist;
  // relaxed-filter access alone can never select it.
  const explicitRoute = explicitVoiceRoute({
    allowlistedAdult: isAdult,
    explicit: vet.explicit,
    providerId: LIMITS.adultExplicitTtsProvider,
    candidates: LIMITS.adultTtsCandidates,
  });
  if (isAdult && vet.explicit && !explicitRoute.voice) {
    // An allowlisted adult script that needs the dedicated route must never
    // fall through to a provider whose policy does not cover it.
    log.info("[voice_route]", { attempt_id: attemptId, route: "blocked_no_provider" });
    await charged.refund();
    // Do not release the slot: the vet call already ran and the quota cost is real.
    return reply(attemptId, 422, {
      code: "adult_voice_provider_unavailable",
      error: "Explicit scripts need an adult voice provider that is not set up yet.",
    });
  }
  if (explicitRoute.voice) {
    voice = { ...voice, ...explicitRoute.voice };
  }
  // For the dedicated adult route, look up the synthesis format from ALL_VOICES so the
  // candidate's PCM metadata is available even when it is picker-hidden (enabled: false).
  const synthFormat =
    explicitRoute.voiceRoute === "adult" ? ALL_VOICES.find((v) => v.id === voice.id)?.format : undefined;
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
  if (state.timedOut) return reply(attemptId, 504, { code: "timeout", error: TIMEOUT_MSG, creditReturned: true });
  // With the paywall on, the voice call also ends before the paywall's deadline (50 s); with it off the budget is the same 42 s as before.
  const voiceMs = voiceBudget(state, 42_000);
  if (voiceMs === null) {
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
            pauseMs: cadenceOpt ? cadenceOpt.pauseMs : pauseFor(DEFAULT_PACE, toneOpt),
          }),
    });

  let speech = await tryVoice(voice, voiceMs, synthFormat);

  // If the voice fails, try the default voice once before giving up.
  if (!speech.ok && explicitRoute.voiceRoute !== "adult" && voice.id !== DEFAULT_VOICE_ID && !state.timedOut) {
    await record({ route: "rerecord", kind: "speech", model: voice.model, voiceId: voice.id, requested_voice_id: requestedVoice.id, chars: speech.sentChars ?? text.length, estUsd: null, ok: false });
    console.warn("[voice_failed_retry_fallback]", JSON.stringify({ route: "rerecord", model: voice.model, voiceId: voice.id, status: speech.status }));
    const fallback = resolveVoice(DEFAULT_VOICE_ID);
    const leftMs = voiceBudget(state, 20_000);
    if (leftMs !== null) {
      speech = await tryVoice(fallback, leftMs);
      if (speech.ok) voice = fallback;
    }
  }

  if (!speech.ok) {
    // A failed recording may still have been billed in part (several requests
    // for a long script), so it is recorded, unpriced.
    await record({ route: "rerecord", kind: "speech", model: voice.model, voiceId: voice.id, requested_voice_id: requestedVoice.id, chars: speech.sentChars ?? text.length, estUsd: null, ok: false });
    console.warn("[voice_failed]", JSON.stringify({ route: "rerecord", model: voice.model, voiceId: voice.id, status: speech.status, message: speech.message }));
    alertFailure("voice_failed", { route: "rerecord", model: voice.model, voice: voice.id, status: speech.status, attempt_id: attemptId });
    await charged.refund();
    const wasCharged = charged.left !== null && charged.left !== "unlimited";
    const balanceAfterRefund =
      charged.left === "unlimited" ? "unlimited"
      : charged.left !== null ? String(Number(charged.left) + 1)
      : undefined;
    const rrFailRes = NextResponse.json({
      code: "voice_failed",
      error: "The voice had a problem recording.",
      hint: "Provider issues usually clear quickly — tap Try again. If it keeps failing, hear the script now in your device's own voice.",
      attemptId,
      supportCode: attemptId.replace(/-/g, "").slice(0, 8),
      ...(wasCharged ? { creditReturned: true } : {}),
      ...(balanceAfterRefund !== undefined ? { creditsBalance: balanceAfterRefund } : {}),
    }, { status: 502 });
    return rrFailRes;
  }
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
  });
  if (voice.id !== requestedVoice.id) {
    log.info("[voice_mismatch]", { route: "rerecord", requested: requestedVoice.id, used: voice.id });
  }
  // The recording is made: mark the spend delivered so it is never refunded by reconciliation.
  if (!state.timedOut) await charged.fulfil(); // a timed-out request was already refunded or left for reconciliation
  // Derive route attribution from the voice that actually produced the audio.
  // If the configured adult voice failed and the default fallback succeeded,
  // report "standard" so telemetry and the client agree with the actual provider.
  const effectiveVoiceRoute: "standard" | "adult" =
    explicitRoute.voiceRoute === "adult" && voice.id === explicitRoute.voice.id ? "adult" : "standard";
  const effectiveProvider = effectiveVoiceRoute === "adult" ? explicitRoute.provider : null;
  log.info("[voice_route]", { route: "rerecord", attempt_id: attemptId, voice_route: effectiveVoiceRoute, provider: effectiveProvider });
  captureEvent("attempt_done", { route: "rerecord", attempt_id: attemptId, ...(effectiveProvider ? { provider: effectiveProvider } : {}) });
  return new NextResponse(speech.audio, {
    headers: {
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
    },
  });
}
