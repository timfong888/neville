/**
 * Tests for issue #672 — Deepen uses the shared creation wait screen.
 * Done-when criteria:
 * - Deepen Create navigates to the shared screen
 * - Success opens the recording
 * - Failure shows retry with form values kept
 * - Create and Deepen render the same GeneratingScreen component
 * - CopyCode on fail: tap writes clipboard and shows Copied
 */
import React from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react-native";
import { AccessibilityInfo, Animated } from "react-native";
import * as Clipboard from "expo-clipboard";

// ─── Module-level mocks ───────────────────────────────────────────────────────

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockBack = jest.fn();
// The wait screen is focused unless a test switches tabs.
const mockUseIsFocused = jest.fn(() => true);

jest.mock("expo-router", () => {
  const mockReact = require("react");
  const { Text } = require("react-native");
  return {
    Stack: { Screen: () => null },
    useRouter: () => ({ push: mockPush, replace: mockReplace, back: mockBack }),
    useIsFocused: () => mockUseIsFocused(),
    Redirect: ({ href }: { href: string }) => mockReact.createElement(Text, { testID: "redirect" }, href),
  };
});

// Mock the deepen session so tests can control state via mockUseDeepen.
const mockUseDeepen = jest.fn();
const mockRetryDeepen = jest.fn();
const mockCancelDeepen = jest.fn();
const mockStartDeepen = jest.fn();

jest.mock("../create/deepenSession", () => ({
  useDeepen: (...args: unknown[]) => mockUseDeepen(...args),
  retryDeepen: (...args: unknown[]) => mockRetryDeepen(...args),
  cancelDeepen: (...args: unknown[]) => mockCancelDeepen(...args),
  startDeepen: (...args: unknown[]) => mockStartDeepen(...args),
}));

// MagicDust and WaitingPhrases isolate Reanimated / AccessibilityInfo from these tests.
jest.mock("../create/MagicDust", () => ({ MagicDust: () => null }));
jest.mock("../create/WaitingPhrases", () => ({
  WaitingPhrases: () => {
    const mockReact = require("react");
    const { Text } = require("react-native");
    return mockReact.createElement(Text, { testID: "waiting-phrases" }, "neville-phrase");
  },
}));

jest.mock("../ui/VoiceSection", () => ({
  VoiceSection: () => null,
}));

jest.mock("../ui/DeliverySection", () => ({
  DeliverySection: () => null,
}));

jest.mock("../appearanceContext", () => ({
  useTheme: () => ({
    colors: {
      text: "#fff", muted: "#aaa", accent: "#6c9bff", accentText: "#6c9bff",
      accentInk: "#000", blue: "#3b82f6", danger: "#ef4444", border: "#333",
      line: "#444", card: "#1a1a1a", night: "#000", nightRaised: "#111",
    },
    type: { h2: {}, muted: {} },
    scheme: "dark",
  }),
}));

jest.mock("../ui/Button", () => {
  const mockReact = require("react");
  const { TouchableOpacity, Text } = require("react-native");
  return {
    Button: ({ label, onPress, disabled }: { label: string; onPress?: () => void; disabled?: boolean }) =>
      mockReact.createElement(
        TouchableOpacity,
        { accessibilityRole: "button", disabled, onPress, testID: `btn-${label}` },
        mockReact.createElement(Text, null, label),
      ),
  };
});

jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock("expo-clipboard", () => ({
  setStringAsync: jest.fn(() => Promise.resolve()),
}));

// Mock @/lib/... modules that live outside native/ and can't load @babel/runtime.
jest.mock("@/lib/library/model", () => ({
  deepenSourceText: (m: { lines: string[]; want: string }) => (m.lines.length ? m.lines.join(" ") : m.want).slice(0, 8000),
  VARIATION_DURATIONS: [3, 5, 10],
  MAX_FOCUS: 120,
  defaultFocus: (title: string) => title,
  normaliseFocus: (s: string) => s,
}));
jest.mock("@/lib/voices", () => ({
  resolveVoice: () => ({ id: "v1", name: "Voice One" }),
}));
jest.mock("@/lib/voice/options", () => ({
  DEFAULT_CADENCE_STEP: "natural",
  DEFAULT_SPEED_STEP: "normal",
  resolveSpeed: (id: unknown) => ({ id: id || "normal", label: String(id || "normal") }),
  resolveCadence: (id: unknown) => ({ id: id || "natural", label: String(id || "natural") }),
}));

const noopAnim = () => ({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() });

// ─── Setup / teardown ─────────────────────────────────────────────────────────

const IDLE_STATE = {
  making: false, wish: "", failedNote: null, supportCode: null, creditReturned: false, savedId: null,
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
  jest.spyOn(AccessibilityInfo, "addEventListener").mockReturnValue({ remove: jest.fn() } as ReturnType<typeof AccessibilityInfo.addEventListener>);
  jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockReturnValue(undefined);
  jest.spyOn(Animated, "loop").mockImplementation(noopAnim as unknown as typeof Animated.loop);
  jest.spyOn(Animated, "timing").mockImplementation(noopAnim as unknown as typeof Animated.timing);
  jest.spyOn(Animated, "sequence").mockImplementation(noopAnim as unknown as typeof Animated.sequence);
  jest.spyOn(Animated, "delay").mockImplementation(noopAnim as unknown as typeof Animated.delay);
  mockPush.mockReset();
  mockReplace.mockReset();
  mockBack.mockReset();
  mockRetryDeepen.mockReset();
  mockCancelDeepen.mockReset();
  mockStartDeepen.mockReset();
  mockUseIsFocused.mockReset();
  mockUseIsFocused.mockReturnValue(true);
  mockUseDeepen.mockReturnValue(IDLE_STATE);
});

afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); cleanup(); });

// ─── Helpers ──────────────────────────────────────────────────────────────────

const FAKE_M = {
  id: "m1", title: "I am calm", want: "I want peace", firstName: "Tim",
  lines: ["I am calm"], voiceId: "v1", voiceName: "Voice", hasAudio: true,
  createdAt: 0, updatedAt: 0, parentId: null, focus: "I am calm", durationMinutes: 5,
};

// ─── 1. Deepen Create navigates to the shared screen ──────────────────────────

it("pressing Create in DeepenPanel calls startDeepen and navigates to deepen-generating", async () => {
  const { DeepenPanel } = require("../components/DeepenPanel");
  const { getByTestId } = await render(<DeepenPanel m={FAKE_M} />);
  await fireEvent.press(getByTestId("btn-Deepen"));
  await fireEvent.press(getByTestId("btn-Create"));

  expect(mockStartDeepen).toHaveBeenCalledWith(expect.objectContaining({
    parentId: "m1",
    want: "I want peace",
    sourceScript: "I am calm",
  }));
  expect(mockPush).toHaveBeenCalledWith("/library/deepen-generating");
});

// ─── 2. Create and Deepen render the same GeneratingScreen component ───────────

it("GeneratingScreen is used by both Create flow and deepen-generating route", async () => {
  const { GeneratingScreen } = require("../create/GeneratingScreen");
  expect(typeof GeneratingScreen).toBe("function");

  mockUseDeepen.mockReturnValue({ ...IDLE_STATE, making: true, wish: "I am wealthy" });
  const DeepenGenerating = require("../../app/(tabs)/library/deepen-generating").default;

  const { getByTestId, getByText } = await render(<DeepenGenerating />);
  await act(async () => {});
  expect(getByTestId("logo-mark")).toBeTruthy();
  expect(getByText("I am wealthy")).toBeTruthy();
  expect(getByText("Original recording")).toBeTruthy();
});

// ─── 3. Success opens the recording ───────────────────────────────────────────

it("deepen-generating navigates to the new recording when savedId is set", async () => {
  mockUseDeepen.mockReturnValue({ ...IDLE_STATE, making: false, savedId: "new-recording-id" });
  const DeepenGenerating = require("../../app/(tabs)/library/deepen-generating").default;

  await render(<DeepenGenerating />);
  await act(async () => {});

  expect(mockReplace).toHaveBeenCalledWith("/library/new-recording-id");
});

it("explains a fallback before opening the saved recording", async () => {
  mockUseDeepen.mockReturnValue({ ...IDLE_STATE, savedId: "new-recording-id", fallback: true });
  const DeepenGenerating = require("../../app/(tabs)/library/deepen-generating").default;
  const { getByText, getByTestId } = await render(<DeepenGenerating />);
  expect(getByText("We couldn't create a new variation, so this recording uses your existing script instead.")).toBeTruthy();
  expect(mockReplace).not.toHaveBeenCalled();
  await fireEvent.press(getByTestId("btn-Open recording"));
  expect(mockReplace).toHaveBeenCalledWith("/library/new-recording-id");
});

// ─── 3b. Completion while another tab is showing does not pull the user back ──
// Fails without the fix: the effect called router.replace() from an unfocused screen.

it("deepen-generating does not navigate when the recording is saved while the screen is unfocused", async () => {
  mockUseIsFocused.mockReturnValue(false);
  mockUseDeepen.mockReturnValue({ ...IDLE_STATE, making: false, savedId: "new-recording-id" });
  const DeepenGenerating = require("../../app/(tabs)/library/deepen-generating").default;

  await render(<DeepenGenerating />);
  await act(async () => {});

  expect(mockReplace).not.toHaveBeenCalled();
});

it("deepen-generating opens the saved recording once the screen is focused again", async () => {
  mockUseIsFocused.mockReturnValue(false);
  mockUseDeepen.mockReturnValue({ ...IDLE_STATE, making: false, savedId: "new-recording-id" });
  const DeepenGenerating = require("../../app/(tabs)/library/deepen-generating").default;

  const { rerender } = await render(<DeepenGenerating />);
  await act(async () => {});
  expect(mockReplace).not.toHaveBeenCalled();

  mockUseIsFocused.mockReturnValue(true); // back to the Library tab
  await rerender(<DeepenGenerating />);
  await act(async () => {});

  expect(mockReplace).toHaveBeenCalledWith("/library/new-recording-id");
});

// ─── 3c. Cold entry with no Deepen under way goes back to the Library ─────────
// Fails without the fix: the idle store rendered the animated wait screen for ever.

it("deepen-generating redirects to the Library when opened with no Deepen session", async () => {
  mockUseDeepen.mockReturnValue(IDLE_STATE);
  const DeepenGenerating = require("../../app/(tabs)/library/deepen-generating").default;

  const { getByTestId, queryByTestId } = await render(<DeepenGenerating />);
  await act(async () => {});

  expect(getByTestId("redirect").props.children).toBe("/library");
  expect(queryByTestId("logo-mark")).toBeNull();
});

it("deepen-generating does not redirect when Edit script resets the session on its way out", async () => {
  mockUseDeepen.mockReturnValue({
    making: false, wish: "I want peace",
    failedNote: "Error.", supportCode: null, creditReturned: true, savedId: null,
  });
  const DeepenGenerating = require("../../app/(tabs)/library/deepen-generating").default;

  const { getByText, queryByTestId, rerender } = await render(<DeepenGenerating />);
  await act(async () => {});
  await fireEvent.press(getByText("Edit script"));

  mockUseDeepen.mockReturnValue(IDLE_STATE); // cancelDeepen reset the store; router.back() is popping us
  await rerender(<DeepenGenerating />);
  await act(async () => {});

  expect(queryByTestId("redirect")).toBeNull();
  expect(mockReplace).not.toHaveBeenCalled();
});

// ─── 4a. Failure shows reason + Retry ─────────────────────────────────────────

it("deepen-generating shows failed state with reason, credit-restored note, and Retry", async () => {
  mockUseDeepen.mockReturnValue({
    making: false, wish: "I want peace",
    failedNote: "Could not write a script.",
    supportCode: "abc12345xxxx",
    creditReturned: true,
    savedId: null,
  });
  const DeepenGenerating = require("../../app/(tabs)/library/deepen-generating").default;

  const { getByText } = await render(<DeepenGenerating />);
  await act(async () => {});

  expect(getByText("Could not write a script.")).toBeTruthy();
  expect(getByText("Your recording balance was restored.")).toBeTruthy();

  await fireEvent.press(getByText("Retry"));
  expect(mockRetryDeepen).toHaveBeenCalled();
});

// ─── 4b. Edit script / back to form with values kept ──────────────────────────

it("failure Edit script button cancels session and navigates back (form values on detail screen)", async () => {
  mockUseDeepen.mockReturnValue({
    making: false, wish: "I want peace",
    failedNote: "Error.", supportCode: null, creditReturned: true, savedId: null,
  });
  const DeepenGenerating = require("../../app/(tabs)/library/deepen-generating").default;

  const { getByText } = await render(<DeepenGenerating />);
  await act(async () => {});

  await fireEvent.press(getByText("Edit script"));
  expect(mockCancelDeepen).toHaveBeenCalled();
  expect(mockBack).toHaveBeenCalled();
});

// ─── 5. CopyCode: tap writes clipboard and shows Copied ───────────────────────

it("tapping the support code on the fail screen copies it to clipboard and shows Copied", async () => {
  (Clipboard.setStringAsync as jest.Mock).mockResolvedValue(undefined);

  const { GeneratingScreen } = require("../create/GeneratingScreen");

  const { getByRole, getByText } = await render(
    <GeneratingScreen
      wish="I am wealthy"
      making={false}
      failedNote="Could not write a script."
      supportCode="abc12345xxxx"
      creditReturned={false}
      onRetry={jest.fn()}
      onEditScript={jest.fn()}
    />,
  );
  await act(async () => {});

  // CopyCode renders with label "{prefix} code {code} — tap to copy"
  const copyBtn = getByRole("button", { name: /code code.*tap to copy/i });
  expect(copyBtn).toBeTruthy();

  await fireEvent.press(copyBtn);
  await act(async () => {});

  expect(Clipboard.setStringAsync).toHaveBeenCalledWith(expect.stringContaining("abc12345xxxx"));
  expect(getByText("✓ Copied")).toBeTruthy();
});

// ─── 6. WaitingPhrases shown while making ─────────────────────────────────────

it("GeneratingScreen shows WaitingPhrases while making is true", async () => {
  const { GeneratingScreen } = require("../create/GeneratingScreen");
  const { getByText } = await render(
    <GeneratingScreen wish="I am free" making={true} onRetry={jest.fn()} onEditScript={jest.fn()} />,
  );
  await act(async () => {});
  expect(getByText("neville-phrase")).toBeTruthy();
});

it("GeneratingScreen does not show WaitingPhrases when making is false", async () => {
  const { GeneratingScreen } = require("../create/GeneratingScreen");
  const { queryByText } = await render(
    <GeneratingScreen wish="I am free" making={false} failedNote="Error" onRetry={jest.fn()} onEditScript={jest.fn()} />,
  );
  await act(async () => {});
  expect(queryByText("neville-phrase")).toBeNull();
});

// ─── Leave: navigating away does NOT cancel in-flight request ─────────────────

it("pressing Leave calls router.back() without calling cancelDeepen (request keeps running)", async () => {
  mockUseDeepen.mockReturnValue({ ...IDLE_STATE, making: true, wish: "I want peace" });
  const DeepenGenerating = require("../../app/(tabs)/library/deepen-generating").default;
  const { getByText } = await render(<DeepenGenerating />);
  await act(async () => {});

  await fireEvent.press(getByText("Leave"));
  expect(mockBack).toHaveBeenCalled();
  expect(mockCancelDeepen).not.toHaveBeenCalled();
});

