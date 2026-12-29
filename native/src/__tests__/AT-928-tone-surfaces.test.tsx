/**
 * NEV-60 B https://github.com/timfong888/neville/issues/928
 * The four tones are offered on Create and on the shared delivery controls, Adult voice on or off.
 */
import React from "react";
import { act, fireEvent, render } from "@testing-library/react-native";

let mockFixed: { id: string; name: string } | undefined;
jest.mock("../api", () => ({
  api: { voices: async () => ({ voices: [], default: "gemini-kore", voiceRoute: mockFixed ? "adult" : "standard", fixedVoice: mockFixed }) },
}));
jest.mock("../adultVoice", () => ({ adultVoiceOff: async () => false, setAdultVoiceOff: jest.fn() }));
jest.mock("../config", () => ({ PAYWALL_ENABLED: false, SHOW_VOICE_MODEL: false }));

import "./createScreenMocks";
import Wish from "../../app/(tabs)/create/index";
import { DeliverySection } from "../ui/DeliverySection";
import { TONES } from "@/lib/delivery";

const TARA = { id: "orpheus-tara", name: "Tara" };
type Screen = Awaited<ReturnType<typeof render>>;
const expectFourTones = (screen: Screen) => {
  expect(TONES.map((t) => t.label)).toEqual(["Energetic", "Calm", "Soft", "Sleep"]);
  for (const t of TONES) {
    expect(screen.getByRole("radio", { name: t.label })).toBeTruthy();
    expect(screen.getByText(t.note)).toBeTruthy();
  }
};

beforeEach(() => { mockFixed = undefined; });

it.each([["on", TARA], ["off", undefined]] as const)("AT-928-B1: Create offers the four tones with Adult voice %s", async (_, fixed) => {
  mockFixed = fixed;
  const screen = await render(<Wish />);
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Tone: Calm" })); });
  expectFourTones(screen);
});

it.each([["Review your script", { chips: true }], ["Library", { split: true }]] as const)(
  "AT-928-B3: %s controls offer the same four tones for the fixed adult voice",
  async (surface, layout) => {
    const onPickTone = jest.fn();
    const screen = await render(
      <DeliverySection
        {...layout}
        voiceId={TARA.id} voiceName={TARA.name} fixedVoiceName={TARA.name}
        toneId="calm" speedStep="slower" cadenceStep="natural"
        onPickVoice={jest.fn()} onPickTone={onPickTone} onPickSpeed={jest.fn()} onPickCadence={jest.fn()}
      />,
    );
    const opener = surface === "Library" ? "Voice: Tara" : "Tone: Calm";
    await act(async () => { fireEvent.press(screen.getByRole("button", { name: opener })); });
    expectFourTones(screen);
    await act(async () => { fireEvent.press(screen.getByRole("radio", { name: "Sleep" })); });
    expect(onPickTone).toHaveBeenCalledWith("sleep");
  },
);
