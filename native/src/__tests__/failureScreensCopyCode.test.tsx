/**
 * Issue #715: every failure screen copies its reference with CopyCode (one tap, no share sheet),
 * and the copied text is the same line everywhere, build tag included.
 *
 * Deepen and Create generation failures render GeneratingScreen; the Library re-record failure
 * renders RerecordFailureFeedback. Both take their text from `referenceText`, which is exercised
 * here for real: only the copy control and the app build are stand-ins.
 */
import React from "react";
import { render, act, screen } from "@testing-library/react-native";
import { Animated, AccessibilityInfo, Share } from "react-native";
import { GeneratingScreen } from "../create/GeneratingScreen";
import { RerecordFailureFeedback } from "../ui/RerecordFailureFeedback";
import { lastCopyCode, mockCopyCode } from "../testing/copyCodeMock";

const ATTEMPT_ID = "f4ed7135-5b44-42b3-8f92-d29db7a12577";
const SUPPORT_CODE = "f4ed7135";
const SERVER_BUILD = "1a2b3c4d";
const APP_BUILD = "app0e0f0";

jest.mock("../ui/CopyCode", () => require("../testing/copyCodeMock"));
jest.mock("@/lib/library/model", () => ({ newId: () => "00000000-0000-4000-8000-000000000000" }));
jest.mock("../config", () => ({ gitSha: "app0e0f0", PAYWALL_ENABLED: false }));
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

type Ref = { attemptId?: string; supportCode?: string; build?: string };

/** Renders the Deepen/Create generation failure screen and returns the text its Copy control would write. */
async function generationFailureText(ref: Ref): Promise<string> {
  await render(
    <GeneratingScreen wish="I am wealthy and free" making={false} failedNote="Something went wrong" {...ref} onRetry={jest.fn()} onEditScript={jest.fn()} />,
  );
  await act(async () => {});
  return lastCopyCode().text;
}

/** Renders the Library re-record failure row and returns the text its Copy control would write. */
async function rerecordFailureText(ref: Ref): Promise<string> {
  await render(<RerecordFailureFeedback message="Recording failed." {...ref} onEditScript={jest.fn()} />);
  await act(async () => {});
  return lastCopyCode().text;
}

/** The line the reference must be: "Neville ref <id> <time> <build>", at the (frozen) fake-timer clock. */
const line = (id: string, build: string) => `Neville ref ${id} ${new Date().toISOString()} ${build}`;

it("generation failure: one CopyCode, no share sheet", async () => {
  await generationFailureText({ attemptId: ATTEMPT_ID, supportCode: SUPPORT_CODE });
  expect(screen.getAllByTestId("copy-code")).toHaveLength(1);
  expect(shareSpy).not.toHaveBeenCalled();
});

it("re-record failure: one CopyCode, no share sheet", async () => {
  await rerecordFailureText({ attemptId: ATTEMPT_ID, supportCode: SUPPORT_CODE });
  expect(screen.getAllByTestId("copy-code")).toHaveLength(1);
  expect(shareSpy).not.toHaveBeenCalled();
});

it("the same attempt copies the identical line on both screens: full id, time, server build", async () => {
  const ref = { attemptId: ATTEMPT_ID, supportCode: SUPPORT_CODE, build: SERVER_BUILD };
  const expected = line(ATTEMPT_ID, SERVER_BUILD);
  expect(await generationFailureText(ref)).toBe(expected);
  expect(await rerecordFailureText(ref)).toBe(expected);
});

it("no server build (nothing answered): both screens still name a build, this app's own", async () => {
  const ref = { attemptId: ATTEMPT_ID, supportCode: SUPPORT_CODE };
  const expected = line(ATTEMPT_ID, APP_BUILD);
  expect(await generationFailureText(ref)).toBe(expected);
  expect(await rerecordFailureText(ref)).toBe(expected);
});

it("only a support code: it stands in for the id, build still present", async () => {
  const expected = line(SUPPORT_CODE, SERVER_BUILD);
  expect(await generationFailureText({ supportCode: SUPPORT_CODE, build: SERVER_BUILD })).toBe(expected);
  expect(await rerecordFailureText({ supportCode: SUPPORT_CODE, build: SERVER_BUILD })).toBe(expected);
});
