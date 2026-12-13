const path = require("path");
module.exports = {
  preset: "jest-expo",
  testMatch: ["**/__tests__/**/*.test.[jt]s?(x)"],
  // @babel/runtime lives in native/node_modules but lib/ files resolve from
  // outside native/, so Jest can't find it via normal ancestor-walk.
  // Adding native/node_modules as an extra module resolution path fixes this.
  modulePaths: [path.resolve(__dirname, "node_modules")],
};
