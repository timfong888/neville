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

  // Wrap the blob stream so the blob is not deleted until all bytes have been
  // sent to the client. Deleting concurrently while streaming can truncate the
  // response partway through. waitUntil extends the function lifetime past the
  // return so the purge still runs even after the response is delivered.
  let signalDone: () => void;
  const streamDone = new Promise<void>((r) => { signalDone = r; });

  const originalStream = stream as ReadableStream<Uint8Array>;
  const safeStream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = originalStream.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          controller.enqueue(value);
        }
        controller.close();
      } catch (e) {
        controller.error(e);
      } finally {
        signalDone!();
      }
    },
  });

  waitUntil(streamDone.then(() => purgeAudio([key]).catch(() => {})));

  const mime = key.endsWith(".mp3") ? "audio/mpeg" : "audio/wav";
  return new Response(safeStream as unknown as BodyInit, {
    headers: {
      "Content-Type": mime,
      "Cache-Control": "private, no-store",
    },
  });
}
