/**
 * Tests for issue #715 — all failure screens use CopyCode, not Share.share.
 * Test 1 (GeneratingScreen) passes on main; tests 2–4 fail on main and pass after the fix.
 */
import React from "react";
import { render, act } from "@testing-library/react-native";
import { Animated, AccessibilityInfo, Share } from "react-native";
import { GeneratingScreen } from "../create/GeneratingScreen";
import { RerecordFailureFeedback } from "../ui/RerecordFailureFeedback";

const ATTEMPT_ID = "f4ed7135-5b44-42b3-8f92-d29db7a12577";
const SUPPORT_CODE = "sc123456";
const BUILD = "b200";

jest.mock("@/lib/attemptId", () => ({
  newAttemptId: () => "attempt-1",
  codeRef: (id: string) => (id ?? "").replace(/-/g, "").slice(0, 8).toLowerCase(),
  shortRef: (id: string) => {
    const h = (id ?? "").replace(/-/g, "").slice(0, 8).toUpperCase();
    return `${h.slice(0, 4)}-${h.slice(4, 8)}`;
  },
  copyLine: (id: string, build = "") => {
    const t = "2026-12-13T00:00:00.000Z";
    return build ? `Neville ref ${id} ${t} ${build}` : `Neville ref ${id} ${t}`;
  },
  clipboardText: (attemptId?: string | null, supportCode?: string | null, build = "") => {
    const id = attemptId ?? supportCode ?? "";
    const t = "2026-12-13T00:00:00.000Z";
    return build ? `Neville ref ${id} ${t} ${build}` : `Neville ref ${id} ${t}`;
  },
}));

const mockCopyCode = jest.fn((_: unknown) => null);
jest.mock("../ui/CopyCode", () => ({
  CopyCode: (props: unknown) => {
    mockCopyCode(props);
    const { code, prefix = "Support" } = props as { code: string; prefix?: string };
    const mockReact = require("react");
    const { Text } = require("react-native");
    return mockReact.createElement(Text, { testID: "copy-code" }, `${prefix}: ${code}`);
  },
}));

jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock("../create/WaitingPhrases", () => ({ WaitingPhrases: () => null }));
jest.mock("../create/MagicDust", () => ({ MagicDust: () => null }));
jest.mock("expo-linear-gradient", () => ({
  LinearGradient: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock("../appearanceContext", () => ({
  useTheme: () => ({
    colors: {
      text: "#fff", card: "#222", line: "#333", accent: "#0af", muted: "#aaa",
      blue: "#00f", danger: "#f00", warn: "#f80", border: "#555",
    },
    type: { muted: {}, body: {} },
  }),
}));

const noopAnim = () => ({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() });
const shareSpy = jest.spyOn(Share, "share");

beforeEach(() => {
  jest.useFakeTimers();
  mockCopyCode.mockClear();
  shareSpy.mockClear();
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
  jest.spyOn(AccessibilityInfo, "addEventListener").mockReturnValue({ remove: jest.fn() } as ReturnType<typeof AccessibilityInfo.addEventListener>);
  jest.spyOn(Animated, "loop").mockImplementation(noopAnim as unknown as typeof Animated.loop);
  jest.spyOn(Animated, "timing").mockImplementation(noopAnim as unknown as typeof Animated.timing);
  jest.spyOn(Animated, "sequence").mockImplementation(noopAnim as unknown as typeof Animated.sequence);
  jest.spyOn(Animated, "delay").mockImplementation(noopAnim as unknown as typeof Animated.delay);
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

// 1. Deepen/Create generation failure — GeneratingScreen already uses CopyCode on main (passes on main).
it("GeneratingScreen failure: uses CopyCode and does not call Share.share", async () => {
  await render(
    <GeneratingScreen
      wish="I am wealthy and free"
      making={false}
      failedNote="Something went wrong"
      supportCode={SUPPORT_CODE}
      attemptId={ATTEMPT_ID}
      onRetry={jest.fn()}
      onEditScript={jest.fn()}
    />,
  );
  await act(async () => {});
  expect(mockCopyCode).toHaveBeenCalled();
  expect(shareSpy).not.toHaveBeenCalled();
});

// 1b. GeneratingScreen passes the shared clipboardText format in `text` prop.
it("GeneratingScreen failure: CopyCode text prop uses clipboardText format with attemptId", async () => {
  await render(
    <GeneratingScreen
      wish="I am wealthy and free"
      making={false}
      failedNote="Something went wrong"
      supportCode={SUPPORT_CODE}
      attemptId={ATTEMPT_ID}
      onRetry={jest.fn()}
      onEditScript={jest.fn()}
    />,
  );
  await act(async () => {});
  expect(mockCopyCode).toHaveBeenCalled();
  const lastCall = mockCopyCode.mock.calls[mockCopyCode.mock.calls.length - 1][0] as { text: string };
  expect(lastCall.text).toContain(ATTEMPT_ID);
});

// 1c. When only supportCode is present, GeneratingScreen copies it via clipboardText.
it("GeneratingScreen failure: CopyCode text prop uses clipboardText format with supportCode only", async () => {
  await render(
    <GeneratingScreen
      wish="I am wealthy and free"
      making={false}
      failedNote="Something went wrong"
      supportCode={SUPPORT_CODE}
      onRetry={jest.fn()}
      onEditScript={jest.fn()}
    />,
  );
  await act(async () => {});
  expect(mockCopyCode).toHaveBeenCalled();
  const lastCall = mockCopyCode.mock.calls[mockCopyCode.mock.calls.length - 1][0] as { text: string };
  expect(lastCall.text).toContain(SUPPORT_CODE);
});

// 1d. When build is provided, GeneratingScreen forwards it to the clipboard text.
it("GeneratingScreen failure: CopyCode text prop includes build when provided", async () => {
  await render(
    <GeneratingScreen
      wish="I am wealthy and free"
      making={false}
      failedNote="Something went wrong"
      supportCode={SUPPORT_CODE}
      attemptId={ATTEMPT_ID}
      build={BUILD}
      onRetry={jest.fn()}
      onEditScript={jest.fn()}
    />,
  );
  await act(async () => {});
  expect(mockCopyCode).toHaveBeenCalled();
  const lastCall = mockCopyCode.mock.calls[mockCopyCode.mock.calls.length - 1][0] as { text: string };
  expect(lastCall.text).toContain(BUILD);
});

// 2. Re-record failure — RerecordFailureFeedback currently uses Button+onCopy (FAILS on main).
it("RerecordFailureFeedback with reference: uses CopyCode and does not call Share.share", async () => {
  await render(
    <RerecordFailureFeedback
      message="Recording failed. Try again."
      supportCode={SUPPORT_CODE}
      attemptId={ATTEMPT_ID}
      onEditScript={jest.fn()}
    />,
  );
  await act(async () => {});
  expect(mockCopyCode).toHaveBeenCalled();
  expect(shareSpy).not.toHaveBeenCalled();
});

// 3. CopyCode receives the full attemptId in `text` from RerecordFailureFeedback (FAILS on main).
it("RerecordFailureFeedback passes full attemptId to CopyCode text prop", async () => {
  await render(
    <RerecordFailureFeedback
      message="Recording failed."
      supportCode={SUPPORT_CODE}
      attemptId={ATTEMPT_ID}
      onEditScript={jest.fn()}
    />,
  );
  await act(async () => {});
  expect(mockCopyCode).toHaveBeenCalled();
  const lastCall = mockCopyCode.mock.calls[mockCopyCode.mock.calls.length - 1][0] as { text: string };
  expect(lastCall.text).toContain(ATTEMPT_ID);
});

// 4. When only supportCode is present, CopyCode receives it in text (FAILS on main).
it("RerecordFailureFeedback with only supportCode: uses CopyCode with supportCode in text", async () => {
  await render(
    <RerecordFailureFeedback
      message="Recording failed."
      supportCode={SUPPORT_CODE}
      onEditScript={jest.fn()}
    />,
  );
  await act(async () => {});
  expect(mockCopyCode).toHaveBeenCalled();
  const lastCall = mockCopyCode.mock.calls[mockCopyCode.mock.calls.length - 1][0] as { text: string };
  expect(lastCall.text).toContain(SUPPORT_CODE);
});
