// Acceptance tests for issue #584 — Creating screen animated mark.
// All four fail on build 199 (uses icon.png tile); they pass after this PR.
import React from "react";
import { render, screen, act, fireEvent } from "@testing-library/react-native";
import { AccessibilityInfo, Animated } from "react-native";
import { GeneratingScreen } from "../create/GeneratingScreen";
import { mockCopyCode } from "../testing/copyCodeMock";

jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
const mockMagicDust = jest.fn((_: unknown) => null);
jest.mock("../create/MagicDust", () => ({
  MagicDust: (props: unknown) => mockMagicDust(props),
}));
jest.mock("../create/WaitingPhrases", () => ({ WaitingPhrases: () => null }));
jest.mock("../ui/CopyCode", () => require("../testing/copyCodeMock"));
jest.mock("@/lib/library/model", () => ({ newId: () => "00000000-0000-4000-8000-000000000000" }));

const noopAnim = () => ({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() });

beforeEach(() => {
  jest.useFakeTimers();
  mockMagicDust.mockClear();
  mockCopyCode.mockClear();
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
  jest.spyOn(AccessibilityInfo, "addEventListener").mockReturnValue({ remove: jest.fn() } as ReturnType<typeof AccessibilityInfo.addEventListener>);
  // Mock Animated primitives to prevent real timer leaks that cause test-suite hangs on CI.
  jest.spyOn(Animated, "loop").mockImplementation(noopAnim as unknown as typeof Animated.loop);
  jest.spyOn(Animated, "timing").mockImplementation(noopAnim as unknown as typeof Animated.timing);
  jest.spyOn(Animated, "sequence").mockImplementation(noopAnim as unknown as typeof Animated.sequence);
  jest.spyOn(Animated, "delay").mockImplementation(noopAnim as unknown as typeof Animated.delay);
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

const baseProps = {
  wish: "I am wealthy and free",
  making: true,
  onRetry: jest.fn(),
  onEditScript: jest.fn(),
};

// 1. No square tile behind the logo.
it("renders a transparent logo mark and no image tile behind it", async () => {
  await render(<GeneratingScreen {...baseProps} />);
  await act(async () => {});
  expect(screen.getByTestId("logo-mark")).toBeTruthy();
  expect(screen.queryByTestId("logo-tile")).toBeNull();
});

// 742. LogoMark must render the PNG image asset, never the old pill Views.
//      Fails if the two-lobes + dot View construction is re-introduced.
it("logo-mark is an Image element, not pill Views (#742)", async () => {
  await render(<GeneratingScreen {...baseProps} />);
  await act(async () => {});
  const logoMark = screen.getByTestId("logo-mark");
  // The Image component has a `source` prop; Views do not.
  expect(logoMark.props.source).toBeDefined();
  // No mustacheRow or lobe views anywhere in the tree.
  expect(screen.queryByTestId("mustache-row")).toBeNull();
  expect(screen.queryByTestId("lobe-left")).toBeNull();
  expect(screen.queryByTestId("lobe-right")).toBeNull();
});

// 2. Animation runs on mount and stops cleanly on unmount.
it("starts animation on mount and unmounts without error", async () => {
  await render(<GeneratingScreen {...baseProps} />);
  await act(async () => { jest.advanceTimersByTime(3200); });
  expect(() => screen.unmount()).not.toThrow();
});

// 3. Reduce Motion on → no Animated.loop calls (scale, orbit, glow, sparkles all skip).
it("starts no animation loops when Reduce Motion is enabled", async () => {
  // useReduceMotion defaults to true (conservative), so the first render already has
  // reduceMotion=true; with isReduceMotionEnabled resolving true, the state never flips
  // to false, and Animated.loop is never called.
  jest.restoreAllMocks();
  // Re-apply animation mocks to prevent timer leaks, then track loop calls.
  jest.spyOn(Animated, "timing").mockImplementation(noopAnim as unknown as typeof Animated.timing);
  jest.spyOn(Animated, "sequence").mockImplementation(noopAnim as unknown as typeof Animated.sequence);
  jest.spyOn(Animated, "delay").mockImplementation(noopAnim as unknown as typeof Animated.delay);
  const loopSpy = jest.spyOn(Animated, "loop").mockImplementation(noopAnim as unknown as typeof Animated.loop);
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
  jest.spyOn(AccessibilityInfo, "addEventListener").mockReturnValue({ remove: jest.fn() } as ReturnType<typeof AccessibilityInfo.addEventListener>);
  await render(<GeneratingScreen {...baseProps} />);
  await act(async () => {});
  expect(screen.queryByTestId("orbit-container")).toBeNull();
  expect(screen.queryByTestId("sparkle-0")).toBeNull();
  expect(screen.getByTestId("logo-mark")).toBeTruthy();
  expect(loopSpy).not.toHaveBeenCalled();
  loopSpy.mockRestore();
});

// 4. The four steps and the wait hint render in the same positions.
it("renders all four steps and the wait hint", async () => {
  await render(<GeneratingScreen {...baseProps} />);
  await act(async () => {});
  expect(screen.getByText("Understanding")).toBeTruthy();
  expect(screen.getByText("Writing")).toBeTruthy();
  expect(screen.getByText("Recording")).toBeTruthy();
  expect(screen.getByText("Saving")).toBeTruthy();
  expect(screen.getByTestId("wait-hint")).toBeTruthy();
});

// 4b. PR #674 P1: the Library promise is made only by a flow that keeps the result after leaving.
//     Ordinary Create (no onLeave) discards an in-flight result on back/unmount, so it must not
//     say "It will finish in your Library". Fails before the fix: the sentence was unconditional.
it("without onLeave (Create) the hint gives the time and never promises the Library", async () => {
  await render(<GeneratingScreen {...baseProps} />);
  await act(async () => {});
  expect(screen.queryByText(/Library/)).toBeNull();
  expect(screen.getByText("This takes about 30–60 seconds.")).toBeTruthy();
  expect(screen.queryByText("Leave")).toBeNull();
});

it("with onLeave (Deepen) the hint promises the Library and offers Leave", async () => {
  await render(<GeneratingScreen {...baseProps} onLeave={jest.fn()} />);
  await act(async () => {});
  expect(screen.getByText("It will finish in your Library.")).toBeTruthy();
  expect(screen.queryByText(/30–60 seconds/)).toBeNull();
  expect(screen.getByText("Leave")).toBeTruthy();
});

// 6. No opaque disc wraps the logo-mark (AC #584: no background wrapper).
//    Fails when a View with backgroundColor is inserted between orbWrap and LogoMark.
it("logo-mark has no opaque background wrapper", async () => {
  await render(<GeneratingScreen {...baseProps} />);
  await act(async () => {});
  const logoMark = screen.getByTestId("logo-mark");
  const { StyleSheet } = require("react-native");
  const parentStyle = StyleSheet.flatten(logoMark.parent?.props?.style ?? {});
  expect(parentStyle.backgroundColor).toBeUndefined();
});

// 7. logoArea layout footprint is 120×120; orbit ring is absolutely positioned.
//    Fails without the fix (logoArea was 200×200, shifting all sibling elements).
it("logo-area layout footprint is 120×120 and orbit ring is absolutely positioned", async () => {
  const { StyleSheet } = require("react-native");
  await render(<GeneratingScreen {...baseProps} />);
  await act(async () => {});

  const logoArea = screen.getByTestId("logo-area");
  const areaStyle = StyleSheet.flatten(logoArea.props.style ?? {});
  expect(areaStyle.width).toBe(120);
  expect(areaStyle.height).toBe(120);

  const orbitContainer = screen.getByTestId("orbit-container");
  const orbitStyle = StyleSheet.flatten(orbitContainer.props.style ?? {});
  expect(orbitStyle.position).toBe('absolute');
});

// 5. Reduce Motion on → glow shows static opacity 0.35, not hidden (P1 fix).
//    Before fix: glow.setValue(0) — glow disappears.
//    After fix:  glow.setValue(0.35) — static glow shows.
it("sets glow to static 0.35 (not hidden) when Reduce Motion is enabled", async () => {
  jest.restoreAllMocks();
  // Re-apply animation mocks to prevent timer leaks.
  jest.spyOn(Animated, "loop").mockImplementation(noopAnim as unknown as typeof Animated.loop);
  jest.spyOn(Animated, "timing").mockImplementation(noopAnim as unknown as typeof Animated.timing);
  jest.spyOn(Animated, "sequence").mockImplementation(noopAnim as unknown as typeof Animated.sequence);
  jest.spyOn(Animated, "delay").mockImplementation(noopAnim as unknown as typeof Animated.delay);
  const setValueSpy = jest.spyOn(Animated.Value.prototype, 'setValue');
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
  jest.spyOn(AccessibilityInfo, "addEventListener").mockReturnValue({ remove: jest.fn() } as ReturnType<typeof AccessibilityInfo.addEventListener>);
  await render(<GeneratingScreen {...baseProps} />);
  await act(async () => {});
  expect(setValueSpy).toHaveBeenCalledWith(0.35);
  setValueSpy.mockRestore();
});

// Leave: GeneratingScreen shows a Leave button during the wait and calls onLeave.
it("renders a Leave button when making=true and onLeave is provided, and pressing it calls onLeave", async () => {
  const mockOnLeave = jest.fn();
  const { getByText } = await render(
    <GeneratingScreen {...baseProps} onLeave={mockOnLeave} />,
  );
  await act(async () => {});
  await fireEvent.press(getByText("Leave"));
  expect(mockOnLeave).toHaveBeenCalled();
});

// P1b (reduce-motion): Reduce Motion on → MagicDust renders with reduceMotion=true (slow pulse, not hidden).
//      Before #672 fix: MagicDust was gated on !reduceMotion — calls=0 when motion reduced.
it("renders MagicDust with reduceMotion=true when Reduce Motion is on (slow pulse instead of hiding)", async () => {
  jest.restoreAllMocks();
  jest.spyOn(Animated, "loop").mockImplementation(noopAnim as unknown as typeof Animated.loop);
  jest.spyOn(Animated, "timing").mockImplementation(noopAnim as unknown as typeof Animated.timing);
  jest.spyOn(Animated, "sequence").mockImplementation(noopAnim as unknown as typeof Animated.sequence);
  jest.spyOn(Animated, "delay").mockImplementation(noopAnim as unknown as typeof Animated.delay);
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
  jest.spyOn(AccessibilityInfo, "addEventListener").mockReturnValue({ remove: jest.fn() } as ReturnType<typeof AccessibilityInfo.addEventListener>);
  await render(<GeneratingScreen {...baseProps} />);
  await act(async () => {});
  // MagicDust must render (non-zero calls) even with reduceMotion=true,
  // and the flag must be passed through so MagicDust can show a slow pulse.
  const reducedCalls = mockMagicDust.mock.calls.filter(
    ([p]) => (p as { reduceMotion?: boolean }).reduceMotion === true,
  );
  expect(reducedCalls.length).toBeGreaterThan(0);
});

it("shows a content refusal and confirmed refund on mobile", async () => {
  await render(
    <GeneratingScreen
      {...baseProps}
      making={false}
      failedNote="The voice platform could not record this script because of its content. Try rewording it."
      creditReturned
    />,
  );
  expect(screen.getByText(/because of its content/)).toBeTruthy();
  expect(screen.getByText("Your recording balance was restored.")).toBeTruthy();
});

// P1 clipboard: CopyCode receives the full attemptId as `text`, not just the short supportCode.
it("passes full attemptId as text to CopyCode when both supportCode and attemptId are provided", async () => {
  await render(
    <GeneratingScreen
      {...baseProps}
      making={false}
      failedNote="Something went wrong"
      supportCode="sc123456"
      attemptId="attempt-full-id-123456789"
      onRetry={jest.fn()}
      onEditScript={jest.fn()}
    />,
  );
  await act(async () => {});
  expect(mockCopyCode).toHaveBeenCalled();
  const lastCall = mockCopyCode.mock.calls[mockCopyCode.mock.calls.length - 1][0] as { code: string; text: string };
  // code is the short display value; text is the clipboardText format containing the full attempt ID
  expect(lastCall.text).toContain("attempt-full-id-123456789");
  expect(lastCall.code).toBe("sc123456".slice(0, 8));
});

// P1 clipboard: CopyCode renders with attemptId slice as display code when only attemptId is present.
it("renders CopyCode using attemptId when supportCode is absent", async () => {
  await render(
    <GeneratingScreen
      {...baseProps}
      making={false}
      failedNote="Something went wrong"
      attemptId="attempt-only-id-999"
      onRetry={jest.fn()}
      onEditScript={jest.fn()}
    />,
  );
  await act(async () => {});
  expect(screen.getByTestId("copy-code")).toBeTruthy();
  const lastCall = mockCopyCode.mock.calls[mockCopyCode.mock.calls.length - 1][0] as { code: string; text: string };
  expect(lastCall.text).toContain("attempt-only-id-999");
});
