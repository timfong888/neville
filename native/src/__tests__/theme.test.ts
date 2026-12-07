import { colors, gradients, fonts, radius, space } from "../theme";

describe("token contract — premium dark palette (SAT-544)", () => {
  // core premium dark values
  it("night is #0A0A0F (near-black)", () => expect(colors.night).toBe("#0A0A0F"));
  it("nightRaised is #111118 (raised surface)", () => expect(colors.nightRaised).toBe("#111118"));
  it("violet is #3D7EFF (electric blue accent)", () => expect(colors.violet).toBe("#3D7EFF"));
  it("blue is #3D7EFF", () => expect(colors.blue).toBe("#3D7EFF"));
  it("text is warm cream #E8E5DF", () => expect(colors.text).toBe("#E8E5DF"));
  it("muted is #6B6B80", () => expect(colors.muted).toBe("#6B6B80"));
  it("danger is #f08a96", () => expect(colors.danger).toBe("#f08a96"));
  it("border is #1E1E2A", () => expect(colors.border).toBe("#1E1E2A"));

  // alias contracts
  it("backward-compat: bg aliases night", () => expect(colors.bg).toBe(colors.night));
  it("backward-compat: card aliases nightRaised", () => expect(colors.card).toBe(colors.nightRaised));
  it("backward-compat: accent aliases violet", () => expect(colors.accent).toBe(colors.violet));
  it("backward-compat: warn aliases danger", () => expect(colors.warn).toBe(colors.danger));

  it("gradients.action starts with violet", () => expect(gradients.action[0]).toBe(colors.violet));
  it("gradients.action ends with blue", () => expect(gradients.action[1]).toBe(colors.blue));

  it("radius has pill=999", () => expect(radius.pill).toBe(999));
  it("radius has lg=16", () => expect(radius.lg).toBe(16));
  it("space xs=4 sm=8 md=12 lg=16 xl=24", () => {
    expect(space).toEqual({ xs: 4, sm: 8, md: 12, lg: 16, xl: 24 });
  });

  // font families — premium trio
  it("fonts.display is Playfair Display italic", () => expect(fonts.display).toBe("PlayfairDisplay_400Regular_Italic"));
  it("fonts.body is Lora", () => expect(fonts.body).toBe("Lora_400Regular"));
  it("fonts.ui is DM Sans", () => expect(fonts.ui).toBe("DMSans_400Regular"));
});
