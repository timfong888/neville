"use client";

import { useEffect, useRef, useState } from "react";
import { type Manifestation, type StoredAudio, type VariationDuration, VARIATION_DURATIONS, MAX_FOCUS, deepenSourceText, deepenHasScript, deepenTooLongNote, defaultFocus, normaliseFocus } from "@/lib/library/model";
import { type LibraryStore } from "@/lib/library/store";

import { describeVoice, resolveVoice } from "@/lib/voices";
import { readStarts, readEnds } from "@/lib/api/client";
import { CURATED_VOICE_IDS } from "@/lib/voice/options";
import { DEFAULT_TONE_ID, type ToneId } from "@/lib/delivery";
import { readToneChoice } from "@/lib/deliveryStore";
import { TonePicker } from "./TonePicker";

/** The account library's errors are the server's own words (storage full, recording gone); a device store's are not for people. */
function saveFailure(e: unknown, kind: "device" | "account"): string {
  const said = kind === "account" && e instanceof Error && e.message.trim();
  return said ? `${said} Try again, or Cancel to let this recording go.` : "Could not save the recording. Please try again.";
}

/**
 * Self-contained Deepen button + form for the recording detail screen.
 * Pass key={m.id} when the parent may display different recordings so the
 * component resets its defaults when the recording changes.
 * Portable into the unified recording screen (issue 329) without rework.
 */
export function DeepenPanel({
  m,
  store,
  disabled = false,
  onDone,
}: {
  m: Manifestation;
  store: LibraryStore;
  disabled?: boolean;
  onDone?: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [voiceId, setVoiceId] = useState(m.voiceId || "");
  const [duration, setDuration] = useState<VariationDuration>(5);
  const [focus, setFocus] = useState(defaultFocus(m.title));
  const [tone, setTone] = useState<ToneId>(m.tone ?? DEFAULT_TONE_ID);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [pendingState, setPendingState] = useState(false);
  const [dupeUsed, setDupeUsed] = useState(false);
  const [fallbackNotice, setFallbackNotice] = useState(false);
  const errorRef = useRef<HTMLDivElement>(null);
  // If the API call succeeds but saveManifestation fails, cache the result here
  // so retry reuses the audio instead of making a new generation (and charge).
  const pendingRef = useRef<{ variation: Manifestation; audio: Blob | StoredAudio; fallbackUsed: boolean } | null>(null);
  // Stable per-submission attempt ID so the server dedup guard applies to retries.
  // Generated lazily on first submit; cleared on success or cancel.
  const attemptIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!m.tone) setTone(readToneChoice());
  }, [m.tone]);

  useEffect(() => {
    if (error && errorRef.current) {
      errorRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [error]);

  useEffect(() => {
    try {
      const stored = sessionStorage.getItem("neville_deepen_fallback");
      if (stored === m.id) {
        sessionStorage.removeItem("neville_deepen_fallback");
        setFallbackNotice(true);
      } else {
        setFallbackNotice(false);
      }
    } catch { /* private browsing */ }
  }, [m.id]);

  const submit = async () => {
    if (loading) return;
    const source = deepenSourceText(m);
    // A paid result waiting to be saved is retried whatever the script's length now.
    const tooLong = pendingRef.current ? null : deepenTooLongNote(source);
    if (tooLong) { setError(tooLong); return; }
    setLoading(true);
    setError("");

    // If a previous API call already returned audio but the local save failed,
    // retry the save only — do not hit the API again.
    if (pendingRef.current) {
      const { variation, audio, fallbackUsed } = pendingRef.current;
      try {
        setMsg("Saving…");
        await store.saveManifestation(variation, audio);
        pendingRef.current = null;
        attemptIdRef.current = null;
        if (fallbackUsed) {
          try { sessionStorage.setItem("neville_deepen_fallback", variation.id); } catch { /* ignore */ }
        }
        setOpen(false);
        setMsg("");
        onDone?.(variation.id);
      } catch (e) {
        setError(saveFailure(e, store.kind));
        setMsg("");
      } finally {
        setLoading(false);
      }
      return;
    }

    const normFocus = normaliseFocus(focus);
    if (!attemptIdRef.current) attemptIdRef.current = crypto.randomUUID();
    const attemptId = attemptIdRef.current;
    setMsg("Writing your new script…");
    try {
      const res = await fetch("/api/deepen", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Attempt-Id": attemptId },
        body: JSON.stringify({
          parentId: m.id,
          want: source,
          isScript: deepenHasScript(m),
          focus: normFocus,
          name: m.firstName,
          voiceId: voiceId || m.voiceId,
          durationMinutes: duration,
          variant: 0,
          tone,
        }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string; supportCode?: string; code?: string } | null;
        if (j?.code === "attempt_already_used" || j?.code === "attempt_fulfilled_no_replay") {
          setDupeUsed(true);
          setError("We already received this request, but could not confirm it finished. Check your library first. If it is not there, try again; that may use another recording.");
          setMsg("");
          return;
        }
        const reason = j?.error ?? "Could not create the variation.";
        const code = j?.supportCode ? ` (${j.supportCode})` : "";
        // Server returned an error — the charge was refunded. Mint a fresh attempt ID
        // on the next user-started action so the dedup guard doesn't reject the retry.
        attemptIdRef.current = null;
        setError(`${reason}${code}`);
        setMsg("");
        return;
      }
      const plainEncoded = res.headers.get("X-Script-Lines");
      let lines: string[] = [];
      if (plainEncoded) {
        let p: unknown;
        try { p = JSON.parse(plainEncoded); } catch { setError("Script could not be read. Please try again."); return; }
        if (Array.isArray(p) && p.every((l) => typeof l === "string")) lines = p as string[];
        else { setError("Script could not be read. Please try again."); return; }
      }
      const rawScriptTitle = res.headers.get("X-Script-Title") ?? "";
      // escapeTitleHeader escapes chars > Latin-1 and backslash as \uXXXX; Latin-1 chars
      // pass through unchanged so old native clients read them correctly. JSON.parse handles
      // both the escaped sequences and plain Latin-1 characters in the string.
      const scriptTitle = rawScriptTitle
        ? (() => { try { return JSON.parse('"' + rawScriptTitle.replace(/"/g, '\\"') + '"') as string; } catch { return rawScriptTitle; } })()
        : "";
      const scriptSource = res.headers.get("X-Script-Source") ?? "";
      // The voice that actually spoke, as the server names it. describeVoice also knows the
      // picker-hidden dedicated adult voice, which resolveVoice would swap for the default.
      const usedVoice = describeVoice(res.headers.get("X-Voice-Id"));
      // What was recorded, as the server says: a retry answered with the first try's recording (#616) keeps its
      // own focus and duration even if the form was edited in between.
      const usedFocus = res.headers.get("X-Variation-Focus") || normFocus;
      const headerDuration = Number(res.headers.get("X-Variation-Duration"));
      const usedDuration = VARIATION_DURATIONS.includes(headerDuration as VariationDuration) ? (headerDuration as VariationDuration) : duration;
      const lineStarts = readStarts(res.headers.get("X-Line-Starts"), lines.length);
      const lineEnds = readEnds(res.headers.get("X-Line-Ends"), lines.length);
      // A recording too long for one response is already in the account's storage and the
      // route answers with JSON instead of audio. A signed-in library adopts it by key, so
      // the bytes never come down and go back up; a device library fetches the stream.
      const ct = res.headers.get("content-type") ?? "";
      let audio: Blob | StoredAudio;
      if (ct.includes("application/json")) {
        const j = (await res.json()) as { audioUrl: string; audioKey?: string; mime: string };
        if (store.kind === "account" && j.audioKey) {
          audio = { key: j.audioKey, url: j.audioUrl, mime: j.mime };
        } else {
          const audioRes = await fetch(j.audioUrl);
          if (!audioRes.ok) throw new Error("audio fetch failed");
          audio = await audioRes.blob();
        }
      } else {
        audio = await res.blob();
      }
      const variation: Manifestation = {
        id: crypto.randomUUID(),
        title: scriptTitle || usedFocus,
        want: m.want,
        firstName: m.firstName,
        lines,
        voiceId: usedVoice.id,
        voiceName: usedVoice.name,
        hasAudio: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        parentId: m.id,
        focus: usedFocus,
        durationMinutes: usedDuration,
        tone,
        ...(lineStarts ? { lineStarts } : {}),
        ...(lineEnds ? { lineEnds } : {}),
      };
      // From here the recording exists and is paid for: if the save fails, the next
      // click retries only the save (above), never a new generation.
      const fallbackUsed = scriptSource === "fallback";
      pendingRef.current = { variation, audio, fallbackUsed };
      setPendingState(true);
      await store.saveManifestation(variation, audio);
      pendingRef.current = null;
      attemptIdRef.current = null;
      setPendingState(false);
      if (fallbackUsed) {
        // Don't call setFallbackNotice here — onDone navigates away and unmounts this component.
        // sessionStorage carries the notice to the new variation's DeepenPanel on mount.
        try { sessionStorage.setItem("neville_deepen_fallback", variation.id); } catch { /* ignore */ }
      }
      setOpen(false);
      setMsg("");
      onDone?.(variation.id);
    } catch (e) {
      setError(pendingRef.current ? saveFailure(e, store.kind) : "Could not create the variation. Please try again.");
      setMsg("");
    } finally {
      setLoading(false);
    }
  };

  if (!open) {
    return (
      <>
        {fallbackNotice && (
          <div className="deepen-fallback-notice" role="status" data-testid="fallback-notice">
            <p className="small muted"><strong>Script adjusted</strong> — We used your current script because the writer was unavailable.</p>
          </div>
        )}
        <button className="btn sm" onClick={() => setOpen(true)} disabled={disabled}>
          Deepen this recording
        </button>
      </>
    );
  }

  return (
    <div className="card">
      <h2>Deepen this recording</h2>
      <p className="small muted">Create a guided visualization variation of your belief.</p>
      <div className="field">
        <label htmlFor="deepen-voice">Voice</label>
        <select id="deepen-voice" value={voiceId} onChange={(e) => setVoiceId(e.target.value)} disabled={loading || pendingState}>
          {CURATED_VOICE_IDS.map((vid) => {
            const v = resolveVoice(vid);
            return <option key={vid} value={vid}>{v.name}</option>;
          })}
        </select>
      </div>
      <TonePicker value={tone} onChange={(id) => setTone(id)} disabled={loading || pendingState} radioName="deepen-tone" />
      <div className="field">
        <label>Duration</label>
        <div className="row">
          {VARIATION_DURATIONS.filter((d) => d !== 10).map((d) => (
            <button
              key={d}
              type="button"
              className={`chip${duration === d ? " active" : ""}`}
              aria-pressed={duration === d}
              onClick={() => setDuration(d)}
              disabled={loading || pendingState}
            >
              {d} min
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <label htmlFor="deepen-focus">Focus (I AM)</label>
        <input
          id="deepen-focus"
          type="text"
          value={focus}
          maxLength={MAX_FOCUS}
          onChange={(e) => setFocus(e.target.value)}
          onBlur={() => setFocus(normaliseFocus(focus))}
          placeholder="I am enough"
          disabled={loading || pendingState}
        />
        <p className="small muted">Must start with &ldquo;I am&rdquo;. Max 120 characters.</p>
      </div>
      {loading && (
        <div className="deepen-status" role="status" aria-live="polite">
          <span className="spinner" aria-hidden="true" />
          <span className="small muted">{msg}</span>
        </div>
      )}
      {error && (
        <div className="deepen-error" ref={errorRef} role="alert">
          <p className="small">{error}</p>
          {dupeUsed ? (
            <button className="btn sm" onClick={() => { setDupeUsed(false); attemptIdRef.current = null; void submit(); }} disabled={loading}>
              Try again anyway
            </button>
          ) : (
            <button className="btn sm" onClick={() => void submit()} disabled={loading}>
              Try again
            </button>
          )}
        </div>
      )}
      <div className="controls">
        <button className="btn primary" onClick={() => void submit()} disabled={loading}>
          {loading ? "Creating…" : "Create"}
        </button>
        <button
          className="btn sm ghost"
          onClick={() => { pendingRef.current = null; attemptIdRef.current = null; setDupeUsed(false); setPendingState(false); setOpen(false); setMsg(""); setError(""); }}
          disabled={loading}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
