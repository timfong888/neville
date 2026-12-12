import { NextResponse } from "next/server";
import { isId, notifyScriptEdit } from "@/lib/server/libraryDb";
import { asOwner } from "@/lib/server/libraryRoute";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST /api/library/manifestations/[id]/edit
 * Body: { editEventId: "edit:{id}:{N}" }
 * Idempotently increments the script-edit counter for this recording (N445).
 * Returns { editCount: number }.
 */
export async function POST(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isId(id)) return NextResponse.json({ error: "Bad id." }, { status: 400 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON." }, { status: 400 });
  }
  const editEventId = (body as Record<string, unknown>)?.editEventId;
  if (typeof editEventId !== "string") return NextResponse.json({ error: "editEventId required." }, { status: 400 });
  const retry = (body as Record<string, unknown>)?.retry === true;
  return asOwner(req, async (db, profileId) => {
    const editCount = await notifyScriptEdit(db, profileId, id, editEventId, retry);
    if (editCount === "invalid") return NextResponse.json({ error: "Invalid edit event." }, { status: 400 });
    if (editCount === "not-found") return NextResponse.json({ error: "Not found." }, { status: 404 });
    if (editCount === "stale") return NextResponse.json({ error: "Library changed. Reload and save again." }, { status: 409 });
    return NextResponse.json({ editCount });
  });
}
