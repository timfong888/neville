import { NextResponse } from "next/server";
import { apiKey } from "@/lib/server/openrouter";
import { LIMITS, generationEnabled, takeSlot, underCeiling } from "@/lib/server/limits";
import { synthesize } from "@/lib/server/tts";
import { type Script, writeScript, writeAdultScript } from "@/lib/server/writer";
import { writerFailure, type WriterFailure } from "@/lib/server/writerFailure";
import { voiceFailure } from "@/lib/server/voiceFailure";
import { findMinorAgeLine, scriptStatesMinorAge } from "@/lib/rerecord";
import { DEFAULT_REFRAIN, exactLines, wishSexualisesMinor, wishSexualisesMinorCategory } from "@/lib/prompt";
import { displayTitle, neutralScript, toYouStatement } from "@/lib/script";
import { formatScriptLines } from "@/lib/script/formatLines";
import { adultGate } from "@/lib/adult/gate";
import { FLOOR_GUIDANCE, floorCheck } from "@/lib/adult/floor";
import { isAdultTierUser } from "@/lib/adult/tier";
import { adultVoiceTurnedOff } from "@/lib/adult/voiceContract";
import { buildAdultVoiceChain } from "@/lib/adult/tts";
import { alertFailure } from "@/lib/server/alertFailure";
import { audioSeconds } from "@/lib/ledger";
import { estimateSpeech, record } from "@/lib/server/ledger";
import { forAttempt } from "@/lib/server/logger";
import { pauseFor, resolvePace, resolveTone, speedFor, styleInstruction, tonePause } from "@/lib/delivery";
import { PAUSE_DEFAULTS, segmentLines, segmentsToPausedLines, phraseStartsToLineStarts, phraseEndsToLineEnds } from "@/lib/speech/pauses";
import { ALL_VOICES, ENABLED_VOICES, resolveVoice, describeVoice } from "@/lib/voices";
import { resolveCadence, resolveSpeed, type SpeedOption, type CadenceOption } from "@/lib/voice/options";
import { TIMEOUT_MSG, parseTimeoutBody, type PaidState, charge, runPaid, timeoutAnswer, voiceBudget, whoIsAsking } from "@/lib/server/paywall";
import { isFilterRelaxed, isUnlimited, paywallEnabled } from "@/lib/credits";
import { currentUser } from "@/lib/server/accounts";
import { explicitVoiceRoute } from "@/lib/adult/explicitVoice";
import { BUILD, attemptReply, reply } from "@/lib/server/attemptHeaders";

export const dynamic = "force-dynamic";
// Fluid Compute's current Hobby ceiling is 300 s.  The application still has
// its own short paid-work deadline below; this protects a late platform kill.
export const maxDuration = 300;

/** The model chain is deliberately short so speech always gets its own turn. */
export const SCRIPT_BUDGET_MS = 10_000;
/** One primary voice and one fallback share this fixed window. */
export const VOICE_CHAIN_BUDGET_MS = 30_000;

function voiceAttemptBudget(deadline: number, attemptsLeft: number): number {
  return Math.max(1_000, Math.floor((deadline - Date.now()) / attemptsLeft));
}

/** Resolved speed and pauseMs for a recording, honouring the simpler create-flow chips when present. */
function resolvedSynthParams(
  pace: ReturnType<typeof resolvePace>,
  tone: ReturnType<typeof resolveTone>,
  speedOpt: SpeedOption | null,
  cadenceOpt: CadenceOption | null,
) {
  return {
    speed: speedOpt ? speedOpt.speed : speedFor(pace, tone),
    pauseMs: cadenceOpt ? cadenceOpt.pauseMs : pauseFor(pace, tone),
  };
}

// Only these models take a style instruction apart from the script. It is
// never part of the spoken text, so it cannot be read aloud.
const TAKES_STYLE = /^google\/gemini/;

function visitor(req: Request): string {
  // On Vercel these are set by the platform, not by the caller.
  return (
    req.headers.get("x-real-ip")?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

// The app's one paid path: a wish in, a script and its recording out.
// Nothing is stored. Guards are in lib/server/limits.ts. With PAYWALL_ENABLED=true it also needs
// sign-in and one credit per recording (lib/server/paywall.ts, #168); a credit is given back if
// the recording fails after it was taken.
export async function POST(req: Request) {
  return attemptReply(req, async (attemptId) => {
    const res = await runPaid((state) => handle(req, state, attemptId));
    return res.status === 504 ? reply(attemptId, 504, await parseTimeoutBody(res)) : res;
  });
}

async function handle(req: Request, state: PaidState, attemptId: string): Promise<Response> {
  // The platform allows longer work, but this route intentionally gives writing
  // and speech bounded, separate windows before ledger cleanup.
  const started = Date.now();
  const build = BUILD;
  const log = forAttempt(attemptId, build);
  if (!generationEnabled()) {
    return reply(attemptId, 503, { code: "off", error: "Recording is switched off." });
  }
  const key = apiKey();
  if (!key) return reply(attemptId, 503, { code: "off", error: "Recording is not set up here." });

  let body: { want?: unknown; name?: unknown; voiceId?: unknown; variant?: unknown; pace?: unknown; tone?: unknown; repeat?: unknown; speedStep?: unknown; cadenceStep?: unknown; scriptMode?: unknown };
  try {
    body = await req.json();
    if (!body || typeof body !== "object") throw new Error("not an object");
  } catch {
    return reply(attemptId, 400, { code: "bad_request", error: "Send JSON." });
  }
  const want = typeof body.want === "string" ? body.want.replace(/\s+/g, " ").trim() : "";
  const name = typeof body.name === "string" ? body.name.replace(/[^\p{L}\p{M}' -]/gu, "").trim().slice(0, 40) : "";
  const variant = Number.isSafeInteger(body.variant) ? Math.abs(body.variant as number) % 50 : 0;
  if (!want || want.length > LIMITS.maxWantChars) {
    return reply(attemptId, 400, { code: "bad_request", error: `Say what you want in 1 to ${LIMITS.maxWantChars} characters.` });
  }
  const minorAgeLine = findMinorAgeLine([want, name].filter(Boolean));
  if (minorAgeLine !== null) {
    const isNameField = !!name && minorAgeLine === 1;
    return reply(attemptId, 422, {
      code: "not_recordable",
      error: "This script mentions someone under 18.",
      hint: isNameField
        ? "The listener name has a stated age under 18. Remove it and try again."
        : "Your wish has a stated age under 18. Remove it and try again.",
    });
  }
  const wishRule = floorCheck([want], name);
  if (wishRule) {
    log.info("[floor_block]", { rule: wishRule, route: "manifest", stage: "input" });
    const error = `This wish did not pass our check. ${floorCheck([name]) === wishRule || !floorCheck([want]) ? "Listener name: " : ""}${FLOOR_GUIDANCE[wishRule]} No credit was used.`;
    return reply(attemptId, 422, { code: "content_policy", reason: error, error });
  }

  // The browser sends only an id. The model and voice come from the config.
  const voice = resolveVoice(typeof body.voiceId === "string" ? body.voiceId : null);
  // Pace and tone are preset ids too. Speed, pause and instruction come from lib/delivery.ts.
  const pace = resolvePace(body.pace);
  const tone = resolveTone(body.tone);
  // speedStep / cadenceStep are the simpler create-flow controls; when present they override pace/tone's computed values.
  const speedOpt = body.speedStep !== undefined ? resolveSpeed(body.speedStep) : null;
  const cadenceOpt = body.cadenceStep !== undefined ? resolveCadence(body.cadenceStep) : null;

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
  // The account's eligibility, unless this request says Adult voice is turned off.
  const isAdult = isAdultTierUser(session?.email ?? null) && !adultVoiceTurnedOff(req.headers);
  // Older installed clients cannot interpret a fixed delivered voice and would
  // automatically charge for a second take. Require an update before any debit.
  if (isAdult && req.headers.get("X-Neville-Voice-Contract") !== "fixed-v1") {
    return reply(attemptId, 426, { code: "client_update_required", error: "Update the app to create recordings with your account's fixed voice. No credit was used." });
  }
  const disclosedVoice = req.headers.get("X-Neville-Disclosed-Voice");
  const currentRoute = explicitVoiceRoute({
    allowlistedAdult: isAdult,
    providerId: LIMITS.adultExplicitTtsProvider,
    candidates: LIMITS.adultTtsCandidates,
  });
  const currentVoice = currentRoute.voice?.id ?? "standard";
  if (disclosedVoice !== null && disclosedVoice !== currentVoice) {
    return reply(attemptId, 409, {
      code: "voice_route_changed",
      error: `Your recording voice changed to ${currentRoute.voice ? describeVoice(currentRoute.voice.id).name : "your selected standard voice"}. Create again to accept this voice. No credit was used.`,
      voiceRoute: currentRoute.voice ? "adult" : "standard",
      fixedVoice: currentRoute.voice ? { id: currentRoute.voice.id, name: describeVoice(currentRoute.voice.id).name } : null,
    });
  }
  const tester = isUnlimited(session);
  if (tester && session) log.info("[tester]", { userId: session.id });
  const relaxed = isFilterRelaxed(session);
  if (relaxed && session) log.info("[relaxed]", { userId: session.id });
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

  // The last gate before anything is paid for: the guards above are the backstop, this is the account's quota.
  state.charging = true;
  const charged = await charge(who, "manifest", { attemptId }).finally(() => {
    state.charging = false;
  });
  if ("response" in charged) {
    await slot?.release();
    return charged.response;
  }
  const recordFailedWriter = async ({ costUsd, model }: { costUsd?: number | null; model?: string }) => {
    if (costUsd == null) return;
    // The provider billed the attempt, but it produced no recordable script.
    await record({ route: "manifest", kind: "script", source: "template", model: model ?? null, chars: 0, estUsd: costUsd, ok: false, attempt_id: attemptId });
  };
  const rejectWriter = async (failure: WriterFailure, alert: "script_failed" | "adult_models_unavailable", model?: string) => {
    const creditReturned = await charged.refund();
    if (failure.reason === "writer_refused") {
      log.event("attempt_failed", { route: "manifest", step: "script", reason: failure.reason });
    } else {
      alertFailure(alert, { route: "manifest", step: "script", reason: failure.reason, model: model ?? null, voice: voice.id, elapsedMs: Date.now() - started, attempt_id: attemptId });
    }
    return reply(attemptId, failure.status, {
      code: failure.code,
      reason: failure.reason,
      error: creditReturned ? `${failure.error} No credit was used.` : failure.error,
      creditReturned,
    });
  };
  state.charged = charged;
  if (state.timedOut) {
    // The deadline already passed while the credit was being taken: give it back and stop.
    await charged.refund();
    await slot?.release();
    alertFailure("manifest_timeout", { route: "manifest", reason: "timeout", model: voice.model, voice: voice.id, elapsedMs: Date.now() - started, attempt_id: attemptId });
    return reply(attemptId, 504, { code: "timeout", error: TIMEOUT_MSG, creditReturned: true });
  }

  // Hard-block gate: runs for every account, no off switch.
  // Pass the profile first name so the listener's own name is exempt from the real-person check.
  const gate = adultGate(want, name);
  if (!gate.allowed) {
    await charged.refund();
    await slot?.release();
    // Log reason code and class only — never log the wish text or the matched word.
    log.info("[adult_gate_block]", { reason: gate.reason, class: "adult_gate", route: "manifest" });
    return reply(attemptId, 422, { code: "content_policy", reason: gate.guidance, error: gate.guidance });
  }

  // Read scriptMode before the adult branch so exact mode can skip writeAdultScript.
  const isExact = body.scriptMode === "exact";

  // Adult-tier path: allowlisted users get the uncensored model.

  const metricsLogged = new Set<string>();
  const onMetric = (name: "starts_estimated" | "starts_low_confidence") => {
    if (!metricsLogged.has(name)) {
      metricsLogged.add(name);
      log.event(name, { route: "manifest" });
    }
  };

  // Script generation may use this window only. Speech has its own fixed window.
  let writeScriptTimeoutMs = SCRIPT_BUDGET_MS;

  if (isAdult) {
    let adultScript: Script | undefined;
    if (isExact) {
      // Exact mode: skip the adult model; use the user's translated lines directly.
      if (wishSexualisesMinor(want)) {
        log.event("script_withheld", { route: "manifest" });
        adultScript = { lines: neutralScript(name), source: "template", reason: "withheld", refrain: DEFAULT_REFRAIN };
      } else {
        const { lines, refrain } = exactLines(want, name);
        adultScript = { lines, source: "exact", refrain, title: displayTitle(toYouStatement(want)) };
      }
    } else {
      const scriptDeadline = Date.now() + SCRIPT_BUDGET_MS;
      const adultResult = await writeAdultScript({ key, want, name, variant, toneNote: tone.scriptNote, attemptId, timeoutMs: SCRIPT_BUDGET_MS });
      if (!adultResult.ok) {
        log.warn("[adult_script_refused]", { reason: adultResult.reason, category: adultResult.category ?? null, route: "manifest" });
        await recordFailedWriter(adultResult);
        if (adultResult.reason === "output_gate") {
          // The writer ran and was billed, so the daily slot stays counted.
          await charged.refund();
          return reply(attemptId, 422, { code: "content_policy", error: "The script did not pass the content check. Please try again." });
        }
        if (!adultResult.called) await slot?.release();
        const failure = writerFailure({ source: "template", reason: adultResult.reason, unfunded: adultResult.unfunded })!;
        return rejectWriter(failure.code === "writer_unavailable" ? { ...failure, code: "adult_writer_unavailable" } : failure, "adult_models_unavailable", adultResult.model);
      } else {
        adultScript = adultResult.script;
      }
    }
    if (adultScript !== undefined) {
    // Exact mode calls no writer. A model script was paid for, so from here its daily slot stays counted.
    let spent = adultScript.source === "model";
    const statesMinorAge = scriptStatesMinorAge([...adultScript.lines, ...(adultScript.refrain ? [adultScript.refrain] : [])]);
    const scriptRule = floorCheck([adultScript.title, adultScript.lines.join(" "), adultScript.refrain], name);
    const explicitRoute = explicitVoiceRoute({
      allowlistedAdult: true,
      providerId: LIMITS.adultExplicitTtsProvider,
      candidates: LIMITS.adultTtsCandidates,
    });
    if (adultScript.source === "model" || (adultScript.costUsd ?? 0) > 0) {
      const scriptChars = [...adultScript.lines, adultScript.refrain].join(" ").length;
      await record({ route: "manifest", kind: "script", source: adultScript.source, model: adultScript.model ?? null, chars: scriptChars, estUsd: adultScript.costUsd ?? null, attempt_id: attemptId });
    }
    if (statesMinorAge || scriptRule) {
      log.warn(statesMinorAge ? "[script_minor_age]" : "[floor_block]", { route: "manifest", stage: "script", ...(scriptRule ? { rule: scriptRule } : {}) });
      const creditReturned = await charged.refund();
      if (!spent) await slot?.release();
      return reply(attemptId, 422, { code: "content_policy", error: "The script did not pass the content check. Please try again.", creditReturned });
    }
    if (!explicitRoute.voice) {
      log.info("[voice_route]", { attempt_id: attemptId, route: "blocked_no_provider" });
      const creditReturned = await charged.refund();
      if (!spent) await slot?.release();
      return reply(attemptId, 422, {
        code: "adult_voice_provider_unavailable",
        error: "The adult voice provider is not set up yet.",
        ...(creditReturned ? { creditReturned } : {}),
      });
    }
    const routedVoice = { ...voice, ...explicitRoute.voice };
    const repeat = body.repeat === true && /^(?:heygen\/|google\/gemini)/.test(routedVoice.model);
    const lines = adultScript.source === "template" ? formatScriptLines(adultScript.lines.join("\n")) : adultScript.lines;
    const recorded = repeat ? [...lines, adultScript.refrain] : lines;
    const text = recorded.join("\n\n");
    const spoken = recorded.join(" ").length;
    log.info("[script_stage]", { stage: "script", source: adultScript.source, model: adultScript.model ?? null, chars: spoken, elapsedMs: Date.now() - started });
    if (state.timedOut) {
      // The outer runPaid deadline already responded; this return stops unnecessary TTS work.
      alertFailure("manifest_timeout", { route: "manifest", reason: "timeout", step: "script", model: adultScript.model ?? null, elapsedMs: Date.now() - started, attempt_id: attemptId });
      return reply(attemptId, 504, {
        code: "timeout",
        error: TIMEOUT_MSG,
        creditReturned: true,
      });
    }
    // Adult-tier TTS: try up to MAX_ADULT_TTS voices in fallback order.
    // The requested voice is first; config fallbacks follow if it refuses or errors.
    const MAX_ADULT_TTS = 3;
    const chain = buildAdultVoiceChain(
      { id: routedVoice.id, model: routedVoice.model, voice: routedVoice.voice, atomic: routedVoice.atomic },
      // The dedicated adult explicit route must not fall through to standard TTS fallbacks
      // when the configured provider fails — stay fail-closed on that gate.
      explicitRoute.voiceRoute === "adult" ? [] : LIMITS.adultTtsFallback,
      MAX_ADULT_TTS,
    );

    let speech: Awaited<ReturnType<typeof synthesize>> | undefined;
    let usedId = routedVoice.id;
    let usedModel = routedVoice.model;
    const voiceDeadline = Date.now() + (voiceBudget(state, VOICE_CHAIN_BUDGET_MS) ?? 0);

    for (let i = 0; i < chain.length; i++) {
      const c = chain[i];
      // Re-check ceiling before each attempt — a concurrent request may have consumed the allowance between iterations.
      const iterCeiling = await underCeiling(key);
      if (!iterCeiling.ok) {
        await charged.refund();
        if (!spent) await slot?.release();
        const { status, ...iterBody } = iterCeiling.refusal;
        return reply(attemptId, status, iterBody);
      }
      const ms = voiceBudget(state, voiceAttemptBudget(voiceDeadline, chain.length - i));
      if (ms === null) {
        alertFailure("manifest_timeout", { route: "manifest", reason: "timeout", step: "audio", model: c.model, voice: c.id, elapsedMs: Date.now() - started, attempt_id: attemptId });
        const timeoutRes = await timeoutAnswer(state);
        const timeoutBody = await parseTimeoutBody(timeoutRes);
        return reply(attemptId, 504, timeoutBody);
      }
      const { speed: synthSpeed, pauseMs: chosenPauseMs } = resolvedSynthParams(pace, tone, speedOpt, cadenceOpt);
      // A voice with no style instruction carries the tone in its pauses, chosen ones included (#928).
      const synthPauseMs = cadenceOpt && !TAKES_STYLE.test(c.model) ? tonePause(cadenceOpt.pauseMs, tone) : chosenPauseMs;
      const cFormat = ALL_VOICES.find((v) => v.id === c.id)?.format;
      const audioStart = Date.now();
      let s: Awaited<ReturnType<typeof synthesize>>;
      spent = true;
      try {
        s = await synthesize({ key, model: c.model, voice: c.voice, text, lines: recorded, tail: repeat ? 1 : 0, pauseMs: synthPauseMs, speed: synthSpeed, format: cFormat, instructions: TAKES_STYLE.test(c.model) ? styleInstruction(pace, tone) : undefined, compact: true, timeoutMs: ms, atomic: c.atomic, onMetric });
      } catch (e) {
        const name = e instanceof Error ? e.name : "unknown";
        log.warn("[audio_stage]", { stage: "audio", attempt: i + 1, model: c.model, voice: c.id, requested_voice_id: voice.id, outcome: name, ms: Date.now() - audioStart });
        s = { ok: false, status: 504, message: name };
      }
      log.info("[audio_stage]", { stage: "audio", attempt: i + 1, model: c.model, voice: c.id, requested_voice_id: voice.id, ok: s.ok, ms: Date.now() - audioStart, ...(!s.ok ? { status: s.status } : {}) });
      if (s.ok) {
        await record({ route: "manifest", kind: "speech", model: c.model, voiceId: c.id, requested_voice_id: voice.id, chars: s.sentChars, estUsd: await estimateSpeech(c.model, s.sentChars), attempt_id: attemptId, try: i + 1, audioSec: audioSeconds(s.audio, s.mime) });
      } else {
        await record({ route: "manifest", kind: "speech", model: c.model, voiceId: c.id, requested_voice_id: voice.id, chars: s.sentChars ?? spoken, estUsd: null, ok: false, attempt_id: attemptId, try: i + 1 });
      }
      speech = s;
      usedId = c.id;
      usedModel = c.model;
      if (s.ok || s.refused) break;
    }

    if (!speech?.ok) {
      log.warn("[voice_failed]", { route: "manifest", model: usedModel, voiceId: usedId, status: speech?.status, message: speech?.message });
      const refused = speech?.refused === true;
      const vf = voiceFailure(refused, speech?.status);
      if (refused) {
        log.event("attempt_failed", { route: "manifest", step: "voice", reason: vf.reason });
      } else {
        alertFailure("voice_failed", { route: "manifest", model: usedModel, voice: usedId, status: speech?.status, reason: vf.reason, elapsedMs: Date.now() - started, attempt_id: attemptId });
      }
      const creditReturned = await charged.refund();
      return reply(attemptId, vf.status, {
        code: vf.code,
        error: refused && creditReturned ? `${vf.error} No credit was used.` : vf.error,
        ...(refused ? { reason: vf.reason } : {}),
        ...(creditReturned ? { creditReturned: true } : {}),
      });
    }
    const usedVoice = resolveVoice(usedId);
    // Derive route attribution from the voice that actually produced the audio.
    // If the configured adult voice failed and a standard fallback succeeded,
    // report "standard" so the client and telemetry agree with the actual provider.
    const effectiveVoiceRoute: "standard" | "adult" =
      explicitRoute.voiceRoute === "adult" && usedId === routedVoice.id ? "adult" : "standard";
    const effectiveProvider = effectiveVoiceRoute === "adult" ? explicitRoute.provider : null;
    log.info("[voice_route]", { route: "manifest", attempt_id: attemptId, voice_route: effectiveVoiceRoute, provider: effectiveProvider });
    if (!state.timedOut) await charged.fulfil();
    // The adult path records whole lines (no phrase splitting), so the voice's timing is already one entry per line.
    const adultTimedCount = recorded.length - (speech.tailDropped && repeat ? 1 : 0);
    return new NextResponse(speech.audio, {
      headers: {
        "Content-Type": speech.mime, "Cache-Control": "no-store",
        "X-Attempt-Id": attemptId,
        ...(build ? { "X-Build": build } : {}),
        "X-Script": Buffer.from(JSON.stringify(lines), "utf8").toString("base64"),
        "X-Script-Source": adultScript.source,
        ...(adultScript.source === "exact" ? { "X-Script-Mode": "exact" } : {}),
        "X-Adult": "1",
        ...(adultScript.title ? { "X-Title": Buffer.from(adultScript.title, "utf8").toString("base64") } : {}),
        ...(repeat && !speech.tailDropped ? { "X-Refrain": Buffer.from(adultScript.refrain, "utf8").toString("base64") } : {}),
        ...(charged.left !== null ? { "X-Credits-Left": charged.left } : {}),
        "X-Voice-Id": usedId, "X-Requested-Voice-Id": voice.id, "X-Voice-Route": effectiveVoiceRoute, "X-Chars": String(text.length), "X-Pace": pace.id, "X-Tone": tone.id,
        ...(effectiveProvider ? { "X-Voice-Provider": effectiveProvider } : {}),
        "X-Speed-Applied": usedVoice.paceSupport === "ignores" ? "0" : speech.speedApplied ? "1" : "0",
        ...(speech.pauseMs ? { "X-Pause-Ms": String(speech.pauseMs) } : {}),
        ...(speech.starts?.length === adultTimedCount ? { "X-Line-Starts": JSON.stringify(speech.starts) } : {}),
        ...(speech.lineEnds?.length === adultTimedCount ? { "X-Line-Ends": JSON.stringify(speech.lineEnds) } : {}),
      },
    });
    } // end if (adultScript)
  } // end if (isAdult)

  log.info("[attempt_started]", { route: "manifest" });
  log.event("attempt_started", { route: "manifest" });
  let script: Script;
  if (isExact) {
    if (wishSexualisesMinor(want)) {
      log.event("script_withheld", { route: "manifest" });
      const category = wishSexualisesMinorCategory(want);
      script = { lines: neutralScript(name), source: "template", reason: "withheld", refrain: DEFAULT_REFRAIN, ...(category ? {} : {}) };
    } else {
      const { lines, refrain } = exactLines(want, name);
      script = { lines, source: "exact", refrain, title: displayTitle(toYouStatement(want)) };
    }
  } else {
    script = await writeScript({ key, want, name, variant, toneNote: tone.scriptNote, relaxed, attemptId, voiceId: voice.id, voiceModel: voice.model, timeoutMs: writeScriptTimeoutMs });
  }
  const failedWriter = writerFailure(script);
  if (failedWriter) {
    await recordFailedWriter(script);
    return rejectWriter(failedWriter, "script_failed", script.model);
  }
  const statesMinorAge = scriptStatesMinorAge([...script.lines, ...(script.refrain ? [script.refrain] : [])]);
  const scriptRule = floorCheck([script.title, script.lines.join(" "), script.refrain], name);
  if (script.source === "model") {
    log.event("script_ok", { route: "manifest", model: script.model, elapsedMs: Date.now() - started });
  }
  log.info("[script_stage]", { stage: "script", source: script.source, model: script.model ?? null, chars: script.lines.join(" ").length, elapsedMs: Date.now() - started });
  // Programming mode (#77): the refrain is recorded once, as one more line at
  // the end, and the app loops it. Only voices recorded as PCM with line starts
  // can be cut apart in the browser.
  const repeat = body.repeat === true && /^(?:heygen\/|google\/gemini)/.test(voice.model);
  // Reflowing model rows here would split dialogue after its quotes were removed.
  const lines = script.source === "template" ? formatScriptLines(script.lines.join("\n")) : script.lines;
  const recorded = repeat ? [...lines, script.refrain] : lines;
  // Split long sentences into natural-pause phrases and assign per-gap pause lengths.
  const tail = repeat ? 1 : 0;
  const segments = segmentLines(recorded, tail, undefined, script.source === "template" ? undefined : name);
  const { lines: pausedLines, pauseMsPerGap } = segmentsToPausedLines(segments);
  // A chosen pause replaces the gaps between lines; a break inside a line stays short (#935).
  const chosenMsPerGap = cadenceOpt
    ? segmentsToPausedLines(segments, { ...PAUSE_DEFAULTS, sentenceMs: cadenceOpt.pauseMs, refrainMs: cadenceOpt.pauseMs }).pauseMsPerGap
    : undefined;
  // A blank line between lines is the pause we can ask of voices whose audio
  // cannot be stitched; the others get real silence between lines.
  const text = pausedLines.join("\n\n");
  // Characters actually spoken, for the ledger: the blank lines between lines
  // are not sent when a voice is recorded line by line.
  const spoken = pausedLines.join(" ").length;
  // A template script after paid tries is recorded too: those tries were billed. Exact mode is free (no model).
  if (script.source === "model" || script.source === "template" && (script.costUsd ?? 0) > 0) {
    // The writer returns what OpenRouter billed for the script, tries that gave nothing included (#170).
    await record({ route: "manifest", kind: "script", source: script.source, model: script.model ?? null, chars: spoken, estUsd: script.costUsd ?? null, attempt_id: attemptId });
  }
  if (statesMinorAge || scriptRule) {
    log.warn(statesMinorAge ? "[script_minor_age]" : "[floor_block]", { route: "manifest", stage: "script", ...(scriptRule ? { rule: scriptRule } : {}) });
    const creditReturned = await charged.refund();
    // Exact mode calls no model, so nothing was paid for and the daily slot is given back.
    if (isExact) await slot?.release();
    return reply(attemptId, 422, { code: "content_policy", error: "The script did not pass the content check. Please try again.", creditReturned });
  }
  // The deadline passed while the script was being written: do not start the voice, the credit is already refunded.
  // The outer runPaid deadline already responded; this return is unreachable by the client but stops unnecessary
  // TTS work from continuing in the background.
  if (state.timedOut) {
    alertFailure("manifest_timeout", { route: "manifest", reason: "timeout", step: "script", model: script.model ?? voice.model, voice: voice.id, elapsedMs: Date.now() - started, attempt_id: attemptId });
    return reply(attemptId, 504, {
      code: "timeout",
      error: TIMEOUT_MSG,
      creditReturned: true,
    });
  }
  // Speech has a fixed 30-second reservation, independent of the writer's
  // speed. The paywall can shorten it only to avoid a late billed completion.
  const voiceMs = voiceBudget(state, VOICE_CHAIN_BUDGET_MS);
  if (voiceMs === null) {
    alertFailure("manifest_timeout", { route: "manifest", reason: "timeout", step: "audio", model: script.model ?? voice.model, voice: voice.id, elapsedMs: Date.now() - started, attempt_id: attemptId });
    const timeoutRes = await timeoutAnswer(state);
    const timeoutBody = await parseTimeoutBody(timeoutRes);
    return reply(attemptId, 504, timeoutBody);
  }

  // Try the primary voice, then one fallback from standardTtsFallback if it fails or throws.
  // standardTtsFallback is a separate list so a reordered adultTtsFallback can never voice a standard account.
  const audioFallbacks = (LIMITS.standardTtsFallback ?? []).slice(0, 1);
  const voiceChain = [
    { id: voice.id, model: voice.model, voice: voice.voice, atomic: voice.atomic === true },
    ...audioFallbacks,
  ];
  let speech: Awaited<ReturnType<typeof synthesize>> | undefined;
  let usedVoiceId = voice.id;
  const voiceDeadline = Date.now() + voiceMs;

  for (let vi = 0; vi < voiceChain.length; vi++) {
    const vc = voiceChain[vi];
    // Divide the reservation over the remaining provider attempts. A primary
    // that hangs cannot consume the fallback's share.
    const paywallCap = voiceBudget(state, voiceAttemptBudget(voiceDeadline, voiceChain.length - vi));
    if (paywallCap === null) break;
    const { speed: vcSpeed, pauseMs: vcPauseMs } = resolvedSynthParams(pace, tone, speedOpt, cadenceOpt);
    const vcFormat = ALL_VOICES.find((v) => v.id === vc.id)?.format;
    const audioStart = Date.now();
    let s: Awaited<ReturnType<typeof synthesize>>;
    try {
      s = await synthesize({
        key,
        model: vc.model,
        voice: vc.voice,
        text,
        lines: pausedLines,
        // The refrain follows the closing with no pause, and its length does not
        // shorten the pauses between the script's lines.
        tail,
        pauseMs: vcPauseMs,
        pauseMsPerGap,
        stitchPauseMsPerGap: chosenMsPerGap,
        speed: vcSpeed,
        format: vcFormat,
        instructions: TAKES_STYLE.test(vc.model) ? styleInstruction(pace, tone) : undefined,
        compact: true,
        timeoutMs: paywallCap,
        atomic: vc.atomic,
        onMetric,
      });
    } catch (e) {
      const name = e instanceof Error ? e.name : "unknown";
      log.warn("[audio_stage]", { stage: "audio", attempt: vi + 1, model: vc.model, voice: vc.id, requested_voice_id: voice.id, outcome: name, ms: Date.now() - audioStart });
      s = { ok: false, status: 504, message: name };
    }
    log.info("[audio_stage]", { stage: "audio", attempt: vi + 1, model: vc.model, voice: vc.id, requested_voice_id: voice.id, ok: s.ok, ms: Date.now() - audioStart, ...(!s.ok ? { status: s.status } : {}) });
    if (s.ok) {
      await record({ route: "manifest", kind: "speech", model: vc.model, voiceId: vc.id, requested_voice_id: voice.id, chars: s.sentChars, estUsd: await estimateSpeech(vc.model, s.sentChars), attempt_id: attemptId, try: vi + 1, audioSec: audioSeconds(s.audio, s.mime) });
    } else {
      await record({ route: "manifest", kind: "speech", model: vc.model, voiceId: vc.id, requested_voice_id: voice.id, chars: s.sentChars ?? spoken, estUsd: null, ok: false, attempt_id: attemptId, try: vi + 1 });
    }
    speech = s;
    usedVoiceId = vc.id;
    if (s.ok || s.refused) break;
  }

  if (!speech?.ok) {
    // A failed recording may still have been billed in part (several requests
    // for a long script), so it is recorded, unpriced.
    // The upstream reason, so a failure can be read from the log (#73). Never the key.
    log.warn("[voice_failed]", { route: "manifest", model: voice.model, voiceId: voice.id, status: speech?.status, message: speech?.message });
    const refused = speech?.refused === true;
    const vf = voiceFailure(refused, speech?.status);
    if (refused) {
      log.event("attempt_failed", { route: "manifest", step: "voice", reason: vf.reason });
    } else {
      alertFailure("voice_failed", { route: "manifest", model: voice.model, voice: voice.id, status: speech?.status, reason: vf.reason, elapsedMs: Date.now() - started, attempt_id: attemptId });
    }
    const creditReturned = await charged.refund();
    return reply(attemptId, vf.status, {
      code: vf.code,
      error: refused && creditReturned ? `${vf.error} No credit was used.` : vf.error,
      ...(creditReturned ? { creditReturned } : {}),
      // A provider refusal takes priority over any reason the template was used.
      reason: refused ? vf.reason : script.source === "template" ? script.reason : undefined,
    });
  }

  log.event("voice_ok", { route: "manifest", model: voice.model, elapsedMs: Date.now() - started });
  if (usedVoiceId !== voice.id) {
    log.event("voice_mismatch", { route: "manifest", requested: voice.id, used: usedVoiceId });
  }
  // The recording is made: mark the spend delivered so it is never refunded by reconciliation.
  if (!state.timedOut) await charged.fulfil(); // a timed-out request was already refunded or left for reconciliation
  log.event("attempt_done", { route: "manifest", elapsedMs: Date.now() - started });
  const usedVoice = resolveVoice(usedVoiceId);
  // A dropped refrain has no timing, so only the script's segments are mapped.
  const timedSegments = speech.tailDropped ? segments.slice(0, segments.length - tail) : segments;
  return new NextResponse(speech.audio, {
    headers: {
      "Content-Type": speech.mime,
      "Cache-Control": "no-store",
      "X-Attempt-Id": attemptId,
      ...(build ? { "X-Build": build } : {}),
      "X-Script": Buffer.from(JSON.stringify(lines), "utf8").toString("base64"),
      "X-Script-Source": script.source,
      ...(script.source === "template" && script.reason ? { "X-Script-Reason": script.reason } : {}),
      ...(script.source === "exact" ? { "X-Script-Mode": "exact" } : {}),
      ...(script.title ? { "X-Title": Buffer.from(script.title, "utf8").toString("base64") } : {}),
      ...(script.term ? { "X-Script-Term": script.term } : {}),
      // When set, the last line start belongs to this refrain, recorded after the script.
      ...(repeat && !speech.tailDropped ? { "X-Refrain": Buffer.from(script.refrain, "utf8").toString("base64") } : {}),
      // Repetition was asked for, but this voice's audio cannot be cut apart to
      // loop ("unsupported"), or this take's refrain could not be cut cleanly
      // and was left out ("skipped").
      ...(body.repeat === true && !repeat ? { "X-Repeat": "unsupported" } : {}),
      ...(repeat && speech.tailDropped ? { "X-Repeat": "skipped" } : {}),
      ...(charged.left !== null ? { "X-Credits-Left": charged.left } : {}),
      "X-Voice-Id": usedVoiceId,
      "X-Requested-Voice-Id": voice.id,
      "X-Chars": String(text.length),
      "X-Pace": pace.id,
      "X-Tone": tone.id,
      // Whether the model took the speed we sent, and the pause used between lines.
      "X-Speed-Applied": usedVoice.paceSupport === "ignores" ? "0" : speech.speedApplied ? "1" : "0",
      ...(speech.pauseMs ? { "X-Pause-Ms": String(speech.pauseMs) } : {}),
      ...(timedSegments.length > 0 && speech.starts?.length === timedSegments.length && timedSegments[timedSegments.length - 1]?.pauseAfter !== "phrase" ? { "X-Line-Starts": JSON.stringify(phraseStartsToLineStarts(speech.starts, timedSegments)) } : {}),
      ...(timedSegments.length > 0 && speech.lineEnds?.length === timedSegments.length && timedSegments[timedSegments.length - 1]?.pauseAfter !== "phrase" ? { "X-Line-Ends": JSON.stringify(phraseEndsToLineEnds(speech.lineEnds, timedSegments)) } : {}),
    },
  });
}
