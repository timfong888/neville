import { waitFor } from "@testing-library/react-native";
import { ApiError, type Recording } from "@/lib/api/client";
import { FREE_STORAGE_KEY } from "@/lib/create";

let mockPaywall = false;
let mockAccount: { enabled: boolean; user: { id: string } | null } | null = null;

jest.mock("../config", () => ({ get PAYWALL_ENABLED() { return mockPaywall; } }));
jest.mock("../accountStore", () => ({ currentView: () => ({ account: mockAccount, checked: true }) }));
jest.mock("../api", () => ({ api: { manifest: jest.fn(), clientEvent: jest.fn().mockResolvedValue(undefined) } }));
jest.mock("../seams/kv", () => ({ kv: { get: jest.fn().mockResolvedValue(null), set: jest.fn().mockResolvedValue(undefined), remove: jest.fn().mockResolvedValue(undefined) } }));
jest.mock("../seams/settings", () => ({ settings: { read: jest.fn(), write: jest.fn() } }));
jest.mock("../seams/library", () => ({ library: {} }));
jest.mock("../profileNameStore", () => ({ getFirstName: () => "" }));

import { create, edit, getCreateState, leave, newVariation, reset } from "../create/session";
import { api } from "../api";
import { kv } from "../seams/kv";
import { settings, type Settings } from "../seams/settings";

const mockManifest = jest.mocked(api.manifest);
const mockSet = jest.mocked(kv.set);
const mockSettingsRead = jest.mocked(settings.read);

beforeEach(() => {
  mockPaywall = false;
  mockAccount = null;
  mockManifest.mockReset();
  mockSet.mockClear();
  mockSettingsRead.mockReset().mockResolvedValue({ voiceId: "v1", speedStep: "slower", cadenceStep: "natural", tone: "calm", pace: "slow", language: "en", appearance: "system" } as Settings);
  reset();
  edit({ want: "I am calm" });
});

async function finished() {
  await waitFor(() => expect(getCreateState().making).toBe(false));
}

describe.each([false, true])("paywall enabled: %s", (enabled) => {
  beforeEach(() => { mockPaywall = enabled; });

  it("restores each of two operational failures and allows another attempt", async () => {
    mockManifest.mockRejectedValue(new ApiError("Unavailable", 503, "unavailable"));
    expect(create()).toBe(true);
    expect(getCreateState().used).toBe(1);
    await finished();
    expect(getCreateState().used).toBe(0);
    expect(newVariation()).toBe(true);
    await finished();
    expect(getCreateState().used).toBe(0);
    expect(mockSet).toHaveBeenLastCalledWith(FREE_STORAGE_KEY, "0");
    expect(create()).toBe(true);
    await finished();
    expect(getCreateState().gate).toBe(false);
  });

  it.each(["content_policy", "not_recordable"])("keeps the reservation for %s refusal", async (code) => {
    mockManifest.mockRejectedValue(new ApiError("Refused", 400, code));
    expect(create()).toBe(true);
    await finished();
    expect(getCreateState().used).toBe(1);
    expect(getCreateState().made?.gateBlock).toBe(true);
  });

  it("restores a settings failure", async () => {
    mockSettingsRead.mockRejectedValue(new Error("settings"));
    expect(create()).toBe(true);
    await finished();
    expect(getCreateState().used).toBe(0);
  });

  it("restores the original reservation after leaving and signing in", async () => {
    const { promise, reject } = Promise.withResolvers<never>();
    mockManifest.mockReturnValue(promise);
    expect(create()).toBe(true);
    await waitFor(() => expect(mockManifest).toHaveBeenCalledTimes(1));
    leave();
    mockAccount = { enabled: true, user: { id: "user" } };
    reject(new ApiError("Unavailable", 503));
    await waitFor(() => expect(getCreateState().used).toBe(0));
  });

  it("does not refund an old reservation after reset", async () => {
    const { promise, reject } = Promise.withResolvers<never>();
    mockManifest.mockReturnValue(promise);
    expect(create()).toBe(true);
    await waitFor(() => expect(mockManifest).toHaveBeenCalledTimes(1));
    reset();
    reject(new ApiError("Unavailable", 503));
    await promise.catch(() => {});
    await Promise.resolve();
    expect(getCreateState().used).toBe(0);
  });

  it("keeps the reservation when a recording is produced", async () => {
    mockManifest.mockResolvedValue({ audio: new ArrayBuffer(1), mime: "audio/mpeg", lines: ["Calm"], voiceId: "v1", source: "personal" } as Recording);
    expect(create()).toBe(true);
    await finished();
    expect(getCreateState().used).toBe(1);
    expect(getCreateState().made?.recording).not.toBeNull();
  });

  it("restores a reservation after both network retries fail", async () => {
    mockManifest.mockRejectedValue(new Error("offline"));
    expect(create()).toBe(true);
    await finished();
    expect(mockManifest).toHaveBeenCalledTimes(2);
    expect(getCreateState().used).toBe(0);
  });
});

it("#887: two Create Retry taps submit one paid attempt", async () => {
  mockPaywall = true;
  mockAccount = { enabled: true, user: { id: "listener" } };
  mockManifest.mockRejectedValue(new ApiError("Unavailable", 503));

  expect(create()).toBe(true);
  await finished();
  mockManifest.mockClear();

  newVariation();
  newVariation();
  await finished();
  expect(mockManifest).toHaveBeenCalledTimes(1);
});

it.each([false, true])("requires a deliberate retry after a changed voice disclosure (paywall=%s)", async enabled => {
  mockPaywall = enabled;
  mockManifest.mockRejectedValue(new ApiError("Your voice changed to Tara. Create again to accept it.", 409, "voice_route_changed", undefined, { fixedVoice: { id: "orpheus-tara", name: "Tara" } }));
  expect(create("standard")).toBe(true);
  await finished();
  expect(mockManifest).toHaveBeenCalledTimes(1);
  expect(mockManifest.mock.calls[0][1]?.disclosedVoiceId).toBe("standard");
  expect(getCreateState().used).toBe(0);
  expect(getCreateState().made?.note).toContain("Tara");
  newVariation();
  await finished();
  expect(mockManifest).toHaveBeenCalledTimes(2);
  expect(mockManifest.mock.calls[1][1]?.disclosedVoiceId).toBe("orpheus-tara");
});
