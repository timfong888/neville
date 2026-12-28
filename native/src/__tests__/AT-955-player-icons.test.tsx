// NEV-81 (#955): back, forward and play/pause are brand-coloured, styled icons.
import { renderHome } from "../testing/homeHarness";
import { StyleSheet } from "react-native";
import { act, fireEvent, render } from "@testing-library/react-native";
import { darkColors } from "../theme";
import { Player } from "../ui/Player";
import { nowPlaying } from "../player/nowPlayingStore";

type Home = Awaited<ReturnType<typeof renderHome>>;
const style = (node: Home["container"]) => StyleSheet.flatten(node.props.style) ?? {};
/** Every colour an icon paints with. */
const painted = (icon: Home["container"]) =>
  new Set(icon.queryAll(() => true).flatMap((n) => {
    const s = style(n);
    return [s.backgroundColor, s.borderLeftColor, s.borderRightColor].filter((c) => c && c !== "transparent");
  }));
const icon = (home: Home, label: string) => home.getByLabelText(label).queryAll((n) => /^icon-/.test(n.props.testID ?? ""))[0];

it("AC1: the icons use the Style Guide's brand colours, not grey", async () => {
  const home = await renderHome();
  expect([...painted(icon(home, "Previous"))]).toEqual([darkColors.accent]);
  expect([...painted(icon(home, "Next"))]).toEqual([darkColors.accent]);
  expect(style(home.getByLabelText("Play")).backgroundColor).toBe(darkColors.accent);
  expect([...painted(icon(home, "Play"))]).toEqual([darkColors.accentInk]);
  await home.update({ status: "playing", itemId: "r1" });
  expect([...painted(icon(home, "Pause"))]).toEqual([darkColors.accentInk]);
  expect(home.queryByText(/[⏮⏭⏸▶]/)).toBeNull();
});

it("AC2: the three icons share one style and size", async () => {
  const home = await renderHome();
  const sizes = ["Previous", "Play", "Next"].map((label) => {
    const { width, height } = style(icon(home, label));
    return `${width}x${height}`;
  });
  expect(sizes).toEqual(["22x18", "22x18", "22x18"]);
});

it("AC3: pressed and disabled states are visible", async () => {
  const view = await render(<Player recording={{ title: "One" }} loopMode="all" ready={false} canNav={false} glow={{ scale: 1, opacity: 0 }} />);
  for (const label of ["Previous", "Play", "Next"]) expect(style(view.getByLabelText(label)).opacity).toBeLessThan(1);
  await view.rerender(<Player recording={{ title: "One" }} loopMode="all" ready canNav glow={{ scale: 1, opacity: 0 }} />);
  for (const label of ["Previous", "Play", "Next"]) {
    expect(style(view.getByLabelText(label)).opacity ?? 1).toBe(1);
    await act(async () => void fireEvent(view.getByLabelText(label), "responderGrant", { persist() {}, nativeEvent: { timestamp: 0 } }));
    expect(style(view.getByLabelText(label)).opacity).toBeLessThan(1);
  }
});

it("AC4: the icons still do what they did", async () => {
  const home = await renderHome();
  for (const label of ["Previous", "Play", "Next"]) await fireEvent.press(home.getByLabelText(label));
  expect(nowPlaying.play).toHaveBeenCalledTimes(3);
});
