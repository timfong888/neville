"use client";
import { DEFAULT_TONE_ID, TONES, type ToneId } from "@/lib/delivery";

export function TonePicker({
  value,
  onChange,
  disabled,
  radioName = "tone",
}: {
  value: ToneId;
  onChange: (id: ToneId) => void;
  disabled?: boolean;
  radioName?: string;
}) {
  return (
    <fieldset className="voicelist" role="radiogroup" aria-label="Tone">
      <legend className="small muted">Tone</legend>
      {TONES.map((t) => (
        <div key={t.id} className={`voicerow${value === t.id ? " on" : ""}`}>
          <label>
            <input
              type="radio"
              name={radioName}
              value={t.id}
              checked={value === t.id}
              onChange={() => onChange(t.id)}
              disabled={disabled}
            />
            <span className="vname">
              {t.label}
              {t.id === DEFAULT_TONE_ID && <span className="pill">Default</span>}
            </span>
            <span className="small muted">{t.note}</span>
          </label>
        </div>
      ))}
    </fieldset>
  );
}
