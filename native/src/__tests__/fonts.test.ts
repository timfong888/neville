import { useBrandFonts } from "../fonts";

jest.mock("expo-font", () => ({
  useFonts: jest.fn(),
}));

jest.mock("@expo-google-fonts/playfair-display", () => ({
  PlayfairDisplay_400Regular_Italic: 1,
}));
jest.mock("@expo-google-fonts/lora", () => ({
  Lora_400Regular: 1,
}));
jest.mock("@expo-google-fonts/dm-sans", () => ({
  DMSans_400Regular: 1,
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

  it("loads all three premium font families", () => {
    mockUseFonts.mockReturnValue([true, null]);
    useBrandFonts();
    expect(mockUseFonts).toHaveBeenCalledWith(
      expect.objectContaining({
        PlayfairDisplay_400Regular_Italic: expect.anything(),
        Lora_400Regular: expect.anything(),
        DMSans_400Regular: expect.anything(),
      }),
    );
  });
});
