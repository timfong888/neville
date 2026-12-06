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
  // home screen gradient layers
  bgTint: "#1a0640",
  heroBg: "#200a50",
} as const;

export const lightColors = {
  // warm ivory — approved "warm serif light" direction (issue #544 player-b)
  night: "#F2EDE3",        // warm ivory surface
  nightRaised: "#FDF8F0",  // card surface — slightly lighter ivory
  violet: "#1A5FE0",       // electric blue = icon's single dot, deepened for warm bg
  blue: "#1A5FE0",
  muted: "#8C7055",        // warm muted brown
  text: "#1C1409",         // warm dark ink
  danger: "#C0392B",
  border: "rgba(28,20,9,0.14)",
  // aliases
  bg: "#F2EDE3",
  card: "#FDF8F0",
  line: "rgba(28,20,9,0.14)",
  accent: "#1A5FE0",
  accentInk: "#ffffff",
  accentText: "#1A5FE0",
  slate: "#D4C8B4",        // warm tan
  good: "#2E6B45",
  warn: "#C0392B",
  // platform tokens
  appleBg: "#ffffff",
  appleInk: "#000000",
  // overlay tokens
  overlay: "rgba(28,20,9,0.4)" as const,
  accentFaint: "rgba(26,95,224,0.12)" as const,
  // home screen gradient layers
  bgTint: "#E8E0D4",
  heroBg: "#EAE0D0",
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
  background: ["#F2EDE3", "#E8E0D4"] as const,   // warm ivory to slightly deeper
  action: ["#1A5FE0", "#3D7EFF"] as const,       // blue gradient
  hero: ["#EAE0D0", "#F2EDE3"] as const,         // warm card surface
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
