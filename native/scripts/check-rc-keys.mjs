#!/usr/bin/env node
// EAS pre-install hook: validates RevenueCat key format per build profile.
// Fails production/testing builds that carry a test_ key or a malformed iOS key.

const profile = process.env.EAS_BUILD_PROFILE ?? "";
const platform = process.env.EAS_BUILD_PLATFORM ?? "";
const iosKey = process.env.EXPO_PUBLIC_RC_IOS_KEY ?? "";

const liveProfiles = ["production", "testing"];

if (platform === "ios" && iosKey) {
  if (liveProfiles.includes(profile) && iosKey.startsWith("test_")) {
    console.error(`[check-rc-keys] FAIL: EXPO_PUBLIC_RC_IOS_KEY starts with "test_" in a ${profile} build.`);
    console.error("  Set an 'appl_...' key (from RevenueCat dashboard → Apps → iOS → Public API key).");
    process.exit(1);
  }
  if (liveProfiles.includes(profile) && !iosKey.startsWith("appl_")) {
    console.error(`[check-rc-keys] FAIL: EXPO_PUBLIC_RC_IOS_KEY format invalid for ${profile} build.`);
    console.error(`  Got: ${iosKey.slice(0, 8)}... — expected a key starting with 'appl_'.`);
    process.exit(1);
  }
}

if (platform === "ios" && liveProfiles.includes(profile) && !iosKey) {
  console.warn("[check-rc-keys] WARN: EXPO_PUBLIC_RC_IOS_KEY is not set — paywall will be inert.");
}

console.log(
  `[check-rc-keys] OK  profile=${profile || "(none)"}  platform=${platform || "(none)"}  ` +
  `ios_key=${iosKey ? iosKey.slice(0, 8) + "…" : "(not set)"}`,
);
