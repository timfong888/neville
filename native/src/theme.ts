// Design tokens — single source of truth. All screens import from here.

export const darkColors = {
  night: "#0e1020",
  nightRaised: "#161a30",
  violet: "#7c5cfc",
  blue: "#60a5fa",
  muted: "#8e9bb5",
  text: "#ffffff",
  danger: "#f08a96",
  border: "rgba(255,255,255,0.14)",
  // aliases
  bg: "#0e1020",
  card: "#161a30",
  line: "rgba(255,255,255,0.14)",
  accent: "#7c5cfc",
  accentInk: "#ffffff",
  accentText: "#60a5fa",
  slate: "#384c62",
  good: "#58c98d",
  warn: "#f08a96",
  // platform tokens
  appleBg: "#ffffff",
  appleInk: "#000000",
  // overlay tokens
  overlay: "rgba(0,0,0,0.6)" as const,
  accentFaint: "rgba(124,92,252,0.15)" as const,
} as const;

export const lightColors = {
  night: "#F7F5FF",
  nightRaised: "#ffffff",
  violet: "#6C46FF",
  blue: "#0943FA",
  muted: "#8A9A87",
  text: "#001028",
  danger: "#C0392B",
  border: "rgba(0,16,40,0.14)",
  // aliases
  bg: "#F7F5FF",
  card: "#ffffff",
  line: "rgba(0,16,40,0.14)",
  accent: "#6C46FF",
  accentInk: "#ffffff",
  accentText: "#6C46FF",
  slate: "#D6CAFF",
  good: "#2D7A5A",
  warn: "#C0392B",
  // platform tokens
  appleBg: "#ffffff",
  appleInk: "#000000",
  // overlay tokens
  overlay: "rgba(0,16,40,0.4)" as const,
  accentFaint: "rgba(108,70,255,0.12)" as const,
} as const;

/** Dark tokens re-exported as default; use ThemeContext for dynamic theming. */
export const colors = darkColors;

export const darkGradients = {
  background: ["#0e1020", "#0d0f1e"] as const,
  action: ["#7c5cfc", "#60a5fa"] as const,
  hero: ["#0e1020", "#1a1040"] as const,
  danger: ["#f08a96", "#e05060"] as const,
} as const;

export const lightGradients = {
  background: ["#F7F5FF", "#EEF0FF"] as const,
  action: ["#6C46FF", "#0943FA"] as const,
  hero: ["#EDE5FF", "#D6CAFF"] as const,
  danger: ["#FFF0F0", "#FFD6D6"] as const,
} as const;

/** Dark gradients re-exported as default; use ThemeContext for dynamic theming. */
export const gradients = darkGradients;

export const radius = { sm: 8, md: 12, lg: 16, pill: 999 } as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;

export const fonts = {
  display: "CormorantGaramond_700Bold",
  body: "Inter_400Regular",
} as const;

export const type = {
  h1: { color: colors.text, fontSize: 28, fontWeight: "600" as const, lineHeight: 34 },
  h2: { color: colors.text, fontSize: 20, fontWeight: "600" as const, lineHeight: 26 },
  body: { color: colors.text, fontSize: 16, lineHeight: 25 },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
} as const;
