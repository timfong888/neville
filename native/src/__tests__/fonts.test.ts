import { useBrandFonts } from "../fonts";

jest.mock("expo-font", () => ({
  useFonts: jest.fn(),
}));

import { useFonts } from "expo-font";
const mockUseFonts = useFonts as jest.Mock;

describe("useBrandFonts", () => {
  it("returns true when fonts load", () => {
    mockUseFonts.mockReturnValue([true, null]);
    expect(useBrandFonts()).toBe(true);
  });

  it("returns false while fonts are still loading", () => {
    mockUseFonts.mockReturnValue([false, null]);
    expect(useBrandFonts()).toBe(false);
  });

  it("returns true on font error so app never hangs on splash", () => {
    mockUseFonts.mockReturnValue([false, new Error("network failure")]);
    expect(useBrandFonts()).toBe(true);
  });
});
