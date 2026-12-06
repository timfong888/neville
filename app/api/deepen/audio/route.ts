import { NextResponse } from "next/server";
import { currentUser, readAudio } from "@/lib/server/accounts";
import { paywallEnabled } from "@/lib/credits";

export const dynamic = "force-dynamic";

/** Serves a private Deepen audio blob. The blob key encodes ownerId so ownership
 *  can be verified without a database lookup. In production (paywallEnabled),
 *  the session must match the owner embedded in the key. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const key = url.searchParams.get("key");
  if (!key || !key.startsWith("deepen/")) {
    return NextResponse.json({ error: "Invalid key." }, { status: 400 });
  }

  if (paywallEnabled()) {
    const session = await currentUser(req).catch(() => null);
    if (!session) {
      return NextResponse.json({ error: "Sign in to access this audio." }, { status: 401 });
    }
    // Key format: deepen/{ownerId}/{attemptId}.ext — verify the caller owns it.
    const ownerId = key.split("/")[1];
    if (!ownerId || ownerId !== session.id) {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }
  }

  const stream = await readAudio(key);
  if (!stream) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  const mime = key.endsWith(".mp3") ? "audio/mpeg" : "audio/wav";
  return new Response(stream, {
    headers: {
      "Content-Type": mime,
      "Cache-Control": "private, no-store",
    },
  });
}
