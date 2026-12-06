import { NextResponse } from "next/server";
import { sweepStaleAudio } from "@/lib/server/accounts";

export const dynamic = "force-dynamic";

export async function GET() {
  const swept = await sweepStaleAudio();
  return NextResponse.json({ swept });
}
