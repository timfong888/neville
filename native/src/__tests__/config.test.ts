// Tests for gitSha fallback in config.ts (issue #633).
// The empty-string test fails on main because ??"dev" does not cover "".

it("prefers Constants.expoConfig.extra.gitSha over EXPO_PUBLIC_GIT_SHA", () => {
  jest.resetModules();
  jest.doMock("expo-constants", () => ({
    __esModule: true,
    default: {
      expoConfig: { extra: { gitSha: "abc1234" }, version: "2.0.0" },
      nativeBuildVersion: "42",
    },
  }));
  const { gitSha } = require("../config");
  expect(gitSha).toBe("abc1234");
  jest.resetModules();
});

it("falls back to EXPO_PUBLIC_GIT_SHA when extra.gitSha is absent", () => {
  jest.resetModules();
  jest.doMock("expo-constants", () => ({
    __esModule: true,
    default: {
      expoConfig: { extra: {}, version: "2.0.0" },
      nativeBuildVersion: "42",
    },
  }));
  process.env.EXPO_PUBLIC_GIT_SHA = "fallback7";
  const { gitSha } = require("../config");
  expect(gitSha).toBe("fallback7");
  delete process.env.EXPO_PUBLIC_GIT_SHA;
  jest.resetModules();
});

it("returns 'dev' when EXPO_PUBLIC_GIT_SHA is an empty string", () => {
  const original = process.env.EXPO_PUBLIC_GIT_SHA;
  process.env.EXPO_PUBLIC_GIT_SHA = "";
  jest.resetModules();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { gitSha } = require("../config");
  expect(gitSha).toBe("dev");
  process.env.EXPO_PUBLIC_GIT_SHA = original;
  jest.resetModules();
});

it("returns 'dev' when EXPO_PUBLIC_GIT_SHA is whitespace only", () => {
  const original = process.env.EXPO_PUBLIC_GIT_SHA;
  process.env.EXPO_PUBLIC_GIT_SHA = "   ";
  jest.resetModules();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { gitSha } = require("../config");
  expect(gitSha).toBe("dev");
  process.env.EXPO_PUBLIC_GIT_SHA = original;
  jest.resetModules();
});

it("returns the sha when EXPO_PUBLIC_GIT_SHA is set", () => {
  const original = process.env.EXPO_PUBLIC_GIT_SHA;
  process.env.EXPO_PUBLIC_GIT_SHA = "2a95db8";
  jest.resetModules();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { gitSha } = require("../config");
  expect(gitSha).toBe("2a95db8");
  process.env.EXPO_PUBLIC_GIT_SHA = original;
  jest.resetModules();
});
