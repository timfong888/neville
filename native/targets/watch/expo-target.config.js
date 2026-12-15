/** @type {import('@bacons/apple-targets/app.plugin').Config} */
module.exports = {
  type: "watch",
  name: "NevilleWatch",
  bundleIdentifier: ".watchapp",
  deploymentTarget: "9.0",
  frameworks: ["WatchConnectivity", "AVFoundation"],
  // The watch app's icon. With `icon` set, @bacons/apple-targets v5 writes
  // Assets.xcassets/AppIcon.appiconset into this folder at prebuild and sets
  // ASSETCATALOG_COMPILER_APPICON_NAME on the watch target. Without it the
  // watch bundle ships with no icon and App Store Connect rejects the upload
  // (errors 90713 / 90391, seen on build 211).
  icon: "../../assets/icon.png",
  // @bacons/apple-targets v5 does not emit infoPlist keys for the watch type;
  // the background-audio capability is supplied via Info.plist in this directory.
};
