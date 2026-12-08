import { NextRequest, NextResponse } from "next/server";
import { sweepStaleAudio } from "@/lib/server/accounts";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const swept = await sweepStaleAudio();
  return NextResponse.json({ swept });
}
