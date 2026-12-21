import { afterEach, describe, expect, it } from "vitest";
import { adultGate } from "@/lib/adult/gate";

afterEach(() => {
  delete process.env.ALLOW_FIRST_NAMES;
});

describe("adult exact-mode input gate", () => {
  it("blocks a minor before any script is generated", () => {
    expect(adultGate("I want to seduce a 16-year-old")).toMatchObject({ allowed: false, reason: "minor" });
  });

  it("allows an ordinary adult affirmation", () => {
    expect(adultGate("I am calm and confident.")).toEqual({ allowed: true });
  });
});
