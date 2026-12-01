// Minimal stub for react-native so Button.tsx and other native-only
// components can be imported in Vitest without Rolldown hitting Flow syntax.
export const Pressable = (p: unknown) => p;
export const Text = (p: unknown) => p;
export const View = (p: unknown) => p;
export const StyleSheet = {
  create: <T extends Record<string, unknown>>(s: T): T => s,
  flatten: (s: unknown) => s,
};
export const AppState = { addEventListener: () => ({ remove: () => {} }) };
export const Platform = { OS: "ios", select: (m: { ios?: unknown; default: unknown }) => m.ios ?? m.default };
export const Share = { share: async () => ({ action: "sharedAction" }) };
export const TextInput = (p: unknown) => p;
export const AccessibilityInfo = { announceForAccessibility: (_msg: string) => {} };
