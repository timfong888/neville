import { readFileSync } from "fs";
import { describe, it, expect } from "vitest";

const listing = JSON.parse(
  readFileSync(new URL("../store/ios/listing-final.json", import.meta.url), "utf-8")
);

describe("store/ios/listing-final.json", () => {
  it("subtitle is the Tim-approved value", () => {
    expect(listing.appInfo.subtitle).toBe("Speak Your Wish, Hear It Back");
  });

  it("subtitle fits the App Store 30-character limit", () => {
    expect(listing.appInfo.subtitle.length).toBeLessThanOrEqual(30);
  });
});
