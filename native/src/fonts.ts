import { useFonts } from "expo-font";
import { CormorantGaramond_700Bold } from "@expo-google-fonts/cormorant-garamond";
import { Inter_400Regular } from "@expo-google-fonts/inter";

/** Returns true once the brand fonts are loaded. Use in root layout to gate render. */
export function useBrandFonts(): boolean {
  const [loaded] = useFonts({ CormorantGaramond_700Bold, Inter_400Regular });
  return loaded ?? false;
}
