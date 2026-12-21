import { afterEach, describe, expect, it, vi } from "vitest";
import { voiceBudget } from "@/lib/server/paywall";

vi.mock("server-only", () => ({}));

afterEach(() => {
  vi.restoreAllMocks();
});

describe("credit voice budget", () => {
  it("reserves time for the refund and ledger work", () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000);

    expect(voiceBudget({ deadlineAt: 10_000 }, 20_000)).toBe(7_000);
  });

  it("does not start a voice call with less than three seconds available", () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000);

    expect(voiceBudget({ deadlineAt: 5_999 }, 20_000)).toBeNull();
  });
});
