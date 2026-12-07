import { useFonts } from "expo-font";
import { PlayfairDisplay_400Regular_Italic } from "@expo-google-fonts/playfair-display";
import { Lora_400Regular } from "@expo-google-fonts/lora";
import { DMSans_400Regular } from "@expo-google-fonts/dm-sans";

/** Returns true once brand fonts are loaded or have failed (so the app never hangs on splash). */
export function useBrandFonts(): boolean {
  const [loaded, error] = useFonts({
    PlayfairDisplay_400Regular_Italic,
    Lora_400Regular,
    DMSans_400Regular,
  });
  return loaded || !!error;
}
