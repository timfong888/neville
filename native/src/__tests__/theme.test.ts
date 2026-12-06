import { colors, gradients, fonts, radius, space } from "../theme";

describe("token contract", () => {
  it("night is #0e1020", () => expect(colors.night).toBe("#0e1020"));
  it("nightRaised is #161a30", () => expect(colors.nightRaised).toBe("#161a30"));
  it("violet is #7c5cfc", () => expect(colors.violet).toBe("#7c5cfc"));
  it("blue is #60a5fa", () => expect(colors.blue).toBe("#60a5fa"));
  it("text is white", () => expect(colors.text).toBe("#ffffff"));
  it("danger is #f08a96", () => expect(colors.danger).toBe("#f08a96"));
  it("border is semi-transparent white", () => expect(colors.border).toBe("rgba(255,255,255,0.14)"));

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

  it("fonts.display is Cormorant Garamond 700", () => expect(fonts.display).toBe("CormorantGaramond_700Bold"));
  it("fonts.body is Inter", () => expect(fonts.body).toBe("Inter_400Regular"));
});
