import { NextResponse } from "next/server";
import { currentUser, purgeAudio, readAudio } from "@/lib/server/accounts";
import { paywallEnabled } from "@/lib/credits";
import { waitUntil } from "@vercel/functions";

export const dynamic = "force-dynamic";

/** Serves a private Deepen audio blob. The blob key encodes ownerId so ownership
 *  can be verified without a database lookup. In production (paywallEnabled),
 *  the session must match the owner embedded in the key. */
// Capture groups: [1]=ownerId, [2]=attemptId, [3]=ext.
// No dot-segments, no extra slashes. Traversal paths like
// "deepen/uid/../../other/victim.wav" do not match.
const KEY_RE = /^deepen\/([^./][^/]*)\/([^./][^/]*)\.(mp3|wav)$/;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const raw = url.searchParams.get("key") ?? "";
  // Execute regex so the validated sub-strings come from match groups, not raw input.
  const match = KEY_RE.exec(raw);
  if (!match) {
    return NextResponse.json({ error: "Invalid key." }, { status: 400 });
  }
  // key is the fully-matched string — no extra chars can slip through.
  const key = match[0];
  const ownerId = match[1];

  if (paywallEnabled()) {
    const session = await currentUser(req).catch(() => null);
    if (!session) {
      return NextResponse.json({ error: "Sign in to access this audio." }, { status: 401 });
    }
    if (ownerId !== session.id) {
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
