import type { api as Api } from "../api";
import type { anonymousId as AnonymousId } from "../anonymousId";

const mockGetItem = jest.fn();
const mockSetItem = jest.fn();
const mockRandomUUID = jest.fn();
const mockSessionHeaders = jest.fn();

jest.mock("react-native", () => ({ Platform: { OS: "ios" } }));
jest.mock("expo-crypto", () => ({ randomUUID: () => mockRandomUUID() }));
jest.mock("../secureStorage", () => ({
  sessionStorage: {
    getItemAsync: (...args: unknown[]) => mockGetItem(...args),
    setItemAsync: (...args: unknown[]) => mockSetItem(...args),
  },
}));
jest.mock("../auth", () => ({ sessionHeaders: () => mockSessionHeaders() }));
jest.mock("../config", () => ({ API_URL: "https://example.test", appVersion: "test" }));

const id = "1b7cf01b-e7c8-4a2c-953a-356ed32d1817";
const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
});

beforeEach(() => {
  jest.resetModules();
  jest.clearAllMocks();
  mockGetItem.mockResolvedValue(null);
  mockSetItem.mockResolvedValue(undefined);
  mockRandomUUID.mockReturnValue(id);
  mockSessionHeaders.mockResolvedValue({ Origin: "neville://", Cookie: "session=abc" });
});

it("uses one persisted device ID for concurrent recording and event requests, retaining auth headers", async () => {
  const fetchMock = jest.fn().mockResolvedValue({
    ok: false, status: 400, json: async () => ({}), headers: { get: () => null },
  });
  global.fetch = fetchMock;
  const { api } = require("../api") as { api: typeof Api };
  await Promise.allSettled([
    api.manifest({} as never),
    api.deepen({} as never),
    api.rerecord([], "voice"),
    api.clientEvent("attempt_failed"),
  ]);
  expect(mockRandomUUID).toHaveBeenCalledTimes(1);
  expect(mockSetItem).toHaveBeenCalledTimes(1);
  expect(mockSetItem).toHaveBeenCalledWith("neville-anonymous-device-id", id);
  expect(fetchMock.mock.calls.map(([url]) => url.split("/api/")[1]).sort()).toEqual(["deepen", "events", "manifest", "rerecord"]);
  for (const [, init] of fetchMock.mock.calls) {
    expect(init.headers).toMatchObject({ "X-Neville-Anonymous-Id": id, Origin: "neville://", Cookie: "session=abc" });
    expect(init.credentials).toBe("omit");
  }
});

it("reuses an ID from secure storage after a restart", async () => {
  mockGetItem.mockResolvedValue(id);
  const { anonymousId } = require("../anonymousId") as { anonymousId: typeof AnonymousId };
  await expect(anonymousId()).resolves.toBe(id);
  expect(mockRandomUUID).not.toHaveBeenCalled();
  expect(mockSetItem).not.toHaveBeenCalled();
});

it("persists and sends the same ID on native web without changing browser credentials", async () => {
  const originalWindow = Object.getOwnPropertyDescriptor(global, "window");
  const values = new Map<string, string>();
  Object.defineProperty(global, "window", {
    configurable: true,
    value: { localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    } },
  });
  try {
    const { Platform } = require("react-native") as { Platform: { OS: string } };
    Platform.OS = "web";
    mockSessionHeaders.mockResolvedValue({});
    const fetchMock = jest.fn().mockResolvedValue({
      ok: false, status: 400, json: async () => ({}), headers: { get: () => null },
    });
    global.fetch = fetchMock;
    const { api } = require("../api") as { api: typeof Api };
    await api.clientEvent("attempt_failed");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      credentials: "same-origin", headers: { "X-Neville-Anonymous-Id": id },
    });
    expect(values.get("neville-anonymous-device-id")).toBe(id);
    jest.resetModules();
    const reloadedNative = require("react-native") as { Platform: { OS: string } };
    reloadedNative.Platform.OS = "web";
    const { anonymousId } = require("../anonymousId") as { anonymousId: typeof AnonymousId };
    await expect(anonymousId()).resolves.toBe(id);
    expect(mockRandomUUID).toHaveBeenCalledTimes(1);
  } finally {
    if (originalWindow) Object.defineProperty(global, "window", originalWindow);
    else Reflect.deleteProperty(global, "window");
  }
});

it("keeps an in-memory ID when storage cannot be read", async () => {
  mockGetItem.mockRejectedValueOnce(new Error("unavailable"));
  const { anonymousId } = require("../anonymousId") as { anonymousId: typeof AnonymousId };
  await expect(anonymousId()).resolves.toBe(id);
  await expect(anonymousId()).resolves.toBe(id);
  expect(mockRandomUUID).toHaveBeenCalledTimes(1);
  expect(mockSetItem).not.toHaveBeenCalled();
});

it("keeps an in-memory ID when storage cannot be written", async () => {
  mockSetItem.mockRejectedValueOnce(new Error("unavailable"));
  const { anonymousId } = require("../anonymousId") as { anonymousId: typeof AnonymousId };
  await expect(anonymousId()).resolves.toBe(id);
  await expect(anonymousId()).resolves.toBe(id);
  expect(mockRandomUUID).toHaveBeenCalledTimes(1);
});

it("replaces an invalid stored ID with a UUID", async () => {
  mockGetItem.mockResolvedValue("not-a-uuid");
  const { anonymousId } = require("../anonymousId") as { anonymousId: typeof AnonymousId };
  await expect(anonymousId()).resolves.toBe(id);
  expect(mockSetItem).toHaveBeenCalledWith("neville-anonymous-device-id", id);
});
