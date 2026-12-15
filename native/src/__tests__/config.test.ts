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

it("returns sha from gitsha.json when env is not set", () => {
  const original = process.env.EXPO_PUBLIC_GIT_SHA;
  delete process.env.EXPO_PUBLIC_GIT_SHA;
  jest.resetModules();
  jest.doMock("../gitsha.json", () => ({ sha: "ce4706f" }));
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { gitSha } = require("../config");
  expect(gitSha).toBe("ce4706f");
  jest.resetModules();
  process.env.EXPO_PUBLIC_GIT_SHA = original;
});

it("env EXPO_PUBLIC_GIT_SHA takes priority over gitsha.json", () => {
  const original = process.env.EXPO_PUBLIC_GIT_SHA;
  process.env.EXPO_PUBLIC_GIT_SHA = "fromenv";
  jest.resetModules();
  jest.doMock("../gitsha.json", () => ({ sha: "fromfile" }));
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { gitSha } = require("../config");
  expect(gitSha).toBe("fromenv");
  jest.resetModules();
  process.env.EXPO_PUBLIC_GIT_SHA = original;
});
