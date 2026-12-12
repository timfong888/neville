#!/usr/bin/env node
/**
 * Verifies the watch spike configuration is structurally correct.
 * Run: node scripts/verify-watch-spike.mjs
 */
import { readFileSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let pass = 0;
let fail = 0;

function check(label, condition, hint = "") {
  if (condition) {
    console.log("  ✓", label);
    pass++;
  } else {
    console.error("  ✗", label, hint ? `(${hint})` : "");
    fail++;
  }
}

console.log("\n── Watch spike: config validation ──\n");

// 1. @bacons/apple-targets installed
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
check(
  "@bacons/apple-targets in dependencies",
  !!pkg.dependencies["@bacons/apple-targets"],
  "run: npm install @bacons/apple-targets"
);

// 2. watch-connectivity local module present
check(
  "watch-connectivity in dependencies",
  !!pkg.dependencies["watch-connectivity"],
  "add 'watch-connectivity': 'file:./modules/watch-connectivity'"
);

// 3. app.json has the plugin
const appJson = JSON.parse(readFileSync(join(root, "app.json"), "utf8"));
const plugins = appJson.expo.plugins ?? [];
check(
  "@bacons/apple-targets plugin in app.json",
  plugins.some((p) => p === "@bacons/apple-targets" || (Array.isArray(p) && p[0] === "@bacons/apple-targets")),
  "add '@bacons/apple-targets' to expo.plugins"
);
// watch-connectivity is a native module autolinked via podspec — no plugin entry needed

// 4. watch target files exist
const watchDir = join(root, "targets", "watch");
const requiredFiles = [
  "expo-target.config.js",
  "Info.plist",
  "App.swift",
  "ContentView.swift",
  "WatchSessionManager.swift",
];
for (const f of requiredFiles) {
  check(`targets/watch/${f} exists`, existsSync(join(watchDir, f)));
}

// 5. expo-target.config has type "watch"; background audio comes from Info.plist
const targetCfg = (await import(join(watchDir, "expo-target.config.js"))).default;
check(
  "expo-target.config.js type === 'watch'",
  targetCfg.type === "watch",
  `got: ${targetCfg.type}`
);

// @bacons/apple-targets v5 ignores infoPlist for watch targets; the capability must be
// in a physical Info.plist supplied in the target directory.
const infoPlistPath = join(watchDir, "Info.plist");
check(
  "targets/watch/Info.plist exists",
  existsSync(infoPlistPath),
  "required for UIBackgroundModes: audio"
);
const infoPlistContent = existsSync(infoPlistPath) ? readFileSync(infoPlistPath, "utf8") : "";
check(
  "Info.plist contains UIBackgroundModes audio",
  infoPlistContent.includes("UIBackgroundModes") && infoPlistContent.includes("<string>audio</string>"),
  "required for screen-off Bluetooth playback"
);

// 6. Watch module files exist
const modDir = join(root, "modules", "watch-connectivity");
for (const f of ["package.json", "expo-module.config.json", "watch-connectivity.podspec", "WatchConnectivityModule.swift", "index.ts"]) {
  check(`modules/watch-connectivity/${f} exists`, existsSync(join(modDir, f)));
}

console.log(`\n${"─".repeat(42)}`);
console.log(`  ${pass} passed  ${fail} failed\n`);
if (fail > 0) process.exit(1);
