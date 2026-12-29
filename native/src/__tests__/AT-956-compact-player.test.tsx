// NEV-82 (#956): the Player is compact, keeps its glow, and leaves more room for the playlist.
import { mockNp, renderHome } from "../testing/homeHarness";
import { StyleSheet } from "react-native";
import { fireEvent, render } from "@testing-library/react-native";
import { nowPlaying } from "../player/nowPlayingStore";

type Home = Awaited<ReturnType<typeof renderHome>>;
const style = (node: Home["container"]) => StyleSheet.flatten(node.props.style) ?? {};
const card = (home: Home) => home.getByLabelText("Now playing: Title r1");

it("AC1: the Player is shorter and the glow is the same size", async () => {
  const home = await renderHome();
  const { paddingVertical, gap } = style(card(home));
  expect({ paddingVertical, gap }).toEqual({ paddingVertical: 12, gap: 8 });
  const [ring] = home.container.queryAll((n) => n.props.pointerEvents === "none");
  expect(style(ring)).toMatchObject({ width: 72, height: 72, borderRadius: 36 });
  expect(style(home.getByLabelText("Play"))).toMatchObject({ width: 64, height: 64 });
});

it("AC2: the playlist gets the freed height", async () => {
  const home = await renderHome();
  const wrap = home.getByTestId("pinned-player");
  expect(style(wrap).minHeight).toBeUndefined();
  expect(style(wrap.parent!)).toMatchObject({ flexShrink: 0, paddingTop: 8, gap: 8 });
  expect(style(home.getByTestId("playlist-scroll")).flex).toBe(1);
});

it("AC3: every Player button is at least 44 pt and spaced apart", async () => {
  const home = await renderHome();
  for (const label of ["Playback options", "Repeat: all", "Previous", "Play", "Next"]) {
    const { width, height } = style(home.getByLabelText(label));
    expect({ label, ok: Number(width) >= 44 && Number(height) >= 44 }).toEqual({ label, ok: true });
  }
  expect(style(home.getByLabelText("Previous").parent!).justifyContent).toBe("space-between");
});

it("AC4: the buttons do what they did before", async () => {
  const home = await renderHome();
  for (const label of ["Play", "Next", "Previous"]) await fireEvent.press(home.getByLabelText(label));
  expect(nowPlaying.play).toHaveBeenCalledTimes(3);
  await home.update({ ...mockNp, status: "playing", itemId: "r1" });
  await fireEvent.press(home.getByLabelText("Pause"));
  expect(nowPlaying.pause).toHaveBeenCalled();
  await fireEvent.press(home.getByLabelText("Playback options"));
  expect(home.queryByText("Playback options")).not.toBeNull();
});

it("AC5: the Player is a component that shows the recording it is given", async () => {
  const { Player } = require("../ui/Player");
  const view = await render(<Player recording={{ title: "Given" }} loopMode="all" ready canNav glow={{ scale: 1, opacity: 0 }} />);
  expect(view.getByLabelText("Now playing: Given")).toBeTruthy();
});
