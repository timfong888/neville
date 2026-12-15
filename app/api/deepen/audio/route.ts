import { NextResponse } from "next/server";
import { currentUser, readAudio } from "@/lib/server/accounts";
import { getPool } from "@/lib/server/db";
import { type Db, isPendingUpload } from "@/lib/server/libraryDb";

export const dynamic = "force-dynamic";

// Serves a Deepen recording that was too long for one response, while it waits
// to be saved. Only /api/deepen writes these keys, in two shapes:
//
//   audio/<userId>/<uuid>.<ext>   a signed-in caller's file, under their own prefix
//                                 (reserveAudioKey). Served to that session only.
//   deepen/<uuid>.<ext>           a guest's file, made while the paywall is off
//                                 (reserveGuestAudioKey). The key is the only way to it.
//
// Either way the file is served only while blob_tombstone still lists it as an
// `upload`: once a library row adopts it, /api/library/manifestations/[id]/audio
// serves it after the usual ownership check, and once the sweep removes it, it is gone.
// The whole key must match, so no dot segments or extra path parts can reach the store.
// The response is streamed, which the platform's response-size cap does not apply to.
const OWNED_KEY = /^audio\/([A-Za-z0-9_-]+)\/([0-9a-f-]{36})\.(mp3|wav)$/;
const GUEST_KEY = /^deepen\/([0-9a-f-]{36})\.(mp3|wav)$/;

export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get("key") ?? "";
  const owned = OWNED_KEY.exec(raw);
  const guest = owned ? null : GUEST_KEY.exec(raw);
  if (!owned && !guest) return NextResponse.json({ error: "Invalid key." }, { status: 400 });
  // The matched string, never the raw parameter.
  const key = (owned ?? guest)![0];

  if (owned) {
    const session = await currentUser(req).catch(() => null);
    if (!session) return NextResponse.json({ error: "Sign in to access this audio." }, { status: 401 });
    if (owned[1] !== session.id) return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  if (!(await isPendingUpload(getPool() as unknown as Db, key))) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  const stream = await readAudio(key);
  if (!stream) return NextResponse.json({ error: "Not found." }, { status: 404 });

  return new Response(stream, {
    headers: {
      "Content-Type": key.endsWith(".mp3") ? "audio/mpeg" : "audio/wav",
      "Cache-Control": "private, no-store",
    },
  });
}
