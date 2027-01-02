// Re-record attempts whose outcome the phone does not know, kept until it does (NEV-102, issue 1035). The server may
// hold the paid recording and returns it for the same attempt id with no second charge, so the id must outlive the app.
import { type Manifestation, sameLines } from "@/lib/library/model";
import { newAttemptId } from "@/lib/attemptId";
import { kv } from "./seams/kv";

/** What the recording is made from: the fields the server compares before it returns a kept recording, and `replaces`. */
type RerecordRequest = Pick<Manifestation, "lines" | "voiceId" | "speedStep" | "cadenceStep" | "tone"> & {
  originalVoiceId: string;
  /** When the recording it replaces was made. Once a newer one is saved, the attempt no longer applies. */
  replaces: number;
};
export type Attempt = { request: RerecordRequest; attemptId: string; firstSentAt: number };

/** By recording id, latest last: the phone's copy as read or written in this run, and the only copy when the phone is full. */
const attempts = new Map<string, Attempt[]>();
const keyFor = (id: string) => `unfinishedRerecord:${id}`;
/** Older items have no `recordedAt`; an edit or a rename then sets it to `updatedAt`. */
const recordedAt = (m: Manifestation) => (m.hasAudio ? m.recordedAt ?? m.updatedAt : 0);

async function write(id: string, list: Attempt[]): Promise<void> {
  attempts.set(id, list);
  if (list.length) await kv.set(keyFor(id), JSON.stringify(list));
  else await kv.remove(keyFor(id));
}

/** Reads this recording's attempts from the phone, once per app start. */
export async function loadAttempts(id: string): Promise<void> {
  if (attempts.has(id)) return;
  const raw = await kv.get(keyFor(id));
  if (!attempts.has(id)) attempts.set(id, raw ? (JSON.parse(raw) as Attempt[]) : []);
}

/** The unfinished attempt for this same request, or a new one. It is on the phone when this resolves, so send after it. */
export async function beginAttempt(m: Manifestation, voiceId: string, originalVoiceId: string): Promise<Attempt> {
  await loadAttempts(m.id);
  const request: RerecordRequest = {
    replaces: recordedAt(m), lines: m.lines, voiceId, originalVoiceId,
    speedStep: m.speedStep, cadenceStep: m.cadenceStep, tone: m.tone,
  };
  const same = JSON.stringify(request);
  const list = attempts.get(m.id)!;
  const attempt = list.find((a) => JSON.stringify(a.request) === same) ?? { request, attemptId: newAttemptId(), firstSentAt: Date.now() };
  await write(m.id, [...list.filter((a) => a !== attempt), attempt]);
  return attempt;
}

/** The server said how this attempt ended. */
export const endAttempt = (id: string, attempt: Attempt): Promise<void> =>
  write(id, attempts.get(id)!.filter((a) => a !== attempt));

/** A new recording was saved, or the item was deleted. */
export const forgetAttempts = (id: string): Promise<void> => write(id, []);

/** The voice, tone, speed and pauses of the latest unfinished attempt for the script as saved. Call `loadAttempts` first. */
export const unfinishedChoices = (m: Manifestation): RerecordRequest | undefined =>
  attempts.get(m.id)?.findLast((a) => a.request.replaces === recordedAt(m) && sameLines(a.request.lines, m.lines))?.request;
