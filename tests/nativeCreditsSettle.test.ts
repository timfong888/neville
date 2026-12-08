// After a store purchase the credits arrive through the RevenueCat webhook, a moment after the store confirms
// the sale (#444). settleCreditsAfterPurchase polls GET /api/credits until the balance has risen, so the next
// record tap does not answer 402 and reopen the paywall against a purchase that already went through.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { mockCredits } = vi.hoisted(() => ({ mockCredits: vi.fn() }));
vi.mock("@/native/src/api", () => ({ api: { credits: mockCredits } }));

const noSleep = async () => {};
const response = (balance: number) => ({ balance, unlimited: false, paywallEnabled: true, signInRequired: true, packs: [] });

let settleCreditsAfterPurchase: typeof import("@/native/src/creditsStore").settleCreditsAfterPurchase;

beforeAll(async () => {
  ({ settleCreditsAfterPurchase } = await import("@/native/src/creditsStore"));
});

beforeEach(() => mockCredits.mockReset());

describe("settleCreditsAfterPurchase", () => {
  it("stops as soon as the balance has risen above what it was before the purchase", async () => {
    mockCredits.mockResolvedValueOnce(response(0)).mockResolvedValueOnce(response(0)).mockResolvedValueOnce(response(5));
    const settled = await settleCreditsAfterPurchase(0, { attempts: 10, sleep: noSleep });
    expect(settled).toBe(true);
    expect(mockCredits).toHaveBeenCalledTimes(3);
  });

  it("gives up after the configured attempts when the webhook has not landed", async () => {
    mockCredits.mockResolvedValue(response(0));
    const settled = await settleCreditsAfterPurchase(0, { attempts: 4, sleep: noSleep });
    expect(settled).toBe(false);
    expect(mockCredits).toHaveBeenCalledTimes(4);
  });

  it("keeps polling through a failed read", async () => {
    mockCredits.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(response(6));
    const settled = await settleCreditsAfterPurchase(5, { attempts: 3, sleep: noSleep });
    expect(settled).toBe(true);
    expect(mockCredits).toHaveBeenCalledTimes(2);
  });

  it("waits between attempts, not after the last one", async () => {
    mockCredits.mockResolvedValue(response(1));
    const sleep = vi.fn(async () => {});
    await settleCreditsAfterPurchase(1, { attempts: 3, intervalMs: 1500, sleep });
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(1500);
  });
});
