import { NextResponse } from "next/server";
import { cleanTitle } from "@/lib/library/model";
import { audioType, currentUser, MAX_AUDIO_BYTES, MAX_STORED_AUDIO_BYTES, purgeAudio, reserveAudioKey, storeAudio, storedAudioBytes } from "@/lib/server/accounts";
import { getPool } from "@/lib/server/db";
import {
  addTombstones,
  audioUsage,
  clearTombstones,
  cleanManifestation,
  type Db,
  deleteManifestation,
  isId,
  isPendingUpload,
  MAX_ACCOUNT_AUDIO_BYTES,
  MAX_ACCOUNT_RECORDINGS,
  putManifestation,
  RECORDINGS_FULL,
  renameManifestation,
  STORAGE_FULL,
  uploadRefusal,
} from "@/lib/server/libraryDb";
import { asOwner } from "@/lib/server/libraryRoute";
import { sameSiteRequest } from "@/lib/server/origin";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * A key /api/deepen reserved for this user (reserveAudioKey) whose file the
 * library may adopt instead of receiving the bytes again. The user id in the
 * key must be the caller's own; the rest must be exactly what the server wrote.
 */
function adoptableKey(raw: string, userId: string): { key: string; mime: "audio/wav" | "audio/mpeg" } | null {
  const m = /^audio\/([A-Za-z0-9_-]+)\/([0-9a-f-]{36})\.(mp3|wav)$/.exec(raw);
  if (!m || m[1] !== userId) return null;
  return { key: m[0], mime: m[3] === "mp3" ? "audio/mpeg" : "audio/wav" };
}

/**
 * Create or replace. Multipart: `meta` (JSON manifestation), optional `audio`
 * (file) or `audioKey` (a recording /api/deepen already stored for this user,
 * adopted by key so it never passes through the request-body cap), optional
 * `removeAudio=1`. No audio field keeps the current recording. `offerFree=1`
 * requests free catalog eligibility for an AppCreator-owned recording.
 */
export async function PUT(req: Request, { params }: Ctx) {
  // First, before the body is read or anything is uploaded or recorded: a wrong Origin must cost nothing.
  if (!sameSiteRequest(req)) return NextResponse.json({ error: "Wrong origin." }, { status: 403 });
  const { id } = await params;
  if (!isId(id)) return NextResponse.json({ error: "Bad id." }, { status: 400 });
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Send multipart form data." }, { status: 400 });
  }
  let meta: unknown;
  try {
    meta = JSON.parse(String(form.get("meta") ?? ""));
  } catch {
    return NextResponse.json({ error: "Bad meta." }, { status: 400 });
  }
  const m = cleanManifestation(meta, id);
  if (!m) return NextResponse.json({ error: "A title and a script are needed." }, { status: 400 });
  const file = form.get("audio");
  const keyField = form.get("audioKey");
  if (file !== null && !(file instanceof Blob)) return NextResponse.json({ error: "Bad audio." }, { status: 400 });
  if (keyField !== null && (typeof keyField !== "string" || file !== null)) {
    return NextResponse.json({ error: "Send audio or audioKey, not both." }, { status: 400 });
  }
  if (file && file.size > MAX_AUDIO_BYTES) return tooLarge(MAX_AUDIO_BYTES);
  // The type comes from the file's own bytes; the browser's label is ignored.
  const mime = file ? await audioType(file) : null;
  if (file && !mime) return NextResponse.json({ error: "Recording must be WAV or MP3." }, { status: 415 });

  // Upload first, outside any transaction, under a key already on record in
  // blob_tombstone; the save transaction then only writes rows. Uploading
  // needs a signed-in caller, so nobody else can fill storage or the record.
  let audio: { key: string; mime: string; bytes?: number } | null | undefined = form.get("removeAudio") === "1" ? null : undefined;
  // Uploaded in this request: removed if the save does not go through.
  let reserved: string | null = null;
  // Stored earlier by /api/deepen: left on record if the save does not go through, so a
  // retry can still adopt it; the sweep removes it once it is ten minutes old.
  let adopted: string | null = null;
  if (typeof keyField === "string") {
    const user = await currentUser(req);
    if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
    const want = adoptableKey(keyField, user.id);
    if (!want) return NextResponse.json({ error: "Bad audio key." }, { status: 400 });
    // Only while it is still waiting: a key a row already owns, or the sweep removed, is not adoptable.
    if (!(await isPendingUpload(getPool() as unknown as Db, want.key))) {
      return NextResponse.json({ error: "That recording is no longer available." }, { status: 410 });
    }
    const bytes = await storedAudioBytes(want.key);
    if (bytes === null) return NextResponse.json({ error: "That recording is no longer available." }, { status: 410 });
    if (bytes > MAX_STORED_AUDIO_BYTES) return tooLarge(MAX_STORED_AUDIO_BYTES);
    const refusal = await uploadRefusal(getPool() as unknown as Db, user.id, bytes, id);
    if (refusal) return NextResponse.json({ error: refusal }, { status: 413 });
    adopted = want.key;
    audio = { key: want.key, mime: want.mime, bytes };
  } else if (file && mime) {
    const user = await currentUser(req);
    if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
    // Checked before anything is stored, and again inside the save under the profile lock.
    const refusal = await uploadRefusal(getPool() as unknown as Db, user.id, file.size, id);
    if (refusal) return NextResponse.json({ error: refusal }, { status: 413 });
    reserved = await reserveAudioKey(user.id, mime);
    try {
      audio = { ...(await storeAudio(reserved, file, mime)), bytes: file.size };
    } catch (e) {
      await purgeAudio([reserved]).catch(() => undefined);
      throw e;
    }
  }

  // The file this save points a row at, whichever way it arrived.
  const fresh = reserved ?? adopted;
  let purge: string[] = [];
  try {
    const res = await asOwner(req, async (db, profileId) => {
      const stale = await putManifestation(db, profileId, m, audio, form.get("offerFree") === "1");
      if (stale === null) {
        // Not this caller's id: the upload stays on record and is removed below.
        if (reserved) purge = [reserved];
        return NextResponse.json({ error: "Not found." }, { status: 404 });
      }
      if (fresh) {
        // ensureProfile locked the profile row, so concurrent saves are serialized here.
        const used = await audioUsage(db, profileId);
        if (used.count > MAX_ACCOUNT_RECORDINGS) throw new QuotaExceeded(RECORDINGS_FULL);
        if (used.bytes > MAX_ACCOUNT_AUDIO_BYTES) throw new QuotaExceeded(STORAGE_FULL);
      }
      // The new file is now referenced by a row; the replaced ones are not.
      if (fresh) await clearTombstones(db, [fresh]);
      purge = stale;
      await addTombstones(db, stale);
      return NextResponse.json({ ok: true });
    });
    if (res.status !== 200 && reserved && !purge.length) purge = [reserved];
    await purgeAudio(purge);
    return res;
  } catch (e) {
    // Rolled back: the reserved key is still on record, so this or a later sweep removes it.
    if (reserved) await purgeAudio([reserved]).catch(() => undefined);
    if (e instanceof QuotaExceeded) {
      return NextResponse.json({ error: e.message }, { status: 413 });
    }
    throw e;
  }
}

export async function PATCH(req: Request, { params }: Ctx) {
  if (!sameSiteRequest(req)) return NextResponse.json({ error: "Wrong origin." }, { status: 403 });
  const { id } = await params;
  if (!isId(id)) return NextResponse.json({ error: "Bad id." }, { status: 400 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Bad title." }, { status: 400 });
  }
  const raw = body && typeof body === "object" ? (body as Record<string, unknown>).title : undefined;
  const title = typeof raw === "string" ? cleanTitle(raw) : "";
  if (!title) return NextResponse.json({ error: "A title is needed." }, { status: 400 });
  return asOwner(req, async (db, profileId) => {
    if (!await renameManifestation(db, profileId, id, title)) {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  });
}

class QuotaExceeded extends Error {}

const tooLarge = (max: number) =>
  NextResponse.json({ error: `This recording is over the ${Math.floor(max / 1e6)} MB limit for one recording. Make a shorter one, then save that.` }, { status: 413 });

export async function DELETE(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isId(id)) return NextResponse.json({ error: "Bad id." }, { status: 400 });
  let purge: string[] = [];
  const res = await asOwner(req, async (db, profileId) => {
    const keys = await deleteManifestation(db, profileId, id);
    if (keys === null) return NextResponse.json({ error: "Not found." }, { status: 404 });
    purge = keys;
    await addTombstones(db, keys);
    return NextResponse.json({ ok: true });
  });
  // Only when something was deleted: purgeAudio also sweeps old leftovers, which a refused or failed request must not trigger.
  if (purge.length) await purgeAudio(purge);
  return res;
}
