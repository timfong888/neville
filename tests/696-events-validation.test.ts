// Regression for PR #696: reason_code must be on the allowlist and attempt_id
// must match UUID v4 before being forwarded to Redis / GitHub triage.
// These tests fail on the pre-fix code that accepted arbitrary strings.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@vercel/functions", () => ({ waitUntil: vi.fn() }));

const mockAccountFailure = vi.fn();
vi.mock("@/lib/server/alertFailure", () => ({
  accountFailureThreshold: (...args: unknown[]) => mockAccountFailure(...args),
}));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: vi.fn() }));

let POST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  ({ POST } = await import("@/app/api/events/route"));
});

beforeEach(() => {
  mockAccountFailure.mockClear();
});

function makeReq(body: unknown): Request {
  return new Request("https://neville.test/api/events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("696 — events route: reason_code validation", () => {
  it("passes known reason_code 'network_error' through unchanged", async () => {
    await POST(makeReq({ event: "attempt_failed", reason_code: "network_error" }));
    expect(mockAccountFailure).toHaveBeenCalledWith(
      "manifest_network",
      expect.objectContaining({ reason: "network_error" }),
    );
  });

  it("replaces an unknown reason_code with 'network'", async () => {
    await POST(makeReq({ event: "attempt_failed", reason_code: "__proto__injection" }));
    expect(mockAccountFailure).toHaveBeenCalledWith(
      "manifest_network",
      expect.objectContaining({ reason: "network" }),
    );
  });

  it("replaces an overlong reason_code with 'network'", async () => {
    await POST(makeReq({ event: "attempt_failed", reason_code: "x".repeat(500) }));
    expect(mockAccountFailure).toHaveBeenCalledWith(
      "manifest_network",
      expect.objectContaining({ reason: "network" }),
    );
  });
});

describe("696 — events route: attempt_id validation", () => {
  it("passes a valid UUID v4 attempt_id through unchanged", async () => {
    const uuid = "a1b2c3d4-e5f6-4789-8abc-b1c2d3e4f5a6";
    await POST(makeReq({ event: "attempt_failed", attempt_id: uuid }));
    expect(mockAccountFailure).toHaveBeenCalledWith(
      "manifest_network",
      expect.objectContaining({ attempt_id: uuid }),
    );
  });

  it("drops an attempt_id that does not match UUID v4", async () => {
    await POST(makeReq({ event: "attempt_failed", attempt_id: "not-a-valid-uuid" }));
    expect(mockAccountFailure).toHaveBeenCalledWith(
      "manifest_network",
      expect.objectContaining({ attempt_id: undefined }),
    );
  });

  it("drops an overlong attempt_id", async () => {
    await POST(makeReq({ event: "attempt_failed", attempt_id: "a".repeat(500) }));
    expect(mockAccountFailure).toHaveBeenCalledWith(
      "manifest_network",
      expect.objectContaining({ attempt_id: undefined }),
    );
  });
});
