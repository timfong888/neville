import { NextResponse } from "next/server";
import { currentUser, readAudio } from "@/lib/server/accounts";
import { getPool } from "@/lib/server/db";
import { type Db, isPendingUpload } from "@/lib/server/libraryDb";

export const dynamic = "force-dynamic";

// Serves a re-record that was too long for one answer, to the account that made it (NEV-102), until the sweep
// removes it after ten minutes. The whole key must match, so no dot segments or extra path parts reach the store.
// The response is streamed, which the platform's response-size cap does not apply to.
const KEY = /^rerecord\/([A-Za-z0-9_-]+)\/[0-9a-f-]{36}\.(mp3|wav)$/;

export async function GET(req: Request) {
  const match = KEY.exec(new URL(req.url).searchParams.get("key") ?? "");
  if (!match) return NextResponse.json({ error: "Invalid key." }, { status: 400 });
  const [key, owner, ext] = match;

  const session = await currentUser(req).catch(() => null);
  if (!session) return NextResponse.json({ error: "Sign in to access this audio." }, { status: 401 });
  const stream = owner === session.id && (await isPendingUpload(getPool() as unknown as Db, key)) ? await readAudio(key) : null;
  if (!stream) return NextResponse.json({ error: "Not found." }, { status: 404 });

  return new Response(stream, {
    headers: { "Content-Type": ext === "mp3" ? "audio/mpeg" : "audio/wav", "Cache-Control": "private, no-store" },
  });
}
