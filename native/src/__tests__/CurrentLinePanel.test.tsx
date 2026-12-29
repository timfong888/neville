import React from "react";
import { StyleSheet } from "react-native";
import { render } from "@testing-library/react-native";
import { CurrentLinePanel } from "../ui/CurrentLinePanel";

jest.mock("../appearanceContext", () => ({
  useTheme: () => ({
    colors: {
      text: "#ffffff",
      accentText: "#6c47ff",
      card: "#1a1a1a",
      line: "#333333",
    },
  }),
}));

it("centers the script text horizontally and vertically inside the box", async () => {
  const { getByTestId } = await render(<CurrentLinePanel line="Sample script line" />);

  const box = getByTestId("script-line-box");
  const boxStyle = StyleSheet.flatten(box.props.style);
  expect(boxStyle.justifyContent).toBe("center");
  expect(boxStyle.alignItems).toBe("center");

  const text = getByTestId("script-line-text");
  const textStyle = StyleSheet.flatten(text.props.style);
  expect(textStyle.textAlign).toBe("center");
});

// NEV-93, #533: room for three lines at the listener's text size, spoken or idle.
it.each([1, 1.35, 2])("reserves three lines at font scale %s", async (fontScale) => {
  jest.spyOn(require("react-native"), "useWindowDimensions").mockReturnValue({ width: 390, height: 844, fontScale });
  const view = await render(<CurrentLinePanel />);
  const reserved = () => StyleSheet.flatten(view.getByTestId("script-line-box").props.style).minHeight;
  expect(reserved()).toBe(72 * fontScale);
  await view.rerender(<CurrentLinePanel line="Sample script line" />);
  expect(reserved()).toBe(72 * fontScale);
  jest.restoreAllMocks();
});
