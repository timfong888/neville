import { Platform } from "react-native";
import { createApi } from "@/lib/api/client";
import { ADULT_VOICE_OFF_HEADERS } from "@/lib/adult/voiceContract";
import { adultVoiceOff } from "./adultVoice";
import { sessionHeaders } from "./auth";
import { anonymousId } from "./anonymousId";
import { API_URL } from "./config";

export { API_URL, appVersion } from "./config";

export const api = createApi({
  baseUrl: API_URL,
  // Preserve the session and Origin while identifying anonymous requests from this device.
  headers: async () => ({
    ...(await sessionHeaders()),
    "X-Neville-Anonymous-Id": await anonymousId(),
    ...((await adultVoiceOff()) ? ADULT_VOICE_OFF_HEADERS : {}),
  }),
  // On a phone the cookie is sent by hand, so the cookie jar must not add a second one. On the web the jar is the cookie.
  credentials: Platform.OS === "web" ? "same-origin" : "omit",
});
