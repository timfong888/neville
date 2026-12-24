import { NextResponse } from "next/server";
import { apiKey } from "@/lib/server/openrouter";
import { LIMITS, generationEnabled, takeSlot, underCeiling } from "@/lib/server/limits";
import { synthesize } from "@/lib/server/tts";
import { type Script, writeScript, writeAdultScript } from "@/lib/server/writer";
import { DEFAULT_REFRAIN, addNameToExactLines, exactLines, splitPhraseLines, wishSexualisesMinor, wishSexualisesMinorCategory } from "@/lib/prompt";
import { translateWish, TRANSLATE_MODEL } from "@/lib/translate";
import { displayTitle, neutralScript, toYouStatement } from "@/lib/script";
import { adultGate } from "@/lib/adult/gate";
import { classifyScript } from "@/lib/adult/outputGate";
import { isAdultTierUser } from "@/lib/adult/tier";
import { buildAdultVoiceChain } from "@/lib/adult/tts";
import { alertFailure } from "@/lib/server/alertFailure";
import { estimateSpeech, record } from "@/lib/server/ledger";
import { forAttempt } from "@/lib/server/logger";
import { pauseFor, resolvePace, resolveTone, speedFor, styleInstruction } from "@/lib/delivery";
import { segmentLines, segmentsToPausedLines, phraseStartsToLineStarts, phraseEndsToLineEnds } from "@/lib/speech/pauses";
import { ALL_VOICES, ENABLED_VOICES, resolveVoice } from "@/lib/voices";
import { resolveCadence, resolveSpeed, type SpeedOption, type CadenceOption } from "@/lib/voice/options";
import { TIMEOUT_MSG, parseTimeoutBody, type PaidState, charge, runPaid, timeoutAnswer, voiceBudget, whoIsAsking } from "@/lib/server/paywall";
import { isFilterRelaxed, isUnlimited, paywallEnabled } from "@/lib/credits";
import { currentUser } from "@/lib/server/accounts";
import { vetScript, type Vet } from "@/lib/server/vet";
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
    const ctx: { lines?: string[] } = {};
    const res = await runPaid((state) => handle(req, state, attemptId, ctx));
    if (res.status === 504 && ctx.lines?.length && !res.headers.has("X-Script")) {
      try {
        const body = await res.clone().json() as Record<string, unknown>;
        if (!body.lines) return reply(attemptId, 504, { ...body, lines: ctx.lines });
      } catch { /* body not JSON — return as-is */ }
    }
    return res;
  });
}

async function handle(req: Request, state: PaidState, attemptId: string, ctx?: { lines?: string[] }): Promise<Response> {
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
  state.charged = charged;
  if (state.timedOut) {
    // The deadline already passed while the credit was being taken: give it back and stop.
    await charged.refund();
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
  const isAdult = isAdultTierUser(session?.email ?? null);

  const metricsLogged = new Set<string>();
  const onMetric = (name: "starts_estimated" | "starts_low_confidence") => {
    if (!metricsLogged.has(name)) {
      metricsLogged.add(name);
      log.event(name, { route: "manifest" });
    }
  };

  // Script generation may use this window only. Speech has its own fixed window.
  let writeScriptTimeoutMs = SCRIPT_BUDGET_MS;
  let exactWasTranslated = false;
  let exactVet: Vet | undefined;

  async function buildExactScript(w: string, n: string): Promise<Script> {
    try {
      const translated = await translateWish(w, { key: key ?? "", timeoutMs: writeScriptTimeoutMs });
      const phraseLines = splitPhraseLines(translated.lines);
      const withName = n ? addNameToExactLines(phraseLines, n) : phraseLines;
      // Refrain from whole sentences (pre-split, no name) so it loops cleanly — mirrors exactLines()
      let refrain = translated.lines[0] ?? "";
      for (const s of translated.lines) if (s.length > refrain.length) refrain = s;
      if (!/[.!?]$/.test(refrain)) refrain = `${refrain}.`;
      if (translated.source === "model") {
        exactWasTranslated = true;
        const translateChars = translated.lines.join(" ").length;
        try {
          await record({ route: "manifest", kind: "script", source: "exact", model: TRANSLATE_MODEL, chars: translateChars, estUsd: null, attempt_id: attemptId });
        } catch (ledgerErr) {
          log.event("translate_ledger_failed", { error: String(ledgerErr) });
        }
      }
      return { lines: withName, source: "exact", refrain, title: translated.title ?? displayTitle(toYouStatement(w)) };
    } catch (err) {
      log.event("translate_wish_fallback", { error: String(err) });
      const { lines, refrain } = exactLines(w, n);
      return { lines, source: "exact", refrain, title: displayTitle(toYouStatement(w)) };
    }
  }

  const translationKey = key;
  const translationCharge = charged;

  // Model translation is generated text, not trusted user input. Check everything
  // that can be spoken, including the optional refrain, before either voice path.
  async function vetExactTranslation(script: Script): Promise<Response | null> {
    if (!exactWasTranslated) return null;
    const spoken = [...script.lines, script.refrain];
    const outputGate = adultGate(spoken.join(" "), name);
    if (!outputGate.allowed) {
      log.info("[adult_gate_block]", { reason: outputGate.reason, class: "adult_gate", route: "manifest" });
      try { await translationCharge.refund(); } finally { await slot?.release(); }
      return reply(attemptId, 422, { code: "content_policy", reason: outputGate.guidance, error: outputGate.guidance });
    }
    if (classifyScript(spoken).verdict === "refuse") {
      try { await translationCharge.refund(); } finally { await slot?.release(); }
      return reply(attemptId, 422, { code: "content_policy", error: "The script did not pass the content check. Please try again." });
    }
    exactVet = await vetScript(translationKey, spoken, true, name || undefined);
    for (const call of exactVet.modelCalls) {
      await record({ route: "manifest", kind: "vet", model: call.model, chars: spoken.join(" ").length, estUsd: call.costUsd, ok: call.status === 200, attempt_id: attemptId });
    }
    if (!exactVet.ok) {
      try { await translationCharge.refund(); } finally { await slot?.release(); }
      return reply(attemptId, 422, { code: "content_policy", error: "The script did not pass the content check. Please try again." });
    }
    return null;
  }

  if (isAdult) {
    let adultScript: Script | undefined;
    if (isExact) {
      // Exact mode: skip the adult model; use the user's translated lines directly.
      if (wishSexualisesMinor(want)) {
        log.event("script_withheld", { route: "manifest" });
        adultScript = { lines: neutralScript(name), source: "template", reason: "withheld", refrain: DEFAULT_REFRAIN };
      } else {
        adultScript = await buildExactScript(want, name);
      }
    } else {
      const scriptDeadline = Date.now() + SCRIPT_BUDGET_MS;
      const adultResult = await writeAdultScript({ key, want, name, variant, attemptId, timeoutMs: SCRIPT_BUDGET_MS });
      if (!adultResult.ok) {
        log.warn("[adult_script_refused]", { reason: adultResult.reason, category: adultResult.category ?? null, route: "manifest" });
        if (adultResult.reason === "output_gate") {
          try { await charged.refund(); } finally { await slot?.release(); }
          return reply(attemptId, 422, { code: "content_policy", error: "The script did not pass the content check. Please try again." });
        }
        // no_model: every adult writer model failed — return error, never a generic script (#337, #323).
        try { await charged.refund(); } finally { await slot?.release(); }
        alertFailure("adult_models_unavailable", { route: "manifest", reason: adultResult.reason, elapsedMs: Date.now() - started, attempt_id: attemptId });
        return reply(attemptId, 503, { code: "adult_writer_unavailable", error: "All adult writer models are unavailable right now. Please try again." });
      } else {
        adultScript = adultResult.script;
        if (ctx && adultScript.source === "model") ctx.lines = adultScript.lines;
      }
    }
    if (adultScript !== undefined) {
      const exactRefusal = await vetExactTranslation(adultScript);
      if (exactRefusal) return exactRefusal;
      // Set scriptLines before the first await so the outer runPaid deadline carries the
      // script even if it fires during vetScript or a subsequent record() call.
      if (adultScript.source === "model") state.scriptLines = adultScript.lines;
      // X-Adult marks this response as adult-tier. No client reads it yet to suppress
      // share/gallery — the server-side share vet is the enforcement path. A client-side
      // hide of share/gallery controls is a later change once the adult tier opens wider.
      // The adult writer has already applied its hard output gate. This vet call
      // only obtains the explicit marker for voice routing; an unavailable or
      // conservative classification must not change a generated script's path.
      const vetStart = Date.now();
      const scriptVet = exactVet ?? await vetScript(key, adultScript.lines, true, name || undefined);
      log.info("[vet_stage]", { stage: "vet", attempt_id: attemptId, model: "model" in scriptVet ? scriptVet.model : null, ok: scriptVet.ok, explicit: scriptVet.ok ? scriptVet.explicit : null, ms: Date.now() - vetStart });
      if (!exactVet) {
        for (const call of scriptVet.modelCalls) {
          await record({ route: "manifest", kind: "vet", model: call.model, chars: adultScript.lines.join(" ").length, estUsd: call.costUsd, ok: call.status === 200, attempt_id: attemptId });
        }
      }
      const explicitRoute = explicitVoiceRoute({
        allowlistedAdult: true,
        explicit: scriptVet.ok && scriptVet.explicit,
        providerId: LIMITS.adultExplicitTtsProvider,
        candidates: LIMITS.adultTtsCandidates,
      });
      if (adultScript.source === "model" || (adultScript.costUsd ?? 0) > 0) {
        const scriptChars = [...adultScript.lines, adultScript.refrain].join(" ").length;
        await record({ route: "manifest", kind: "script", source: adultScript.source, model: adultScript.model ?? null, chars: scriptChars, estUsd: adultScript.costUsd ?? null, attempt_id: attemptId });
      }
      if (scriptVet.ok && scriptVet.explicit && !explicitRoute.voice) {
        // Do not send flagged material to the normal voice chain while no
        // approved adult provider is configured. The vet call is refundable.
        log.info("[voice_route]", { attempt_id: attemptId, route: "blocked_no_provider" });
        await charged.refund();
        // Do not release the slot: the vet call already ran and the quota cost is real.
        return reply(attemptId, 422, {
          code: "adult_voice_provider_unavailable",
          error: "Explicit scripts need an adult voice provider that is not set up yet.",
        });
      }
      const routedVoice = explicitRoute.voice ? { ...voice, ...explicitRoute.voice } : voice;
      const repeat = body.repeat === true && /^(?:heygen\/|google\/gemini)/.test(routedVoice.model);
      const recorded = repeat ? [...adultScript.lines, adultScript.refrain] : adultScript.lines;
      const text = recorded.join("\n\n");
      const spoken = recorded.join(" ").length;
      log.info("[script_stage]", { stage: "script", source: adultScript.source, model: adultScript.model ?? null, chars: spoken, elapsedMs: Date.now() - started });
      if (state.timedOut) {
        // The outer runPaid deadline already responded; this return is unreachable by the client but
        // stops unnecessary TTS work from continuing in the background.
        alertFailure("manifest_timeout", { route: "manifest", reason: "timeout", step: "script", model: adultScript.model ?? null, elapsedMs: Date.now() - started, attempt_id: attemptId });
        return reply(attemptId, 504, {
          code: "timeout",
          error: TIMEOUT_MSG,
          creditReturned: true,
          ...(adultScript.source === "model" ? { lines: adultScript.lines } : {}),
        });
      }
      // Adult-tier TTS: try up to MAX_ADULT_TTS voices in fallback order.
      // The requested voice is first; config fallbacks follow if it refuses or errors.
      const MAX_ADULT_TTS = 3;
      const chain = buildAdultVoiceChain(
        { id: routedVoice.id, model: routedVoice.model, voice: routedVoice.voice, atomic: routedVoice.atomic },
        // The dedicated route is policy-isolated: never send its input to an
        // ordinary fallback provider after the dedicated provider fails.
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
          await slot?.release();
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
        const { speed: synthSpeed, pauseMs: synthPauseMs } = resolvedSynthParams(pace, tone, speedOpt, cadenceOpt);
        const cFormat = ALL_VOICES.find((v) => v.id === c.id)?.format;
        const audioStart = Date.now();
        let s: Awaited<ReturnType<typeof synthesize>>;
        try {
          s = await synthesize({ key, model: c.model, voice: c.voice, text, lines: recorded, tail: repeat ? 1 : 0, pauseMs: synthPauseMs, speed: synthSpeed, format: cFormat, instructions: TAKES_STYLE.test(c.model) ? styleInstruction(pace, tone) : undefined, compact: true, timeoutMs: ms, atomic: c.atomic, onMetric });
        } catch (e) {
          const name = e instanceof Error ? e.name : "unknown";
          log.warn("[audio_stage]", { stage: "audio", attempt: i + 1, model: c.model, voice: c.id, requested_voice_id: voice.id, outcome: name, ms: Date.now() - audioStart });
          s = { ok: false, status: 504, message: name };
        }
        log.info("[audio_stage]", { stage: "audio", attempt: i + 1, model: c.model, voice: c.id, requested_voice_id: voice.id, ok: s.ok, ms: Date.now() - audioStart, ...(!s.ok ? { status: s.status } : {}) });
        if (s.ok) {
          await record({ route: "manifest", kind: "speech", model: c.model, voiceId: c.id, requested_voice_id: voice.id, chars: s.sentChars, estUsd: await estimateSpeech(c.model, s.sentChars), attempt_id: attemptId });
        } else {
          await record({ route: "manifest", kind: "speech", model: c.model, voiceId: c.id, requested_voice_id: voice.id, chars: s.sentChars ?? spoken, estUsd: null, ok: false, attempt_id: attemptId });
        }
        speech = s;
        usedId = c.id;
        usedModel = c.model;
        if (s.ok) break;
      }
  
      if (!speech?.ok) {
        log.warn("[voice_failed]", { route: "manifest", model: usedModel, voiceId: usedId, status: speech?.status, message: speech?.message });
        alertFailure("voice_failed", { route: "manifest", model: usedModel, voice: usedId, status: speech?.status, elapsedMs: Date.now() - started, attempt_id: attemptId });
        await charged.refund();
        return reply(attemptId, 502, { code: "voice_failed", error: "The voice could not be recorded just now.", ...(adultScript.source === "model" ? { lines: adultScript.lines } : {}) });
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
      const adultTail = repeat ? 1 : 0;
      // The adult path records whole lines (no phrase splitting), so the voice's
      // timing is already one entry per line.
      const adultTimedCount = recorded.length - (speech.tailDropped ? adultTail : 0);
      return new NextResponse(speech.audio, {
        headers: {
          "Content-Type": speech.mime, "Cache-Control": "no-store",
          "X-Attempt-Id": attemptId,
          ...(build ? { "X-Build": build } : {}),
          "X-Script": Buffer.from(JSON.stringify(adultScript.lines), "utf8").toString("base64"),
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
      script = await buildExactScript(want, name);
    }
  } else {
    script = await writeScript({ key, want, name, variant, toneNote: tone.scriptNote, relaxed, attemptId, voiceId: voice.id, voiceModel: voice.model, timeoutMs: writeScriptTimeoutMs });
  }
  const exactRefusal = await vetExactTranslation(script);
  if (exactRefusal) return exactRefusal;
  if (script.source === "model") {
    if (ctx) ctx.lines = script.lines;
    log.event("script_ok", { route: "manifest", model: script.model, elapsedMs: Date.now() - started });
  }
  log.info("[script_stage]", { stage: "script", source: script.source, model: script.model ?? null, chars: script.lines.join(" ").length, elapsedMs: Date.now() - started });
  // Programming mode (#77): the refrain is recorded once, as one more line at
  // the end, and the app loops it. Only voices recorded as PCM with line starts
  // can be cut apart in the browser.
  const repeat = body.repeat === true && /^(?:heygen\/|google\/gemini)/.test(voice.model);
  const recorded = repeat ? [...script.lines, script.refrain] : script.lines;
  // Split long sentences into natural-pause phrases and assign per-gap pause lengths.
  const tail = repeat ? 1 : 0;
  const segments = segmentLines(recorded, tail);
  const { lines: pausedLines, pauseMsPerGap } = segmentsToPausedLines(segments);
  // A blank line between lines is the pause we can ask of voices whose audio
  // cannot be stitched; the others get real silence between lines.
  const text = pausedLines.join("\n\n");
  // Characters actually spoken, for the ledger: the blank lines between lines
  // are not sent when a voice is recorded line by line.
  const spoken = pausedLines.join(" ").length;
  // Set scriptLines before the first await so the outer runPaid deadline carries the
  // script even if it fires during record() (#281 F4).
  if (script.source === "model") state.scriptLines = script.lines;
  // A template script after paid tries is recorded too: those tries were billed. Exact mode is free (no model).
  if (script.source === "model" || script.source === "template" && (script.costUsd ?? 0) > 0) {
    // The writer returns what OpenRouter billed for the script, tries that gave nothing included (#170).
    await record({ route: "manifest", kind: "script", source: script.source, model: script.model ?? null, chars: spoken, estUsd: script.costUsd ?? null, attempt_id: attemptId });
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
      ...(script.source === "model" ? { lines: script.lines } : {}),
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
      await record({ route: "manifest", kind: "speech", model: vc.model, voiceId: vc.id, requested_voice_id: voice.id, chars: s.sentChars, estUsd: await estimateSpeech(vc.model, s.sentChars), attempt_id: attemptId });
    } else {
      await record({ route: "manifest", kind: "speech", model: vc.model, voiceId: vc.id, requested_voice_id: voice.id, chars: s.sentChars ?? spoken, estUsd: null, ok: false, attempt_id: attemptId });
    }
    speech = s;
    usedVoiceId = vc.id;
    if (s.ok) break;
  }

  if (!speech?.ok) {
    // A failed recording may still have been billed in part (several requests
    // for a long script), so it is recorded, unpriced.
    // The upstream reason, so a failure can be read from the log (#73). Never the key.
    log.warn("[voice_failed]", { route: "manifest", model: voice.model, voiceId: voice.id, status: speech?.status, message: speech?.message });
    alertFailure("voice_failed", { route: "manifest", model: voice.model, voice: voice.id, status: speech?.status, elapsedMs: Date.now() - started, attempt_id: attemptId });
    await charged.refund();
    return reply(attemptId, 502, {
      code: "voice_failed",
      error: "The voice could not be recorded just now.",
      // The model's script was already written and vetted: the device voice
      // reads it instead of the general one. A template script is not sent.
      ...(script.source === "model" ? { lines: script.lines } : {}),
      // Why the template was used, when it was: the client can show a reason-specific note.
      ...(script.source === "template" && script.reason ? { reason: script.reason } : {}),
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
      "X-Script": Buffer.from(JSON.stringify(script.lines), "utf8").toString("base64"),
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
