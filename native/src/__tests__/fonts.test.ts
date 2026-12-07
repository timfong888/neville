import * as fs from "fs";
import * as path from "path";
import { useBrandFonts } from "../fonts";

jest.mock("expo-font", () => ({
  useFonts: jest.fn(),
}));

jest.mock("@expo-google-fonts/playfair-display", () => ({
  PlayfairDisplay_400Regular_Italic: 1,
}));
jest.mock("@expo-google-fonts/lora", () => ({ Lora_400Regular: 1 }));
jest.mock("@expo-google-fonts/dm-sans", () => ({ DMSans_400Regular: 1 }));

import { useFonts } from "expo-font";
const mockUseFonts = useFonts as jest.Mock;

describe("useBrandFonts", () => {
  // Data-driven: [description, useFonts return value, expected result]
  const cases: [string, [boolean, null | Error], boolean][] = [
    ["returns true when fonts load",                [true, null],                             true],
    ["returns false while fonts are loading",       [false, null],                            false],
    ["returns true on error (splash never hangs)",  [false, new Error("network failure")],    true],
  ];
  for (const [name, ret, expected] of cases) {
    it(name, () => {
      mockUseFonts.mockReturnValue(ret);
      expect(useBrandFonts()).toBe(expected);
    });
  }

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

describe("no stale font-family references", () => {
  const STALE = "CormorantGaramond_700Bold";
  const srcRoot = path.resolve(__dirname, "../../");
  const extensions = [".ts", ".tsx"];

  function walk(dir: string): string[] {
    return fs.readdirSync(dir).flatMap((entry) => {
      const full = path.join(dir, entry);
      const skip = ["node_modules", ".expo", "__tests__"];
      if (fs.statSync(full).isDirectory() && !skip.includes(entry)) {
        return walk(full);
      }
      return extensions.some((ext) => entry.endsWith(ext)) ? [full] : [];
    });
  }

  it("no source file still hardcodes CormorantGaramond_700Bold", () => {
    const offenders = walk(srcRoot).filter((file) =>
      fs.readFileSync(file, "utf8").includes(STALE),
    );
    expect(offenders).toEqual([]);
  });
});
