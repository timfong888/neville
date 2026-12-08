// Tests for gitSha fallback in config.ts (issue #633).
// The empty-string test fails on main because ??"dev" does not cover "".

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

it("returns 'dev' when EXPO_PUBLIC_GIT_SHA is absent", () => {
  const original = process.env.EXPO_PUBLIC_GIT_SHA;
  delete process.env.EXPO_PUBLIC_GIT_SHA;
  jest.resetModules();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { gitSha } = require("../config");
  expect(gitSha).toBe("dev");
  process.env.EXPO_PUBLIC_GIT_SHA = original;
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
