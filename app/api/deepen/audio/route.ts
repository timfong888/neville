import { NextResponse } from "next/server";
import { currentUser, purgeAudio, readAudio } from "@/lib/server/accounts";
import { paywallEnabled } from "@/lib/credits";
import { waitUntil } from "@vercel/functions";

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

  // Buffer the full audio before returning so the blob can be safely deleted
  // after the response is sent. These blobs are single-use temporary delivery;
  // purgeAudio clears both the blob and its tombstone record.
  const buffer = await new Response(stream).arrayBuffer();

  // Schedule deletion after the response is sent. waitUntil keeps the function
  // alive past the return so the cleanup is not cut short on the Vercel edge.
  waitUntil(purgeAudio([key]).catch(() => {}));

  const mime = key.endsWith(".mp3") ? "audio/mpeg" : "audio/wav";
  return new Response(buffer, {
    headers: {
      "Content-Type": mime,
      "Cache-Control": "private, no-store",
    },
  });
}
