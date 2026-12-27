import { Platform } from "react-native";
import Constants from "expo-constants";
import _gitShaFile from "./gitsha.json";

/**
 * The server the app talks to. On a phone: the production site, or EXPO_PUBLIC_API_URL for a preview.
 * On the web: empty, so calls are same-origin and the host rewrites /api to the Next deployment.
 */
export const API_URL = Platform.OS === "web" ? "" : (process.env.EXPO_PUBLIC_API_URL ?? "https://getneville.vercel.app");
export const appVersion = Constants.expoConfig?.version ?? "dev";
// CFBundleVersion of the installed binary. EAS sets it at build time.
export const nativeBuildVersion = Constants.platform?.ios?.buildNumber ?? "dev";
// Priority: manual env override → eas-build-pre-install hook (EAS_BUILD_GIT_COMMIT_HASH) → dev
export const gitSha = process.env.EXPO_PUBLIC_GIT_SHA?.trim() || _gitShaFile.sha?.trim() || "dev";
export const PAYWALL_ENABLED = process.env.EXPO_PUBLIC_PAYWALL === "1";
export const RC_IOS_KEY = process.env.EXPO_PUBLIC_RC_IOS_KEY ?? "";
/** Off in production. Set EXPO_PUBLIC_SHOW_VOICE_MODEL=1 in a testing EAS profile to show provider names in voice rows. */
export const SHOW_VOICE_MODEL = process.env.EXPO_PUBLIC_SHOW_VOICE_MODEL === "1";
