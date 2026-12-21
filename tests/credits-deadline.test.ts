import { describe, expect, it, vi } from "vitest";
import { timeoutAnswer } from "@/lib/server/paywall";

vi.mock("server-only", () => ({}));

describe("credit deadline", () => {
  it("refunds a charged credit when the deadline passes", async () => {
    let refunds = 0;
    const state = {
      charged: {
        left: "1",
        refund: async () => {
          refunds++;
          return true;
        },
        fulfil: async () => undefined,
      },
    };

    const res = await timeoutAnswer(state);

    expect(res.status).toBe(504);
    expect(await res.json()).toMatchObject({ code: "timeout", creditReturned: true });
    expect(refunds).toBe(1);
  });
});
