#!/usr/bin/env node
/**
 * Verifies the watch spike configuration is structurally correct.
 * Run: node scripts/verify-watch-spike.mjs
 */
import { readFileSync, existsSync } from "fs";
import { execFileSync } from "child_process";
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

// 5b. App icon: the watch bundle needs its own asset catalog and CFBundleIconName, or App Store
// Connect rejects the upload (90713 / 90391 on build 211). @bacons/apple-targets v5 only sets
// ASSETCATALOG_COMPILER_APPICON_NAME on the watch target when `icon` is in the target config, and
// then writes Assets.xcassets/AppIcon.appiconset into the target folder at prebuild.
check(
  "expo-target.config.js sets icon",
  typeof targetCfg.icon === "string" && targetCfg.icon.length > 0,
  "add icon: '../../assets/icon.png'"
);
check(
  "icon file resolves",
  typeof targetCfg.icon === "string" && existsSync(join(watchDir, targetCfg.icon)),
  `not found: ${targetCfg.icon}`
);
check(
  "targets/watch/Assets.xcassets/AppIcon.appiconset/Contents.json exists",
  existsSync(join(watchDir, "Assets.xcassets", "AppIcon.appiconset", "Contents.json")),
  "run: npx expo prebuild -p ios --no-install"
);
check(
  "no second asset catalog with an AppIcon set (Images.xcassets)",
  !existsSync(join(watchDir, "Images.xcassets")),
  "two AppIcon sets make actool fail"
);
check(
  "Info.plist marks a single-target watch app (WKApplication, not WKWatchKitApp)",
  infoPlistContent.includes("<key>WKApplication</key>") && !infoPlistContent.includes("<key>WKWatchKitApp</key>"),
  "WKWatchKitApp is the legacy WatchKit-extension layout"
);
check(
  "Info.plist names CFBundleIconName",
  infoPlistContent.includes("<key>CFBundleIconName</key>"),
  "App Store Connect error 90713"
);
// When a prebuild output is present, read the real answer from the Xcode project: every watchOS
// build configuration must carry the app icon setting.
const pbx = join(root, "ios", "Neville.xcodeproj", "project.pbxproj");
if (existsSync(pbx)) {
  const text = readFileSync(pbx, "utf8");
  const watchBlocks = [...text.matchAll(/buildSettings = \{([^}]*)\}/g)].map((m) => m[1]).filter((b) => b.includes("SDKROOT = watchos"));
  check("prebuild: watch target found in project.pbxproj", watchBlocks.length > 0);
  check(
    "prebuild: every watchOS configuration sets ASSETCATALOG_COMPILER_APPICON_NAME",
    watchBlocks.length > 0 && watchBlocks.every((b) => b.includes("ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon")),
    "the icon config did not reach the Xcode project"
  );
  check(
    "prebuild: watch target embeds in the iOS app (Embed Watch Content)",
    text.includes("Embed Watch Content") && text.includes("WKCompanionAppBundleIdentifier = pckg.neville")
  );
} else {
  console.log("  · ios/ not present: run `npx expo prebuild -p ios --no-install` to also check the generated Xcode project");
}

// 5c. The phone sends the newest recording on its own; nobody opens a terminal to test the spike.
const layout = readFileSync(join(root, "app", "_layout.tsx"), "utf8");
check("app/_layout.tsx starts the watch sync at launch", layout.includes("startWatchSync()"));
check("src/watchSync.ts exists", existsSync(join(root, "src", "watchSync.ts")));
check("src/watchSyncCore.ts exists", existsSync(join(root, "src", "watchSyncCore.ts")));
const settings = readFileSync(join(root, "app", "(tabs)", "settings.tsx"), "utf8");
check("Settings shows the Apple Watch row", settings.includes("useWatchSync"));

// 5d. A received file is staged before the old copy is replaced, and a failed save is reported back to
// the phone, which records it as a failed transfer (PR #665 review r4900505191).
const watchMgr = readFileSync(join(watchDir, "WatchSessionManager.swift"), "utf8");
check("watch: received file is staged as .incoming before replacing the old copy", watchMgr.includes('".incoming"') && watchMgr.includes("replaceItemAt("));
check("watch: the move is not a discarded try?", !/try\? FileManager\.default\.moveItem\(at: file\.fileURL/.test(watchMgr));
check("watch: a failed save is reported to the phone (receiveFailed)", watchMgr.includes('transferUserInfo(["receiveFailed"'));
const phoneMod = readFileSync(join(root, "modules", "watch-connectivity", "WatchConnectivityModule.swift"), "utf8");
check("phone: handles didReceiveUserInfo receiveFailed as a failed transfer", phoneMod.includes("didReceiveUserInfo") && phoneMod.includes('"receiveFailed"'));
const watchSyncSrc = readFileSync(join(root, "src", "watchSync.ts"), "utf8");
check("phone: a late failure clears the delivered record", /!result\.ok && deliveredMap\[m\.id\] === file\) delete deliveredMap\[m\.id\]/.test(watchSyncSrc));

// 5e. Expo autolinking must register the phone module, or requireOptionalNativeModule returns null and
// the app reports "unsupported" (build 212). Expo only scans a package's top-level subdirectories for a
// *.podspec, so a root-level podspec needs `podspecPath` in expo-module.config.json. This asks the real
// resolver, the same one `pod install` runs; it needs node_modules, so it is skipped when they are absent.
const modCfg = JSON.parse(readFileSync(join(root, "modules", "watch-connectivity", "expo-module.config.json"), "utf8"));
const appleCfg = modCfg.apple ?? modCfg.ios ?? {};
check(
  "expo-module.config.json points Expo autolinking at the root podspec (podspecPath)",
  appleCfg.podspecPath === "watch-connectivity.podspec",
  "Expo autolinking does not look in the package root"
);
const autolinkBin = join(root, "node_modules", "expo-modules-autolinking", "bin", "expo-modules-autolinking.js");
if (existsSync(autolinkBin)) {
  let resolved = null;
  try {
    resolved = JSON.parse(execFileSync(process.execPath, [autolinkBin, "resolve", "--platform", "apple", "--json"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 120000 }));
  } catch (e) {
    check("expo-modules-autolinking resolve runs", false, e instanceof Error ? e.message.split("\n")[0] : String(e));
  }
  if (resolved) {
    const entry = (resolved.modules ?? []).find((m) => m.packageName === "watch-connectivity");
    check("expo-modules-autolinking resolve lists watch-connectivity", !!entry, "the module would compile via React Native CLI but never register with Expo");
    check(
      "resolve registers the WatchConnectivityModule class",
      !!entry && (entry.modules ?? []).some((m) => m.class === "WatchConnectivityModule"),
      `got: ${JSON.stringify(entry?.modules ?? null)}`
    );
  }
} else {
  console.log("  · node_modules not installed: skipping the expo-modules-autolinking resolve check");
}

// 6. Watch module files exist
const modDir = join(root, "modules", "watch-connectivity");
for (const f of ["package.json", "expo-module.config.json", "watch-connectivity.podspec", "WatchConnectivityModule.swift", "index.ts"]) {
  check(`modules/watch-connectivity/${f} exists`, existsSync(join(modDir, f)));
}

console.log(`\n${"─".repeat(42)}`);
console.log(`  ${pass} passed  ${fail} failed\n`);
if (fail > 0) process.exit(1);
