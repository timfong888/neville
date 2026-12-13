import "server-only";
import { NextResponse } from "next/server";
import { failureSummaryRedis, todayUTC } from "@/lib/server/failureStore";
import { runTriage } from "@/lib/server/triage";

export const dynamic = "force-dynamic";

const THRESHOLD = Number(process.env.FAILURE_ALERT_THRESHOLD ?? "5");

// Vercel cron: hourly trusted reader.
// Reads manifest_network:* counts recorded by the public /api/events endpoint
// and opens one triage ticket per reason per day once the count hits the threshold.
// runTriage is already idempotent (checks existing open GitHub issues + Redis lock).
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const day = todayUTC();
  const summary = await failureSummaryRedis(day);
  if (!summary) {
    return NextResponse.json({ created: [], skipped: [], day, note: "no redis" });
  }
  const qualifying = Object.fromEntries(
    Object.entries(summary).filter(
      ([key, entry]) => key.startsWith("manifest_network:") && entry.count >= THRESHOLD,
    ),
  );
  if (Object.keys(qualifying).length === 0) {
    return NextResponse.json({ created: [], skipped: [], day });
  }
  const result = await runTriage(qualifying, day);
  return NextResponse.json({ ...result, day });
}
