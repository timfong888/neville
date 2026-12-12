/** @type {import('@bacons/apple-targets/app.plugin').Config} */
module.exports = {
  type: "watch",
  name: "NevilleWatch",
  bundleIdentifier: ".watchapp",
  deploymentTarget: "9.0",
  frameworks: ["WatchConnectivity", "AVFoundation"],
  infoPlist: {
    // Required for audio playback when the watch screen is off (Bluetooth headphones).
    WKBackgroundModes: ["audio"],
  },
};
