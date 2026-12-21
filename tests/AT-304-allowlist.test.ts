// @ts-nocheck
import { describe, expect, it } from "vitest";
import { isAdultTierUser } from "@/lib/adult/tier";
describe("AT-304 adult allowlist", () => {
  it("normalizes configured addresses", () => {
    process.env.ADULT_TIER_EMAILS = "tim@example.com";
    expect(isAdultTierUser(" Tim@Example.com ")).toBe(true);