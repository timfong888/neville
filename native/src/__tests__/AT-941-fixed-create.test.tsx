// NEV-71 (#941): "Create a new manifestation" stays fixed at the bottom of Home.
import { renderHome } from "../testing/homeHarness";
import { StyleSheet } from "react-native";
import { within } from "@testing-library/react-native";
import { darkColors } from "../theme";

const LABEL = "Create a new manifestation";
const parts = async () => {
  const home = await renderHome();
  return { button: home.getByLabelText(LABEL), scroll: home.getByTestId("playlist-scroll") };
};

it("AC1: the control is fixed at the bottom of Home", async () => {
  const { button, scroll } = await parts();
  expect(within(scroll).queryByLabelText(LABEL)).toBeNull();
  const screen = scroll.parent!;
  expect(screen.children.at(-1)).toBe(button.parent);
});

it("AC2: its background is the Style Guide's primary colour", async () => {
  const { button } = await parts();
  expect(StyleSheet.flatten(button.props.style).backgroundColor).toBe(darkColors.accent);
});

it("AC3: the playlist still scrolls, in the space above the control", async () => {
  const { scroll } = await parts();
  expect(scroll.props.scrollEnabled).not.toBe(false);
  expect(StyleSheet.flatten(scroll.props.style).flex).toBe(1);
});

it("AC4: the control does not cover the last item", async () => {
  const { button } = await parts();
  // In the layout flow after the list, so the list ends above it.
  for (const node of [button, button.parent!]) expect(StyleSheet.flatten(node.props.style).position).toBeUndefined();
});
