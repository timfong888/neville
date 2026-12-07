import { createContext, useContext, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import { darkColors, lightColors, darkGradients, lightGradients, type } from "./theme";
import type { AppearanceMode } from "./seams/settingsCore";

export type ThemeColors = { [K in keyof typeof darkColors]: string };
export type ThemeGradients = { [K in keyof typeof darkGradients]: readonly [string, string] };

type FontWeight = "100" | "200" | "300" | "400" | "500" | "600" | "700" | "800" | "900" | "bold" | "normal";
type TextStyle = { color: string; fontSize: number; fontWeight?: FontWeight; lineHeight: number };
export type ThemeType = { h1: TextStyle; h2: TextStyle; body: TextStyle; muted: TextStyle };

export type Theme = {
  colors: ThemeColors;
  gradients: ThemeGradients;
  type: ThemeType;
  scheme: "dark" | "light";
};

const dark: Theme = { colors: darkColors, gradients: darkGradients, type, scheme: "dark" };
const light: Theme = {
  colors: lightColors,
  gradients: lightGradients,
  type: {
    h1: { color: lightColors.text, fontSize: 28, fontWeight: "600" as const, lineHeight: 34 },
    h2: { color: lightColors.text, fontSize: 20, fontWeight: "600" as const, lineHeight: 26 },
    body: { color: lightColors.text, fontSize: 16, lineHeight: 25 },
    muted: { color: lightColors.muted, fontSize: 14, lineHeight: 20 },
  },
  scheme: "light",
};

const ThemeContext = createContext<Theme>(dark);

export function AppearanceProvider({ mode, children }: { mode: AppearanceMode; children: ReactNode }) {
  const device = useColorScheme();
  const resolved = mode === "system" ? (device === "light" ? "light" : "dark") : mode;
  return <ThemeContext.Provider value={resolved === "light" ? light : dark}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  return useContext(ThemeContext);
}
