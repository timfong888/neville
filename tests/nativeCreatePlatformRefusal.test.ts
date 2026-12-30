import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, createApi } from "@/lib/api/client";
import { FREE_STORAGE_KEY } from "@/lib/create";
import { ALL_VOICES } from "@/lib/voices";
import ReviewScript from "@/native/app/(tabs)/create/script";
import * as session from "@/native/src/create/session";

const h = vi.hoisted(() => ({
  paywall: false,
  account: null as { enabled: boolean; user: { id: string } } | null,
  manifest: vi.fn(),
  rerecord: vi.fn(),
  clientEvent: vi.fn().mockResolvedValue(undefined),
  write: vi.fn().mockResolvedValue(undefined),
  navigate: vi.fn(),
  save: vi.fn(),
}));
const requestedVoiceId = "heygen-bram";
const hiddenVoiceId = "orpheus-tara";

// Hoisted mock factories load the shared fixtures before the screen module evaluates.
vi.mock("react-native", async () => ({
  ...(await import("./helpers/native-screen-mocks")).reactNativeMock,
  TextInput: "TextInput",
}));
vi.mock("expo-router", () => ({
  Stack: { Screen: "StackScreen" },
  Redirect: "Redirect",
  useIsFocused: () => true,
  useRouter: () => ({ dismissTo: () => {}, navigate: h.navigate }),
  usePreventRemove: () => {},
}));
vi.mock("@/native/src/config", () => ({ get PAYWALL_ENABLED() { return h.paywall; } }));
vi.mock("@/native/src/accountStore", () => ({
  useAccount: () => h.account,
  currentView: () => ({ account: h.account, checked: true }),
}));
vi.mock("@/native/src/api", () => ({ api: { manifest: h.manifest, rerecord: h.rerecord, clientEvent: (...args: unknown[]) => h.clientEvent(...args) } }));
vi.mock("@/native/src/profileNameStore", () => ({ getFirstName: () => "" }));
vi.mock("@/native/src/seams/kv", () => ({ kv: { set: h.write } }));
vi.mock("@/native/src/seams/library", () => ({ library: { get: async () => h.save.mock.calls[0]?.[0] ?? null, save: h.save } }));
vi.mock("@/native/src/seams/pendingStore", () => ({ pendingStore: { put: async () => {}, list: async () => [], remove: async () => {} } }));
vi.mock("@/native/src/seams/settings", () => ({
  settings: { read: async () => ({ voiceId: requestedVoiceId }) },
}));
vi.mock("@/native/src/theme", async () => (await import("./helpers/native-screen-mocks")).themeMock);
vi.mock("@/native/src/appearanceContext", async () => (await import("./helpers/native-screen-mocks")).createScriptAppearanceContextMock);
vi.mock("@/native/src/player/nowPlayingStore", async () => (await import("./helpers/native-screen-mocks")).createScriptNowPlayingStoreMock);
vi.mock("@/native/src/creditsStore", async () => (await import("./helpers/native-screen-mocks")).createScriptCreditsStoreMock);
vi.mock("@/native/src/paywall/purchaseClient", async () => (await import("./helpers/native-screen-mocks")).createScriptPurchaseClientMock);
vi.mock("@/native/src/paywall/PaywallSheet", async () => (await import("./helpers/native-screen-mocks")).createScriptPaywallSheetMock);
vi.mock("@/native/src/create/ui", async () => (await import("./helpers/native-screen-mocks")).createScriptUIMock);
vi.mock("@/native/src/ui/DeliverySection", async () => (await import("./helpers/native-screen-mocks")).createScriptDeliverySectionMock);
vi.mock("@/native/src/ui/PlaybackBar", async () => (await import("./helpers/native-screen-mocks")).createScriptPlaybackBarMock);
vi.mock("@/native/src/create/WaitingPhrases", async () => (await import("./helpers/native-screen-mocks")).createScriptWaitingPhrasesMock);
vi.mock("@/native/src/create/GeneratingScreen", async () => (await import("./helpers/native-screen-mocks")).createScriptGeneratingScreenMock);
vi.mock("@/native/src/ui/CopyCode", async () => (await import("./helpers/native-screen-mocks")).createScriptCopyCodeMock);
// Renders the footer too: Review keeps its Record button there.
vi.mock("@/native/src/ui/Screen", async () => {
  const R = await import("react");
  return {
    Screen: ({ children, footer }: { children?: React.ReactNode; footer?: React.ReactNode }) =>
      R.createElement("View", null, children, footer),
  };
});

let root: ReactTestRenderer | undefined;
async function renderReview() {
  let review!: ReactTestRenderer;
  await act(async () => { root = review = create(React.createElement(ReviewScript)); });
  return review;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  h.manifest.mockReset();
  h.rerecord.mockReset();
  h.write.mockClear();
  h.navigate.mockClear();
  h.save.mockClear();
  h.account = null;
  session.reset();
  session.setScriptMode("enhance");
  session.edit({ want: "I am calm" });
});

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = undefined;
  vi.unstubAllGlobals();
});

describe.each([false, true])("native Create with paywall %s", (enabled) => {
  beforeEach(() => { h.paywall = enabled; });

  it.each(["writer_refused", "voice_refused"])("restores a free attempt after %s without making the refused script playable", async (reason) => {
    h.manifest.mockRejectedValue(new ApiError("The platform refused this request.", 422, "not_recordable", ["Don't show these lines."], { reason }));
    const review = await renderReview();
    await act(async () => { expect(session.create()).toBe(true); });
    const { failedNote, creditReturned, onEditScript } = review.root.findByType("GeneratingScreen").props;
    expect(failedNote).toBe("The platform refused this request.");
    expect(creditReturned).toBe(false);
    expect(onEditScript).toBeUndefined();
    expect(session.getCreateState()).toMatchObject({ used: 0, made: { gateBlock: true, lines: [], recording: null } });
    expect(h.write).toHaveBeenLastCalledWith(FREE_STORAGE_KEY, "0");
    for (let retry = 0; retry < 2; retry++) {
      await act(async () => { review.root.findByType("GeneratingScreen").props.onRetry(); });
    }
    expect(h.manifest).toHaveBeenCalledTimes(3);
    expect(h.rerecord).not.toHaveBeenCalled();
  });

  it.each(["content_policy", "not_recordable"])("still counts a local %s block", async (code) => {
    h.manifest.mockRejectedValue(new ApiError("The script did not pass the content check.", 422, code));
    const review = await renderReview();
    await act(async () => { expect(session.create()).toBe(true); });
    for (let retry = 0; retry < 2; retry++) {
      await act(async () => { review.root.findByType("GeneratingScreen").props.onRetry(); });
    }
    expect(session.getCreateState()).toMatchObject({ used: 2, gate: true });
    expect(h.manifest).toHaveBeenCalledTimes(2);
    expect(review.root.findAllByType("Gate")).toHaveLength(1);
  });

  it("restores a refusal from a request that finished after leaving", async () => {
    const pending = Promise.withResolvers<never>();
    h.manifest.mockReturnValue(pending.promise);
    expect(session.create()).toBe(true);
    await vi.waitFor(() => expect(h.manifest).toHaveBeenCalledOnce());
    session.leave();
    pending.reject(new ApiError("Refused", 422, "not_recordable", undefined, { reason: "voice_refused" }));
    await vi.waitFor(() => expect(session.getCreateState()).toMatchObject({ used: 0, making: false, made: null }));
  });

  it("opens the existing fallback take without another paid request when the response omits the requested voice", async () => {
    h.account = { enabled: true, user: { id: "signed-in-user" } };
    h.manifest.mockResolvedValue({
      audio: new ArrayBuffer(8), mime: "audio/wav", source: "model", lines: ["You are calm."],
      voiceId: "orpheus-leah",
    });
    const review = await renderReview();
    await act(async () => { expect(session.create()).toBe(true); });
    expect(h.manifest).toHaveBeenCalledWith(expect.objectContaining({ voiceId: requestedVoiceId }), expect.anything());
    const next = review.root.findAllByType("Button").find((button) => button.props.label === "Record");
    expect(next).toBeDefined();
    await act(async () => { next!.props.onPress(); });
    expect(h.save).toHaveBeenCalledOnce();
    expect(h.navigate).toHaveBeenCalledWith("/");
    expect(h.rerecord).not.toHaveBeenCalled();
  });

  it.each([false, true])("continues an unchanged review without re-recording (hidden actual voice: %s)", async (hidden) => {
    h.account = { enabled: true, user: { id: "signed-in-user" } };
    const actualVoice = ALL_VOICES.find((entry) => entry.id === (hidden ? hiddenVoiceId : requestedVoiceId))!;
    if (hidden) expect(actualVoice.enabled).toBe(false);
    h.manifest.mockResolvedValue({
      audio: new ArrayBuffer(8), mime: "audio/wav", source: "model", lines: ["You are calm."],
      voiceId: actualVoice.id, ...(hidden ? { requestedVoiceId } : {}),
    });
    const review = await renderReview();
    await act(async () => { expect(session.create()).toBe(true); });
    expect(session.getCreateState().made?.recording).toMatchObject({ voiceId: actualVoice.id, voiceName: actualVoice.name });
    const next = review.root.findAllByType("Button").find((button) => button.props.label === "Record");
    expect(next).toBeDefined();
    await act(async () => { next!.props.onPress(); });
    expect(h.save).toHaveBeenCalledOnce();
    expect(h.navigate).toHaveBeenCalledWith("/");
    expect(h.rerecord).not.toHaveBeenCalled();
  });
});

it("does not report a confirmed refund when the server denies it for an operational error", async () => {
  h.paywall = true;
  h.account = { enabled: true, user: { id: "signed-in-user" } };
  h.manifest.mockRejectedValue(new ApiError("Could not generate a recording.", 503, "writer_error", undefined, { creditReturned: false }));
  const review = await renderReview();
  await act(async () => { expect(session.create()).toBe(true); });
  const { creditReturned } = review.root.findByType("GeneratingScreen").props;
  expect(creditReturned).toBeFalsy();
});

it("preserves a denied refund from the raw HTTP response", async () => {
  const client = createApi({ baseUrl: "https://example.test", fetch: async () =>
    Response.json({ code: "writer_error", error: "Could not generate a recording.", creditReturned: false }, { status: 503 }) });
  await expect(client.rerecord(["You are calm."], "heygen-bram")).rejects.toMatchObject({
    data: { creditReturned: false },
  });
});

it.each([
  { confirmed: false, inline: false },
  { confirmed: true, inline: false },
  { confirmed: true, inline: true },
])("paywalled refusal shows one notice only when the return is confirmed ($confirmed, inline: $inline)", async ({ confirmed, inline }) => {
  h.paywall = true;
  h.account = { enabled: true, user: { id: "signed-in-user" } };
  const message = "The voice platform refused this request." + (inline ? " No credit was used." : "");
  h.manifest.mockRejectedValue(new ApiError(message, 422, "not_recordable", undefined, { reason: "voice_refused", ...(confirmed ? { creditReturned: true } : {}) }));
  const review = await renderReview();
  await act(async () => { expect(session.create()).toBe(true); });
  const { failedNote, creditReturned } = review.root.findByType("GeneratingScreen").props;
  expect(failedNote).toBe(message);
  expect(creditReturned).toBe(confirmed && !inline);
});
