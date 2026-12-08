import { useFonts } from "expo-font";
import { CormorantGaramond_700Bold } from "@expo-google-fonts/cormorant-garamond";
import { Inter_400Regular } from "@expo-google-fonts/inter";

/** Returns true once brand fonts are loaded or have failed (so the app never hangs on splash). */
export function useBrandFonts(): boolean {
  const [loaded, error] = useFonts({ CormorantGaramond_700Bold, Inter_400Regular });
  return loaded || !!error;
}
