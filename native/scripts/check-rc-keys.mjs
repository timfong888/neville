#!/usr/bin/env node
// EAS pre-install hook (the `eas-build-pre-install` script in package.json): validates the RevenueCat
// key per build profile. A production or testing iOS build ships with EXPO_PUBLIC_PAYWALL=1, so it must
// carry a real 'appl_' key; without one every buy would fail at the store call.

const profile = process.env.EAS_BUILD_PROFILE ?? "";
const platform = process.env.EAS_BUILD_PLATFORM ?? "";
const iosKey = process.env.EXPO_PUBLIC_RC_IOS_KEY ?? "";

const liveProfiles = ["production", "testing"];
const live = platform === "ios" && liveProfiles.includes(profile);

function fail(message, hint) {
  console.error(`[check-rc-keys] FAIL: ${message}`);
  console.error(`  ${hint}`);
  process.exit(1);
}

if (live && !iosKey) {
  fail(
    `EXPO_PUBLIC_RC_IOS_KEY is not set for a ${profile} build, but the paywall is on (EXPO_PUBLIC_PAYWALL=1).`,
    "Set it as an EAS environment variable (RevenueCat dashboard → Apps → iOS → Public API key, 'appl_...').",
  );
}
if (live && iosKey.startsWith("test_")) {
  fail(
    `EXPO_PUBLIC_RC_IOS_KEY starts with "test_" in a ${profile} build.`,
    "Set an 'appl_...' key (from RevenueCat dashboard → Apps → iOS → Public API key).",
  );
}
if (live && !iosKey.startsWith("appl_")) {
  fail(
    `EXPO_PUBLIC_RC_IOS_KEY format invalid for ${profile} build.`,
    `Got: ${iosKey.slice(0, 8)}... — expected a key starting with 'appl_'.`,
  );
}

console.log(
  `[check-rc-keys] OK  profile=${profile || "(none)"}  platform=${platform || "(none)"}  ` +
  `ios_key=${iosKey ? iosKey.slice(0, 8) + "…" : "(not set)"}`,
);
