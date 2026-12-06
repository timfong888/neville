// Design tokens — single source of truth. All screens import from here.
export const colors = {
  // brand palette
  night: "#0e1020",
  nightRaised: "#161a30",
  violet: "#7c5cfc",
  blue: "#60a5fa",
  muted: "#8e9bb5",
  text: "#ffffff",
  danger: "#f08a96",
  border: "rgba(255,255,255,0.14)",
  // backward-compat aliases so existing screens need no changes
  bg: "#0e1020",
  card: "#161a30",
  line: "rgba(255,255,255,0.14)",
  accent: "#7c5cfc",
  accentInk: "#ffffff",
  accentText: "#60a5fa",
  slate: "#384c62",
  good: "#58c98d",
  warn: "#f08a96",
} as const;

export const gradients = {
  background: ["#0e1020", "#0d0f1e"] as const,
  action: ["#7c5cfc", "#60a5fa"] as const,
  hero: ["#0e1020", "#1a1040"] as const,
  danger: ["#f08a96", "#e05060"] as const,
} as const;

export const radius = { sm: 8, md: 12, lg: 16, pill: 999 } as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;

export const fonts = {
  display: "CormorantGaramond_700Bold",
  body: "Inter_400Regular",
} as const;

export const type = {
  h1: { color: colors.text, fontSize: 28, fontWeight: "600" as const, lineHeight: 34, fontFamily: fonts.display },
  h2: { color: colors.text, fontSize: 20, fontWeight: "600" as const, lineHeight: 26, fontFamily: fonts.display },
  body: { color: colors.text, fontSize: 16, lineHeight: 25, fontFamily: fonts.body },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20, fontFamily: fonts.body },
} as const;
