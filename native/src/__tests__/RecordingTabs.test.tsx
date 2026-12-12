import React from "react";
import { fireEvent, render } from "@testing-library/react-native";
import { RecordingTabs } from "../ui/RecordingTabs";

jest.mock("../appearanceContext", () => ({ useTheme: () => ({ colors: { line: "#111", card: "#222", accentFaint: "#333", accentText: "#fff", muted: "#aaa" } }) }));

it("makes Music reachable in one tap and selects only that tab", async () => {
  const onSelect = jest.fn();
  const screen = await render(<RecordingTabs selected="session" onSelect={onSelect} />);
  fireEvent.press(screen.getByRole("tab", { name: "Music" }));
  expect(onSelect).toHaveBeenCalledWith("music");
  expect(screen.getByRole("tab", { name: "Session" }).props.accessibilityState.selected).toBe(true);
});
