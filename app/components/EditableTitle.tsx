"use client";

import { useRef, useState } from "react";
import { cleanTitle, MAX_TITLE } from "@/lib/library/model";

export default function EditableTitle({ title, onSave, disabled = false, onEditingChange }: {
  title: string;
  onSave: (title: string) => Promise<void>;
  disabled?: boolean;
  onEditingChange?: (editing: boolean) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const [error, setError] = useState("");
  const cancelled = useRef(false);
  const finish = () => { setEditing(false); onEditingChange?.(false); };
  const save = async () => {
    if (cancelled.current) return;
    const next = cleanTitle(draft);
    finish();
    if (!next || next === title) return;
    try { await onSave(next); setError(""); }
    catch { setError("Could not save the title on this device."); }
  };

  return <>
    <h1 className="editable-title">
      {editing ? <input aria-label="Edit title" type="text" value={draft} maxLength={MAX_TITLE}
        autoFocus onFocus={(e) => e.currentTarget.select()} onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void save()} onKeyDown={(e) => {
          if (e.key === "Escape") { cancelled.current = true; finish(); }
          else if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
        }} /> :
        <button type="button" aria-label="Edit title" disabled={disabled} onClick={() => {
          cancelled.current = false; setDraft(title); setError(""); setEditing(true); onEditingChange?.(true);
        }}>{title}<span aria-hidden="true" className="editable-title-cue">✎</span></button>}
    </h1>
    {error && <p className="small muted" role="alert">{error}</p>}
  </>;
}
