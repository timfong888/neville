// Verifies that the MemoryLedger's in-process dedup logic works:
// two record calls with the same attempt_id produce exactly one entry.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { MemoryLedger, setLedger } from "@/lib/server/ledger";

let testLedger: MemoryLedger;

beforeEach(() => {
  testLedger = new MemoryLedger();
  setLedger(testLedger);
});

describe("ledger dedup on retry", () => {
  it("two records with the same attempt_id produce one entry", async () => {
    const { record } = await import("@/lib/server/ledger");
    await record({ route: "rerecord", kind: "speech", model: "m", voiceId: "v", chars: 10, estUsd: 0.001, attempt_id: "7" });
    await record({ route: "rerecord", kind: "speech", model: "m", voiceId: "v", chars: 10, estUsd: 0.001, attempt_id: "7" });
    const entries = await testLedger.recent(100);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ route: "rerecord", kind: "speech", model: "m", attempt_id: "7" });
  });

  it("two different models in one attempt each get one entry, not doubled on retry", async () => {
    const { record } = await import("@/lib/server/ledger");
    await record({ route: "rerecord", kind: "speech", model: "model-a", voiceId: "v", chars: 10, estUsd: null, ok: false, attempt_id: "7" });
    await record({ route: "rerecord", kind: "speech", model: "model-b", voiceId: "v", chars: 10, estUsd: 0.001, attempt_id: "7" });
    // Retry both
    await record({ route: "rerecord", kind: "speech", model: "model-a", voiceId: "v", chars: 10, estUsd: null, ok: false, attempt_id: "7" });
    await record({ route: "rerecord", kind: "speech", model: "model-b", voiceId: "v", chars: 10, estUsd: 0.001, attempt_id: "7" });
    const entries = await testLedger.recent(100);
    expect(entries).toHaveLength(2);
    const models = entries.map((e) => e.model);
    expect(models).toContain("model-a");
    expect(models).toContain("model-b");
  });
});
