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
