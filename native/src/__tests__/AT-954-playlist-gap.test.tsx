// NEV-80 (#954): a gap stays between the Player and the playlist while it scrolls.
import { renderHome } from "../testing/homeHarness";
import { StyleSheet } from "react-native";
import { within } from "@testing-library/react-native";

const parts = async () => {
  const home = await renderHome();
  const scroll = home.getByTestId("playlist-scroll");
  return { home, scroll, pinned: home.getByTestId("pinned-player").parent! };
};

it("AC1: a gap separates the Player from the first row at rest", async () => {
  const { pinned } = await parts();
  expect(StyleSheet.flatten(pinned.props.style).paddingBottom).toBe(12);
});

it("AC2: rows are clipped below the gap, because the gap does not scroll", async () => {
  const { scroll } = await parts();
  // Padding inside the scroll content would scroll away and let rows reach the Player.
  const content = StyleSheet.flatten(scroll.props.contentContainerStyle);
  expect(content.paddingTop).toBeUndefined();
  expect(content.padding).toBeUndefined();
});

it("AC3: the playlist scrolls as before", async () => {
  const { home, scroll } = await parts();
  expect(scroll.props.scrollEnabled).not.toBe(false);
  expect(StyleSheet.flatten(scroll.props.style).flex).toBe(1);
  expect(within(scroll).queryByTestId("pinned-player")).toBeNull();
  expect(home.getByTestId("pinned-player")).toBeTruthy();
});
