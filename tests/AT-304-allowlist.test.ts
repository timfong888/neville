import { afterEach, describe, expect, it, vi } from "vitest";
import { adultTierEnabled, isAdultTierUser } from "@/lib/adult/tier";

vi.mock("server-only", () => ({}));


afterEach(() => {
  delete process.env.ADULT_TIER_ENABLED;
  delete process.env.ADULT_TIER_EMAILS;
});

describe("AT-304 adult allowlist", () => {
  it("normalizes configured addresses while the tier is enabled", () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "tim@example.com, other@example.com";

    expect(adultTierEnabled()).toBe(true);
    expect(isAdultTierUser(" Tim@Example.com ")).toBe(true);
  });

  it("does not allow an address when the tier is disabled", () => {
    process.env.ADULT_TIER_EMAILS = "tim@example.com";

    expect(isAdultTierUser("tim@example.com")).toBe(false);
  });
});