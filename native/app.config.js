const baseConfig = require('./app.json');

// EAS_BUILD_GIT_COMMIT_HASH is provided automatically on every EAS build worker.
// Slice to 7 chars so the footer shows a compact sha (e.g. "2a95db8").
const rawHash = process.env.EAS_BUILD_GIT_COMMIT_HASH;
const gitSha = rawHash ? rawHash.slice(0, 7) : undefined;

module.exports = {
  expo: {
    ...baseConfig.expo,
    extra: {
      ...baseConfig.expo.extra,
      ...(gitSha ? { gitSha } : {}),
    },
  },
};
