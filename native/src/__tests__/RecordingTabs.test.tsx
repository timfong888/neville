import React from "react";
import { fireEvent, render } from "@testing-library/react-native";
import { RecordingTabs } from "../ui/RecordingTabs";

jest.mock("../appearanceContext", () => ({ useTheme: () => ({ colors: { line: "#111", card: "#222", accentFaint: "#333", accentText: "#fff", muted: "#aaa" } }) }));

it("switches from Voice to Edit and exposes the selected tab", async () => {
  function Controls() {
    const [tab, setTab] = React.useState<"voice" | "edit">("voice");
    return <RecordingTabs selected={tab} onSelect={setTab} />;
  }
  const screen = await render(<Controls />);
  await fireEvent.press(screen.getByRole("tab", { name: "Edit" }));
  expect(screen.getByRole("tab", { selected: true, name: "Edit" })).toBeTruthy();
  expect(screen.getByRole("tab", { selected: false, name: "Voice" })).toBeTruthy();
});
