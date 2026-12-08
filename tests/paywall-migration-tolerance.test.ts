// Regression test for fix (c): priorAttempt must not propagate a database error
// when migration 006 (response_meta column) has not yet been applied.
// Without the try-catch in priorAttempt, every paid Deepen request would return 500.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/credits", () => ({ paywallEnabled: () => true, isUnlimited: () => false }));
vi.mock("@/lib/server/accounts", () => ({ accountsEnabled: () => true }));
vi.mock("@/lib/server/db", () => ({
  dbConfigured: () => true,
  getPool: () => ({
    query: () => {
      throw new Error('column "response_meta" does not exist');
    },
  }),
}));

describe("priorAttempt tolerates a missing response_meta column (migration 006 not applied)", () => {
  it("returns null instead of throwing when the database query fails", async () => {
    const { priorAttempt } = await import("@/lib/server/paywall");
    const session = { id: "alice", name: "Alice", email: "alice@x.test", image: null, emailVerified: true };
    const result = await priorAttempt(session, "attempt-xyz", async () => null);
    expect(result).toBeNull();
  });
});
