/**
 * AT-945-1..4 https://github.com/timfong888/neville/issues/945
 * Voice, Tone, Speed and Pauses are four chips on Create.
 */
import React from "react";
import { act, fireEvent, render } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

let mockFixed: { id: string; name: string } | undefined;
jest.mock("../api", () => ({
  api: { voices: async () => ({ voices: [], default: "gemini-kore", voiceRoute: mockFixed ? "adult" : "standard", fixedVoice: mockFixed }) },
}));
let mockAdultOff = false;
jest.mock("../adultVoice", () => ({ adultVoiceOff: async () => mockAdultOff, setAdultVoiceOff: jest.fn() }));
jest.mock("../config", () => ({ PAYWALL_ENABLED: false, SHOW_VOICE_MODEL: false }));

import "./createScreenMocks";
import Wish from "../../app/(tabs)/create/index";

const CHIPS = /^(Voice|Tone|Speed|Pauses): /;
type Screen = Awaited<ReturnType<typeof render>>;
const chips = (screen: Screen) => screen.getAllByRole("button", { name: CHIPS }).map((c) => c.props.accessibilityLabel);
const press = (screen: Screen, role: "button" | "radio", name: string | RegExp) =>
  act(async () => { fireEvent.press(screen.getByRole(role, { name })); });
const groups = (screen: Screen) =>
  ["Voice", "Tone", "Speed", "Pauses"].filter((label) => screen.queryByLabelText(label) !== null);

beforeEach(() => { mockFixed = undefined; mockAdultOff = false; });

it("AT-945-1: four chips with their values, and no combined Voice row", async () => {
  const screen = await render(<Wish />);
  expect(chips(screen)).toEqual(["Voice: Kore", "Tone: Calm", "Speed: Slower", "Pauses: Natural"]);
  expect(screen.queryByRole("button", { name: /Delivery settings/ })).toBeNull();
  expect(screen.queryAllByRole("radio")).toHaveLength(0);
});

it("AT-945-2: each chip opens only its own choices and closes again", async () => {
  const screen = await render(<Wish />);
  for (const label of ["Voice", "Tone", "Speed", "Pauses"]) {
    await press(screen, "button", new RegExp(`^${label}: `));
    expect(groups(screen)).toEqual([label]);
  }
  await press(screen, "button", /^Pauses: /);
  expect(screen.queryAllByRole("radio")).toHaveLength(0);

  const session = jest.requireMock("../create/session");
  await press(screen, "button", /^Tone: /);
  await press(screen, "radio", "Sleep");
  expect(session.pickTone).toHaveBeenCalledWith("sleep");
});

it("AT-945-3: Pauses reads Short and Long, and the chips share one line", async () => {
  const screen = await render(<Wish />);
  await press(screen, "button", /^Pauses: /);
  expect(screen.getByRole("radio", { name: "Short" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "Long" })).toBeTruthy();
  expect(screen.queryByText(/ pauses$/)).toBeNull();
  expect(StyleSheet.flatten(screen.getByTestId("delivery-chips").props.style)).toMatchObject({ flexDirection: "row", flexWrap: "nowrap" });
});

it("AT-945-4: a locked adult voice keeps Tone and Speed hidden", async () => {
  mockFixed = { id: "orpheus-tara", name: "Tara" };
  const screen = await render(<Wish />);
  expect(chips(screen)).toEqual(["Voice: Tara", "Pauses: Natural"]);
  await press(screen, "button", "Voice: Tara");
  expect(screen.getByText("Voice fixed for your account: Tara")).toBeTruthy();
  expect(groups(screen)).toEqual([]);
});

it("AT-945-4: turning the lock on closes an open Tone or Speed choice", async () => {
  mockFixed = { id: "orpheus-tara", name: "Tara" };
  mockAdultOff = true;
  for (const label of ["Tone", "Speed"]) {
    const screen = await render(<Wish />);
    await press(screen, "button", new RegExp(`^${label}: `));
    await press(screen, "button", "Turn on Adult voice");
    expect(groups(screen)).toEqual([]);
    expect(screen.queryByTestId("delivery-controls")).toBeNull();
    await screen.unmount();
  }
});
