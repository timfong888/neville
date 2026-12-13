// Regression for PR #696: the hourly cron at /api/cron/triage-failures reads
// manifest_network:* counts and opens triage tickets for reasons at or above
// FAILURE_ALERT_THRESHOLD, authenticated by CRON_SECRET.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// Controlled failure-store reader
const mockFailureSummaryRedis = vi.fn();
vi.mock("@/lib/server/failureStore", () => ({
  failureSummaryRedis: (...args: unknown[]) => mockFailureSummaryRedis(...args),
  todayUTC: () => "2026-12-13",
}));

// Controlled triage writer
const mockRunTriage = vi.fn();
vi.mock("@/lib/server/triage", () => ({
  runTriage: (...args: unknown[]) => mockRunTriage(...args),
}));

let GET: (req: Request) => Promise<Response>;

beforeAll(async () => {
  process.env.CRON_SECRET = "test-cron-secret";
  process.env.FAILURE_ALERT_THRESHOLD = "5";
  ({ GET } = await import("@/app/api/cron/triage-failures/route"));
});

afterEach(() => {
  mockFailureSummaryRedis.mockClear();
  mockRunTriage.mockClear();
});

function makeReq(opts: { auth?: string } = {}): Request {
  const auth = opts.auth ?? `Bearer test-cron-secret`;
  return new Request("https://neville.test/api/cron/triage-failures", {
    headers: { authorization: auth },
  });
}

describe("696 — triage-failures cron: auth", () => {
  it("returns 401 when Authorization header is missing", async () => {
    const req = new Request("https://neville.test/api/cron/triage-failures");
    const res = await GET(req);
    expect(res.status).toBe(401);
    expect(mockRunTriage).not.toHaveBeenCalled();
  });

  it("returns 401 when Authorization header is wrong", async () => {
    const res = await GET(makeReq({ auth: "Bearer wrong-secret" }));
    expect(res.status).toBe(401);
    expect(mockRunTriage).not.toHaveBeenCalled();
  });
});

describe("696 — triage-failures cron: threshold logic", () => {
  it("does not call runTriage when all counts are below threshold", async () => {
    mockFailureSummaryRedis.mockResolvedValue({
      "manifest_network:network_error": { count: 3, sampleIds: [] },
      "manifest_network:network": { count: 1, sampleIds: [] },
    });
    const res = await GET(makeReq());
    expect(res.status).toBe(200);
    const body = await res.json() as { created: unknown[]; skipped: unknown[] };
    expect(body.created).toHaveLength(0);
    expect(mockRunTriage).not.toHaveBeenCalled();
  });

  it("calls runTriage with reasons at or above threshold", async () => {
    mockFailureSummaryRedis.mockResolvedValue({
      "manifest_network:network_error": { count: 5, sampleIds: ["id1", "id2"] },
      "manifest_network:timeout": { count: 2, sampleIds: [] },
    });
    mockRunTriage.mockResolvedValue({ created: [{ reason: "manifest_network:network_error", issueUrl: "https://github.com/timfong888/neville/issues/999", issueNumber: 999 }], skipped: [] });

    const res = await GET(makeReq());
    expect(res.status).toBe(200);
    expect(mockRunTriage).toHaveBeenCalledOnce();
    const [summary] = mockRunTriage.mock.calls[0] as [Record<string, unknown>, string];
    expect(summary).toHaveProperty("manifest_network:network_error");
    expect(summary).not.toHaveProperty("manifest_network:timeout"); // below threshold
  });

  it("does not call runTriage for non-manifest_network reasons above threshold", async () => {
    mockFailureSummaryRedis.mockResolvedValue({
      "script_failed:timeout": { count: 10, sampleIds: [] },      // wrong prefix — excluded
      "manifest_network:network_error": { count: 2, sampleIds: [] }, // below threshold — excluded
    });
    const res = await GET(makeReq());
    expect(res.status).toBe(200);
    expect(mockRunTriage).not.toHaveBeenCalled();
  });

  it("is idempotent: running twice opens only one issue", async () => {
    mockFailureSummaryRedis.mockResolvedValue({
      "manifest_network:network_error": { count: 7, sampleIds: ["id1"] },
    });
    // First run: creates the issue
    mockRunTriage.mockResolvedValueOnce({
      created: [{ reason: "manifest_network:network_error", issueUrl: "https://github.com/timfong888/neville/issues/42", issueNumber: 42 }],
      skipped: [],
    });
    // Second run: issue already exists, so skipped
    mockRunTriage.mockResolvedValueOnce({
      created: [],
      skipped: [{ reason: "manifest_network:network_error", existingUrl: "https://github.com/timfong888/neville/issues/42" }],
    });

    const res1 = await GET(makeReq());
    const res2 = await GET(makeReq());

    const body1 = await res1.json() as { created: unknown[] };
    const body2 = await res2.json() as { created: unknown[]; skipped: unknown[] };
    expect(body1.created).toHaveLength(1);
    expect(body2.created).toHaveLength(0);
    expect(body2.skipped).toHaveLength(1);
    expect(mockRunTriage).toHaveBeenCalledTimes(2); // called both times, but only creates once
  });
});
