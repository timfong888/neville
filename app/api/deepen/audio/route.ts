import { NextResponse } from "next/server";
import { currentUser, purgeAudio, readAudio } from "@/lib/server/accounts";
import { paywallEnabled } from "@/lib/credits";
import { waitUntil } from "@vercel/functions";

export const dynamic = "force-dynamic";

/** Serves a private Deepen audio blob. The blob key encodes ownerId so ownership
 *  can be verified without a database lookup. In production (paywallEnabled),
 *  the session must match the owner embedded in the key. */
// Valid key: "deepen/{ownerId}/{attemptId}.ext" — no dot-segments, no extra slashes.
const KEY_RE = /^deepen\/[^./][^/]*\/[^./][^/]*\.(mp3|wav)$/;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const key = url.searchParams.get("key");
  // Reject anything that doesn't match the exact expected shape, including
  // dot-segment traversal like "deepen/uid/../../other/victim.wav".
  if (!key || !KEY_RE.test(key)) {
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

  // Stream the response directly — buffering the full audio would exceed
  // Vercel's 4.5 MB inline-response cap for long Deepen recordings.
  // Schedule deletion after the response is sent. waitUntil keeps the function
  // alive past the return so the cleanup is not cut short on the Vercel edge.
  waitUntil(purgeAudio([key]).catch(() => {}));

  const mime = key.endsWith(".mp3") ? "audio/mpeg" : "audio/wav";
  return new Response(stream as unknown as BodyInit, {
    headers: {
      "Content-Type": mime,
      "Cache-Control": "private, no-store",
    },
  });
}
