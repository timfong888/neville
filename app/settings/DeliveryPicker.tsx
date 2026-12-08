"use client";

import { useEffect, useState } from "react";
import { DEFAULT_TONE_ID, TONES, type ToneId } from "@/lib/delivery";
import { readCadenceStepChoice, readSpeedStepChoice, readToneChoice, writeCadenceStepChoice, writeSpeedStepChoice, writeToneChoice } from "@/lib/deliveryStore";
import { CADENCE_OPTIONS, DEFAULT_CADENCE_STEP, DEFAULT_SPEED_STEP, SPEED_OPTIONS, type CadenceStep, type SpeedStep } from "@/lib/voice/options";

export default function DeliveryPicker() {
  const [speed, setSpeed] = useState<SpeedStep>(DEFAULT_SPEED_STEP);
  const [cadence, setCadence] = useState<CadenceStep>(DEFAULT_CADENCE_STEP);
  const [tone, setTone] = useState<ToneId>(DEFAULT_TONE_ID);
  const [note, setNote] = useState("");

  useEffect(() => {
    setSpeed(readSpeedStepChoice());
    setCadence(readCadenceStepChoice());
    setTone(readToneChoice());
  }, []);

  const saved = (ok: boolean, what: string) =>
    setNote(
      ok
        ? `Saved. ${what} on this device.`
        : `${what} for now. This browser would not save it, so it resets when you leave.`,
    );

  return (
    <>
      <fieldset className="voicelist">
        <legend className="small muted">Speed</legend>
        {SPEED_OPTIONS.map((s) => (
          <div key={s.id} className={`voicerow${speed === s.id ? " on" : ""}`}>
            <label>
              <input
                type="radio"
                name="speed"
                value={s.id}
                checked={speed === s.id}
                onChange={() => {
                  setSpeed(s.id);
                  saved(writeSpeedStepChoice(s.id), `${s.label} speed is set`);
                }}
              />
              <span className="vname">
                {s.label}
                {s.id === DEFAULT_SPEED_STEP && <span className="pill">Default</span>}
              </span>
            </label>
          </div>
        ))}
      </fieldset>
      <fieldset className="voicelist">
        <legend className="small muted">Pauses</legend>
        {CADENCE_OPTIONS.map((c) => (
          <div key={c.id} className={`voicerow${cadence === c.id ? " on" : ""}`}>
            <label>
              <input
                type="radio"
                name="cadence"
                value={c.id}
                checked={cadence === c.id}
                onChange={() => {
                  setCadence(c.id);
                  saved(writeCadenceStepChoice(c.id), `${c.label} set`);
                }}
              />
              <span className="vname">
                {c.label}
                {c.id === DEFAULT_CADENCE_STEP && <span className="pill">Default</span>}
              </span>
            </label>
          </div>
        ))}
      </fieldset>
      <fieldset className="voicelist">
        <legend className="small muted">Tone</legend>
        {TONES.map((t) => (
          <div key={t.id} className={`voicerow${tone === t.id ? " on" : ""}`}>
            <label>
              <input
                type="radio"
                name="tone"
                value={t.id}
                checked={tone === t.id}
                onChange={() => {
                  setTone(t.id);
                  saved(writeToneChoice(t.id), `${t.label} tone is set`);
                }}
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
      <p className="toast" role="status">
        {note}
      </p>
      <p className="small muted">
        Speed and pauses shape how the recording is read. Tone shapes the script and voice
        character. Voices differ in how much they follow; the pauses between lines apply to every
        voice that can be stitched.
      </p>
    </>
  );
}
