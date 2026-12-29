/**
 * AT-927-1..3 https://github.com/timfong888/neville/issues/927
 * A voice locked by the account's Adult voice setting can be unlocked on Create.
 */
import React from "react";
import { act, fireEvent, render } from "@testing-library/react-native";

const mockFetch = jest.fn(async (_url: string, _init: RequestInit) => ({
  ok: true,
  json: async () => ({ voices: [], default: "gemini-kore", voiceRoute: "adult", fixedVoice: { id: "orpheus-tara", name: "Tara" } }),
}));
// The api client captures `fetch` when it is created, so it is replaced as its config loads.
jest.mock("../config", () => {
  global.fetch = ((url: string, init: RequestInit) => mockFetch(url, init)) as unknown as typeof fetch;
  return { PAYWALL_ENABLED: false, SHOW_VOICE_MODEL: false, API_URL: "https://neville.test" };
});
jest.mock("../auth", () => ({ sessionHeaders: async () => ({}) }));
jest.mock("../anonymousId", () => ({ anonymousId: async () => "anon" }));
jest.mock("../seams/kv", () => {
  const store = new Map<string, string>();
  return {
    kv: {
      get: async (k: string) => store.get(k) ?? null,
      set: async (k: string, v: string) => (store.set(k, v), true),
      remove: async (k: string) => void store.delete(k),
    },
  };
});

import "./createScreenMocks";
import Wish from "../../app/(tabs)/create/index";
import { api } from "../api";
import { kv } from "../seams/kv";

const LOCK = "Adult voice is on for your account, so new recordings use Tara and can include adult content.";
const session = () => jest.requireMock("../create/session");
const sentHeaders = () => mockFetch.mock.calls.at(-1)![1].headers as Record<string, string>;

beforeEach(async () => {
  await kv.remove("nv_adult_voice");
  jest.clearAllMocks();
});

const press = (screen: Awaited<ReturnType<typeof render>>, name: string | RegExp) =>
  act(async () => { fireEvent.press(screen.getByRole("button", { name })); });

it("AT-927-1: with Adult voice off, every recordable voice can be chosen", async () => {
  const screen = await render(<Wish />);
  await press(screen, "Turn off Adult voice");
  await press(screen, /^Voice: /);

  expect(screen.queryByRole("radio", { name: "Sampler" })).toBeNull();
  expect(screen.getByRole("radio", { name: "Kore" })).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByRole("radio", { name: "Charon" })); });
  expect(session().pickVoice).toHaveBeenCalledWith("gemini-charon");
});

it("AT-927-2: a locked voice names the setting that locks it", async () => {
  const screen = await render(<Wish />);
  expect(screen.getByText(LOCK)).toBeTruthy();
});

it("AT-927-3: the same screen turns the lock off, remembers it, sends it, and turns it back on", async () => {
  const first = await render(<Wish />);
  await press(first, "Turn off Adult voice");
  expect(first.queryByText(LOCK)).toBeNull();
  await first.unmount();

  const screen = await render(<Wish />);
  expect(screen.queryByText(LOCK)).toBeNull();
  await press(screen, "Create");
  expect(session().create).toHaveBeenCalledWith("standard");
  await api.voices();
  expect(sentHeaders()["X-Neville-Adult-Voice"]).toBe("off");

  await press(screen, "Turn on Adult voice");
  expect(screen.getByText(LOCK)).toBeTruthy();
  await api.voices();
  expect(sentHeaders()["X-Neville-Adult-Voice"]).toBeUndefined();
});

it("AT-946-1: Create has no Script label (iPhone)", async () => {
  const screen = await render(<Wish />);
  expect(screen.queryByText("Script")).toBeNull();
  expect(screen.getByRole("button", { name: "Exactly my words" })).toBeTruthy();
});

it('AT-946-2: no "Adult voice is off" words, and the switch still works', async () => {
  const screen = await render(<Wish />);
  await press(screen, "Turn off Adult voice");
  expect(screen.queryByText(/Adult voice is off/)).toBeNull();
  await press(screen, "Turn on Adult voice");
  expect(screen.getByText(LOCK)).toBeTruthy();
});
