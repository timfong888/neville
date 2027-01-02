// Re-record attempts whose outcome the phone does not know, kept until it does (NEV-102, issue 1035). The server may
// hold the paid recording and returns it for the same attempt id with no second charge, so the id must outlive the app.
import { type Manifestation, sameLines } from "@/lib/library/model";
import { newAttemptId } from "@/lib/attemptId";
import { kv } from "./seams/kv";

/** What the recording is made from: the fields the server compares before it returns a kept recording, and `replaces`. */
export type RerecordRequest = Pick<Manifestation, "lines" | "voiceId" | "speedStep" | "cadenceStep" | "tone"> & {
  originalVoiceId: string;
  /** When the recording it replaces was made. Once a newer one is saved, the attempt no longer applies. */
  replaces: number;
};
/** `sentAt`: the latest send that may have started the server's run. */
export type Attempt = { request: RerecordRequest; attemptId: string; sentAt: number };

/** By recording id, latest last: the phone's copy as read or written in this run, and the only copy when the phone is full. */
const attempts = new Map<string, Attempt[]>();
const keyFor = (id: string) => `unfinishedRerecord:${id}`;
/** Older items have no `recordedAt`; an edit or a rename then sets it to `updatedAt`. */
export const recordedAt = (m: Manifestation) => (m.hasAudio ? m.recordedAt ?? m.updatedAt : 0);

async function write(id: string, list: Attempt[]): Promise<void> {
  attempts.set(id, list);
  if (list.length) await kv.set(keyFor(id), JSON.stringify(list));
  else await kv.remove(keyFor(id));
}

/** A stored value this version cannot use counts as no attempt: it must never stop a recording. */
function parseAttempts(raw: string | null): Attempt[] {
  try {
    const list: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(list) ? list.filter((a: Partial<Attempt> | null) =>
      typeof a?.attemptId === "string" && typeof a.sentAt === "number" && Array.isArray(a.request?.lines)) : [];
  } catch {
    return [];
  }
}

/** Reads this recording's attempts from the phone, once per app start. */
export async function loadAttempts(id: string): Promise<void> {
  if (attempts.has(id)) return;
  const raw = await kv.get(keyFor(id));
  if (!attempts.has(id)) attempts.set(id, parseAttempts(raw));
}

export const requestFor = (m: Manifestation, voiceId: string, originalVoiceId: string): RerecordRequest => ({
  replaces: recordedAt(m), lines: m.lines, voiceId, originalVoiceId,
  speedStep: m.speedStep, cadenceStep: m.cadenceStep, tone: m.tone,
});
export const sameRequest = (a: RerecordRequest, b: RerecordRequest): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The unfinished attempt for this same request, or a new one. It is on the phone when this resolves, so send after it.
 * `earlier` is the attempt as it was before this send.
 */
export async function beginAttempt(m: Manifestation, voiceId: string, originalVoiceId: string): Promise<{ attempt: Attempt; earlier?: Attempt }> {
  await loadAttempts(m.id);
  const request = requestFor(m, voiceId, originalVoiceId);
  const list = attempts.get(m.id)!;
  const earlier = list.find((a) => sameRequest(a.request, request));
  const attempt: Attempt = { request, attemptId: earlier?.attemptId ?? newAttemptId(), sentAt: Date.now() };
  await write(m.id, [...list.filter((a) => a !== earlier), attempt]);
  return { attempt, earlier };
}

/** This send started nothing, because an earlier one's run holds the id: the wait for that run must not start over. */
export const restoreAttempt = (id: string, attempt: Attempt, earlier: Attempt): Promise<void> =>
  write(id, attempts.get(id)!.map((a) => (a === attempt ? earlier : a)));

/** The server said how this attempt ended. */
export const endAttempt = (id: string, attempt: Attempt): Promise<void> =>
  write(id, attempts.get(id)!.filter((a) => a !== attempt));

/** The item was deleted, or the recording made at `saved` is in the library: only attempts to replace that one still apply. */
export async function forgetAttempts(id: string, saved?: number): Promise<void> {
  if (saved !== undefined) await loadAttempts(id);
  await write(id, saved === undefined ? [] : attempts.get(id)!.filter((a) => a.request.replaces === saved));
}

/** The voice, tone, speed and pauses of the latest unfinished attempt for the script as saved. Call `loadAttempts` first. */
export const unfinishedChoices = (m: Manifestation): RerecordRequest | undefined =>
  attempts.get(m.id)?.findLast((a) => a.request.replaces === recordedAt(m) && sameLines(a.request.lines, m.lines))?.request;
