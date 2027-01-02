"use client";

import { FIXED_VOICE_HEADERS, isFixedRecordingVoice } from "@/lib/adult/voiceContract";

import LibraryError from "@/app/components/LibraryError";
import EditableTitle from "@/app/components/EditableTitle";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useReducer, useRef, useState } from "react";
import PlaylistPlayer from "@/app/components/PlaylistPlayer";
import SharePanel from "@/app/components/SharePanel";
import { addItem, cleanTitle, doneMessage, linesFromText, makePlaylist, MAX_LINES, MAX_TITLE, sameLines, SCRIPT_TOO_LONG, withRecordingTiming } from "@/lib/library/model";
import { useLibrary } from "@/lib/library/useLibrary";
import { DeepenPanel } from "@/app/components/DeepenPanel";
import { describeVoice, resolveVoice } from "@/lib/voices";
import { INITIAL_STATE, savedNotRecorded, transition } from "@/lib/rerecordState";
import { CURATED_VOICE_IDS, SPEED_OPTIONS, CADENCE_OPTIONS, resolveSpeed, resolveCadence, type SpeedStep, type CadenceStep } from "@/lib/voice/options";

export default function ManifestationPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { lib, ready, store, error, reload } = useLibrary();
  const m = lib.manifestations.find((x) => x.id === id);

  const [editing, setEditing] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const editSaveLock = useRef(false);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [msg, setMsg] = useState("");
  const [target, setTarget] = useState("");
  const [rrState, dispatch] = useReducer(transition, m?.hasAudio === false ? savedNotRecorded() : INITIAL_STATE);
  const [rrVoiceId, setRrVoiceId] = useState("");
  const [fixedVoice, setFixedVoice] = useState<{ id: string; name: string } | null>(null);
  const [voiceStatus, setVoiceStatus] = useState<"loading" | "ready" | "error">("loading");
  const loadVoices = async () => {
    setVoiceStatus("loading");
    try {
      const response = await fetch("/api/voices", { cache: "no-store", headers: FIXED_VOICE_HEADERS });
      if (!response.ok) throw new Error("Voice unavailable");
      const d = await response.json();
      if (!Array.isArray(d.voices) || (d.voiceRoute === "adult" && (!d.fixedVoice?.id || !d.fixedVoice?.name))) throw new Error("Voice unavailable");
      setFixedVoice(d.voiceRoute === "adult" ? d.fixedVoice : null);
      setVoiceStatus("ready");
    } catch {
      setVoiceStatus("error");
    }
  };
  useEffect(() => { void loadVoices(); }, []);
  const [rrSpeed, setRrSpeed] = useState<SpeedStep>(resolveSpeed(undefined).id);
  const [rrCadence, setRrCadence] = useState<CadenceStep>(resolveCadence(undefined).id);
  // A ref, not state: a second tap can land before the screen re-renders (#615).
  const rrLock = useRef(false);
  // A script save replaces the record, so preserve a pending inline title save.
  const titleSave = useRef<{ original: string; result: Promise<string | undefined> } | null>(null);

  useEffect(() => {
    if (m && !editing) {
      setTitle(m.title);
      setText(m.lines.join("\n"));
    }
  }, [m, editing]);

  useEffect(() => {
    if (m) {
      setRrVoiceId(m.voiceId || "");
      setRrSpeed(resolveSpeed(m.speedStep).id);
      setRrCadence(resolveCadence(m.cadenceStep).id);
    }
  }, [m?.id]);

  if (!ready) return null;
  if (error) return <LibraryError error={error} retry={reload} />;
  if (!m) {
    return (
      <>
        <h1>Not found</h1>
        <p className="lede">This manifestation is not saved on this device.</p>
        <Link href="/library">← My manifestations</Link>
      </>
    );
  }

  const libraryRecordingDeferred = true; // Deferred until paid audio survives navigation and failed uploads.
  const libraryRecordingMessage = "Recording from Library is temporarily unavailable. Create a new recording; your saved audio stays available.";
  const newLines = linesFromText(text);
  const scriptChanged = !sameLines(newLines, m.lines);
  // The voice a re-recording uses: the one it was saved with, or the default
  // if that voice is no longer offered.
  const voice = resolveVoice(m.voiceId);
  const markedVoice = isFixedRecordingVoice(m.voiceId) ? describeVoice(m.voiceId) : null;
  const replacementVoice = markedVoice ?? resolveVoice(rrVoiceId || voice.id);
  const fixedVoiceUnavailable = !!markedVoice && !fixedVoice;

  const saveEdits = async (andRecord = false) => {
    if (editSaveLock.current || rrLock.current) return;
    if (andRecord && libraryRecordingDeferred) { setMsg(libraryRecordingMessage); return; }
    const t = cleanTitle(title);
    if (!t || !newLines.length) {
      setMsg("A title and at least one line are needed.");
      return;
    }
    if (newLines.length > MAX_LINES) {
      setMsg(SCRIPT_TOO_LONG);
      return;
    }
    editSaveLock.current = true;
    setSavingEdit(true);
    const editCount = scriptChanged ? (m.editCount ?? 0) + 1 : (m.editCount ?? 0);
    const next = { ...(scriptChanged ? withRecordingTiming(m) : m), title: t, lines: newLines, updatedAt: Date.now(), editCount };
    try {
      const pendingTitle = titleSave.current;
      const savedTitle = await pendingTitle?.result;
      // Keep the inline rename unless the title was also changed in this editor.
      if (savedTitle && t === cleanTitle(pendingTitle!.original) && m.title === pendingTitle!.original) next.title = savedTitle;
      next.updatedAt = Date.now();
      const confirmedEditCount = await store.updateManifestation(next, scriptChanged ? null : undefined);
      if (scriptChanged && confirmedEditCount !== undefined) next.editCount = confirmedEditCount;
      setEditing(false);
      if (scriptChanged) {
        dispatch({ type: "edit_saved" });
        setMsg("");
      } else {
        setMsg("Saved.");
      }
    } catch {
      setMsg("Could not save on this device.");
      return;
    } finally {
      editSaveLock.current = false;
      setSavingEdit(false);
    }
  };

  const addTo = async () => {
    try {
      if (target === "new") {
        const p = addItem(makePlaylist(`Playlist ${lib.playlists.length + 1}`), m.id);
        await store.savePlaylist(p);
        router.push(`/playlists/${p.id}`);
        return;
      }
      const p = lib.playlists.find((x) => x.id === target);
      if (!p) return;
      if (p.itemIds.includes(m.id)) {
        setMsg(`Already in "${p.name}".`);
        return;
      }
      await store.savePlaylist(addItem(p, m.id));
      setMsg(`Added to "${p.name}".`);
    } catch {
      setMsg("Could not save on this device.");
    }
  };

  const remove = async () => {
    const note = store.kind === "account" ? " Its public link, if any, stops working." : "";
    if (!window.confirm(`Delete "${m.title}"? This can't be undone. It is also removed from your playlists.${note}`)) return;
    await store.deleteManifestation(m.id);
    router.push("/library");
  };

  const inPlaylists = lib.playlists.filter((p) => p.itemIds.includes(m.id));
  const isRecording = savingEdit || rrState.status === "recording" || rrState.status === "charged";
  const rrMsg = (() => {
    switch (rrState.status) {
      case "saved_not_recorded": return "Script saved. Record it to hear your edit.";
      case "recording": return "Recording in progress. This takes up to half a minute.";
      case "charged": return rrState.balance === "unlimited"
        ? "Unlimited recordings."
        : rrState.balance !== null ? `1 credit used. ${rrState.balance} left.` : "1 credit used.";
      case "done": return doneMessage(m.editCount);
      case "failed": {
        const msg = rrState.failReason ?? "";
        return msg && rrState.creditReturned ? `${msg} Your credit was returned.` : msg;
      }
      case "no_credits": return "You have no recordings left. Get more to keep going.";
      default: return "";
    }
  })();

  return (
    <>
      <p className="small">
        <Link href="/library">← My manifestations</Link>
      </p>
      <EditableTitle title={m.title} disabled={editing || isRecording} onSave={async (title) => {
        const save = store.renameManifestation(m.id, title);
        const settled = save.then(() => title, () => undefined);
        titleSave.current = { original: m.title, result: settled };
        await save;
      }} />
      <p className="lede">"{m.want || "A general affirmation"}"</p>

      {voiceStatus === "ready" && fixedVoiceUnavailable && <p className="notice">This recording must keep its fixed voice, which is unavailable for this account.</p>}
      {libraryRecordingDeferred && <p className="notice">{libraryRecordingMessage} <Link href="/">Create a new recording</Link></p>}
      {voiceStatus === "loading" && <p role="status">Checking the recording voice…</p>}
      {voiceStatus === "error" && <p role="alert">The recording voice could not be checked. <button onClick={() => void loadVoices()}>Retry voice lookup</button></p>}
      {!editing && (
        <DeepenPanel
          key={m.id}
          m={m}
          store={store}
          disabled={isRecording}
          onDone={(vid) => router.push(`/library/${vid}`)}
        />
      )}

      {!editing && (
        <div className="card">
          <PlaylistPlayer items={[m]} />
        </div>
      )}

      {rrMsg && (
        <p className="small muted" role="status">
          {rrMsg}
        </p>
      )}
      {rrState.status === "failed" && rrState.failHint && (
        <p className="small muted" role="note">
          {rrState.failHint}
        </p>
      )}
      {rrState.status === "failed" && rrState.supportCode && (
        <p className="small muted">
          {"Reference: "}
          <code>{rrState.supportCode}</code>
          {" "}
          <button
            type="button"
            className="btn sm ghost"
            onClick={() => {
              const text = rrState.attemptId
                ? `Neville ref ${rrState.attemptId} ${new Date().toISOString()}`
                : rrState.supportCode!;
              void navigator.clipboard.writeText(text);
            }}
          >
            Copy
          </button>
        </p>
      )}

      {!libraryRecordingDeferred && !editing && voiceStatus === "ready" && (
        <div className="card">
          {markedVoice ? <p className="small muted">Fixed recording voice: {replacementVoice.name}</p> : <div className="field">
            <label htmlFor="rr-voice">Voice</label>
            <select id="rr-voice" value={rrVoiceId} onChange={(e) => setRrVoiceId(e.target.value)}>
              {CURATED_VOICE_IDS.map((vid) => {
                const v = resolveVoice(vid);
                return <option key={vid} value={vid}>{v.name}</option>;
              })}
            </select>
          </div>}
          <div className="row">
            <span className="small muted">Speed</span>
            {SPEED_OPTIONS.map((o) => (
              <button key={o.id} type="button" className={`chip${rrSpeed === o.id ? " active" : ""}`} aria-pressed={rrSpeed === o.id} onClick={() => setRrSpeed(o.id as SpeedStep)}>{o.label}</button>
            ))}
          </div>
          <div className="row">
            <span className="small muted">Cadence</span>
            {CADENCE_OPTIONS.map((o) => (
              <button key={o.id} type="button" className={`chip${rrCadence === o.id ? " active" : ""}`} aria-pressed={rrCadence === o.id} onClick={() => setRrCadence(o.id as CadenceStep)}>{o.label}</button>
            ))}
          </div>
        </div>
      )}

      {editing ? (
        <div className="card">

          <label htmlFor="title">Title</label>
          <input id="title" disabled={isRecording} type="text" value={title} maxLength={MAX_TITLE} onChange={(e) => setTitle(e.target.value)} />
          <div className="field">
            <label htmlFor="script">Script, one line per row</label>
            <textarea id="script" disabled={isRecording} value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          {scriptChanged && m.hasAudio && (
            <p className="notice">
              The recording has the old words. Saving without recording removes its audio, and your device&apos;s own voice reads the new words.
            </p>
          )}
          <div className="controls">
            {scriptChanged ? (
              <>
                <button className="btn primary" onClick={() => saveEdits(true)} disabled={isRecording || voiceStatus !== "ready" || libraryRecordingDeferred || fixedVoiceUnavailable}>
                  Save and re-record
                </button>
                <button className="btn sm" onClick={() => saveEdits()} disabled={isRecording}>
                  Save without recording
                </button>
              </>
            ) : (
              <button className="btn primary" disabled={isRecording} onClick={() => saveEdits()}>
                Save changes
              </button>
            )}
            <button className="btn sm ghost" disabled={isRecording} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="controls">
          <button className="btn sm" onClick={() => setEditing(true)} disabled={isRecording}>
            Edit title and script
          </button>
          {(rrState.status === "saved_not_recorded" || rrState.status === "idle" || rrState.status === "failed" || rrState.status === "no_credits") && (
            <button className="btn sm primary" onClick={() => setMsg(libraryRecordingMessage)} disabled={isRecording || voiceStatus !== "ready" || libraryRecordingDeferred || fixedVoiceUnavailable}>
              Re-record
            </button>
          )}
          {/* Edit script: shown when recording was refused for content (issue 252's editor will replace setEditing when it ships). */}
          {rrState.status === "failed" && rrState.failCode === "not_recordable" && (
            <button className="btn sm" onClick={() => setEditing(true)}>
              Edit script
            </button>
          )}
          <select aria-label="Add to playlist" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Add to playlist…</option>
            {lib.playlists.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value="new">+ New playlist</option>
          </select>
          <button className="btn sm" disabled={!target} onClick={addTo}>
            Add
          </button>
          <button className="btn sm ghost danger" onClick={remove}>
            Delete
          </button>
        </div>
      )}
      {msg && (
        <p className="small muted" role="status">
          {msg}
        </p>
      )}
      {!editing && <SharePanel key={`${m.id}:${m.updatedAt}`} m={m} fromDevice={store.kind === "device"} />}
      {inPlaylists.length > 0 && (
        <p className="small muted">
          In:{" "}
          {inPlaylists.map((p, i) => (
            <span key={p.id}>
              {i > 0 && ", "}
              <Link href={`/playlists/${p.id}`}>{p.name}</Link>
            </span>
          ))}
        </p>
      )}
      <p className="small muted">
        {m.hasAudio ? `Recorded in the voice of ${m.voiceName}.` : "Read by your device's own voice."}{" "}
        {store.kind === "device" ? "Saved on this device." : "Saved in your account."}
      </p>
    </>
  );
}
