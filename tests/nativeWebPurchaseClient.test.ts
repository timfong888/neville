// Tests for the web (browser) purchaseClient stub.
// These tests FAIL on the original implementation at e9206e1 where purchase() and restore() throw.
import { describe, expect, it } from "vitest";
import { purchaseClient } from "../native/src/paywall/purchaseClient";

describe("web purchaseClient", () => {
  it("platform is 'web'", () => {
    expect(purchaseClient.platform).toBe("web");
  });

  it("purchase never throws — returns cancelled", async () => {
    await expect(purchaseClient.purchase("first_recording")).resolves.toBe("cancelled");
    await expect(purchaseClient.purchase("pack5")).resolves.toBe("cancelled");
  });

  it("restore never throws — resolves silently", async () => {
    await expect(purchaseClient.restore()).resolves.toBeUndefined();
  });

  it("getPrices returns empty object", async () => {
    await expect(purchaseClient.getPrices()).resolves.toEqual({});
  });
});
