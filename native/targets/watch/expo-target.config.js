/** @type {import('@bacons/apple-targets/app.plugin').Config} */
module.exports = {
  type: "watch",
  name: "NevilleWatch",
  bundleIdentifier: ".watchapp",
  deploymentTarget: "9.0",
  frameworks: ["WatchConnectivity", "AVFoundation"],
};
