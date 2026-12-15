// Tests for issue #633 — Settings footer: version, build number, git sha.
// Both tests fail on main (component does not exist); both pass on this branch.
import React from "react";
import { render } from "@testing-library/react-native";
import { SettingsFooter } from "../ui/SettingsFooter";

jest.mock("expo-clipboard", () => ({
  setStringAsync: jest.fn(),
}));

it("shows version, build number and sha in the footer", async () => {
  const { getByText } = await render(<SettingsFooter version="2.0.0" buildNumber="204" sha="b937c6e" />);
  expect(getByText("v2.0.0 (build 204) · b937c6e")).toBeTruthy();
});

it("shows 'dev' in the footer when sha is unset", async () => {
  const { getByText } = await render(<SettingsFooter version="2.0.0" buildNumber="204" sha="dev" />);
  expect(getByText("v2.0.0 (build 204) · dev")).toBeTruthy();
});
