// NEV-70 (#940): the Player shows one progress bar.
import { renderHome } from "../testing/homeHarness";
import { StyleSheet } from "react-native";
import { render } from "@testing-library/react-native";
import type { TestInstance } from "test-renderer";
import { CurrentLinePanel } from "../ui/CurrentLinePanel";

/** The filled part of every progress bar under `root`: the only views sized in percent of a width. */
const fills = (root: TestInstance) =>
  root
    .queryAll((n) => /%$/.test(String(StyleSheet.flatten(n.props.style)?.width ?? "")))
    .map((n) => StyleSheet.flatten(n.props.style).width);

const playing = { status: "playing", itemId: "r1", progress: 0.25 };

it("AC1: the Player shows exactly one progress bar", async () => {
  const home = await renderHome(playing);
  expect(fills(home.getByTestId("pinned-player"))).toEqual(["25%"]);
});

it("AC2: the Script Viewer has no progress bar", async () => {
  const view = await render(<CurrentLinePanel line="Line one" />);
  expect(fills(view.getByTestId("script-viewer"))).toEqual([]);
});

it("AC3: the one bar moves as the recording plays", async () => {
  const home = await renderHome(playing);
  await home.update({ progress: 0.75 });
  expect(fills(home.getByTestId("pinned-player"))).toEqual(["75%"]);
  const [bar] = home.getByTestId("pinned-player").queryAll((n) => n.props.accessibilityRole === "progressbar");
  expect(bar.props.accessibilityValue.now).toBe(0.75);
});
