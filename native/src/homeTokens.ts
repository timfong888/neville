// Dark-immersive design tokens for the Home screen.
// The foundation child writes the canonical set into theme.ts; until then these live here.
// Orchestrator note: night, nightRaised, violet, blue, muted, border are needed in theme.ts.
export const hc = {
  night: "#0e1020",
  nightRaised: "#161a30",
  violet: "#7c5cfc",
  blue: "#60a5fa",
  muted: "#8e9bb5",
  text: "#ffffff",
  border: "rgba(255,255,255,0.14)",
} as const;

// Two-stop gradient pairs for use as layered Views (no expo-linear-gradient needed).
export const hg = {
  bg0: "#0e1020",    // night base
  bg1: "#1a0640",    // deep indigo tint at top
  hero0: "#200a50",  // hero card top
  hero1: "#0e1020",  // hero card bottom → night
} as const;
