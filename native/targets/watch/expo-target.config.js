/** @type {import('@bacons/apple-targets/app.plugin').Config} */
module.exports = {
  type: "watch",
  name: "NevilleWatch",
  bundleIdentifier: ".watchapp",
  deploymentTarget: "9.0",
  frameworks: ["WatchConnectivity", "AVFoundation"],
  // @bacons/apple-targets v5 does not emit infoPlist keys for the watch type;
  // the actual UIBackgroundModes capability is supplied via Info.plist in this directory.
};
