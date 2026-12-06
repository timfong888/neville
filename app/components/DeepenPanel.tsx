"use client";

import { useState } from "react";
import { type Manifestation, type VariationDuration, VARIATION_DURATIONS, MAX_FOCUS, defaultFocus, normaliseFocus } from "@/lib/library/model";
import { type LibraryStore } from "@/lib/library/store";
import { resolveVoice } from "@/lib/voices";
import { CURATED_VOICE_IDS } from "@/lib/voice/options";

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
  const [msg, setMsg] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    if (loading) return;
    const normFocus = normaliseFocus(focus);
    setLoading(true);
    setMsg("Creating your visualization…");
    try {
      const res = await fetch("/api/deepen", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          parentId: m.id,
          want: m.want,
          focus: normFocus,
          name: m.firstName,
          voiceId: voiceId || m.voiceId,
          durationMinutes: duration,
          variant: 0,
        }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        setMsg(j?.error ?? "Could not create the variation.");
        return;
      }
      const lines = JSON.parse(res.headers.get("X-Script-Lines") ?? "[]") as string[];
      const scriptTitle = res.headers.get("X-Script-Title") ?? "";
      const usedVoice = resolveVoice(res.headers.get("X-Voice-Id"));
      // Long Deepen recordings are stored in blob; route returns JSON {audioUrl, mime}.
      const ct = res.headers.get("content-type") ?? "";
      let blob: Blob;
      if (ct.includes("application/json")) {
        const j = (await res.json()) as { audioUrl: string };
        const audioRes = await fetch(j.audioUrl);
        if (!audioRes.ok) throw new Error("audio fetch failed");
        blob = await audioRes.blob();
      } else {
        blob = await res.blob();
      }
      const variation: Manifestation = {
        id: crypto.randomUUID(),
        title: scriptTitle || normFocus,
        want: m.want,
        firstName: m.firstName,
        lines,
        voiceId: usedVoice.id,
        voiceName: usedVoice.name,
        hasAudio: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        parentId: m.id,
        focus: normFocus,
        durationMinutes: duration,
      };
      await store.saveManifestation(variation, blob);
      setOpen(false);
      setMsg("");
      onDone?.(variation.id);
    } catch {
      setMsg("Could not create the variation.");
    } finally {
      setLoading(false);
    }
  };

  if (!open) {
    return (
      <button className="btn sm" onClick={() => setOpen(true)} disabled={disabled}>
        Deepen this recording
      </button>
    );
  }

  return (
    <div className="card">
      <h2>Deepen this recording</h2>
      <p className="small muted">Create a guided visualization variation of your belief.</p>
      <div className="field">
        <label htmlFor="deepen-voice">Voice</label>
        <select id="deepen-voice" value={voiceId} onChange={(e) => setVoiceId(e.target.value)}>
          {CURATED_VOICE_IDS.map((vid) => {
            const v = resolveVoice(vid);
            return <option key={vid} value={vid}>{v.name}</option>;
          })}
        </select>
      </div>
      <div className="field">
        <label>Duration</label>
        <div className="row">
          {VARIATION_DURATIONS.map((d) => (
            <button
              key={d}
              type="button"
              className={`chip${duration === d ? " active" : ""}`}
              aria-pressed={duration === d}
              onClick={() => setDuration(d)}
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
        />
        <p className="small muted">Must start with &ldquo;I am&rdquo;. Max 120 characters.</p>
      </div>
      {msg && <p className="small muted" role="status">{msg}</p>}
      <div className="controls">
        <button className="btn primary" onClick={() => void submit()} disabled={loading}>
          {loading ? "Creating…" : "Create"}
        </button>
        <button
          className="btn sm ghost"
          onClick={() => { setOpen(false); setMsg(""); }}
          disabled={loading}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
