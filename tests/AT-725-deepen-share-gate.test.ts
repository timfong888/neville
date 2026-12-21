// @ts-nocheck
import { describe, expect, it } from "vitest";
import { findMinorAgeLine } from "@/lib/rerecord";
describe("AT-725 share policy", () => {
  it("recognizes a stated minor age", () => {
    expect(findMinorAgeLine(["A 17-year-old is here."])).toBe(0);