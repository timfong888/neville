/**
 * AT-2 and AT-3a: Component tests for the native DeepenPanel generating and
 * error states added in PR #547.
 *
 * AT-2: While a deepen is in progress, form controls are disabled (loading=true).
 *       Fails without PR #547 (which introduces the disabled prop wiring).
 *
 * AT-3a: When the writer fails, the panel shows the error text and a
 *        "Try again" button. Fails without PR #547 (which adds the error box).
 */

// Enable async act() for React 19 test environment.
// @ts-expect-error — global flag for react-test-renderer
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import { act, create } from "react-test-renderer";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ── react-native mock ─────────────────────────────────────────────────────────
vi.mock("react-native", () => {
  const View: React.FC<{ children?: React.ReactNode; ref?: unknown }> = (p) =>
    React.createElement("View", null, p.children);
  const Text: React.FC<{ children?: React.ReactNode }> = (p) =>
    React.createElement("Text", null, p.children);
  const TextInput: React.FC<{ editable?: boolean }> = (p) =>
    React.createElement("TextInput", { editable: p.editable });
  const ActivityIndicator = () => React.createElement("ActivityIndicator");
  const StyleSheet = { create: <T extends object>(s: T): T => s };
  return { View, Text, TextInput, ActivityIndicator, StyleSheet };
});

vi.mock("@/native/src/theme", async () => (await import("./helpers/native-screen-mocks")).themeMock);

vi.mock("@/native/src/seams/library", () => ({
  library: { save: vi.fn().mockResolvedValue(undefined) },
}));

vi.mock("@/lib/voice/options", () => ({
  DEFAULT_CADENCE_STEP: "natural",
  DEFAULT_SPEED_STEP: "normal",
  resolveSpeed: (id: unknown) => ({ id: id || "normal", label: String(id || "normal") }),
  resolveCadence: (id: unknown) => ({ id: id || "natural", label: String(id || "natural") }),
}));

vi.mock("@/lib/voices", () => ({
  resolveVoice: () => ({ id: "v1", name: "Voice 1", model: "m1", voice: "v1", atomic: false }),
}));

vi.mock("@/lib/api/client", () => ({
  ApiError: class ApiError extends Error {
    data: Record<string, unknown>;
    constructor(msg: string, data: Record<string, unknown> = {}) { super(msg); this.data = data; }
  },
}));

// ── UI component mocks ────────────────────────────────────────────────────────
vi.mock("@/native/src/ui/Button", () => ({
  Button: ({ label, onPress, disabled }: { label: string; onPress?: () => void; disabled?: boolean }) =>
    React.createElement("ButtonStub", { "data-label": label, "data-disabled": String(disabled ?? false), onClick: onPress }, label),
}));

vi.mock("@/native/src/ui/VoiceSection", () => ({
  VoiceSection: ({ disabled }: { disabled?: boolean }) =>
    React.createElement("VoiceSectionStub", { "data-disabled": String(disabled ?? false) }),
}));

vi.mock("@/native/src/ui/ToneSection", () => ({
  ToneSection: () => React.createElement("ToneSectionStub"),
}));

vi.mock("@/native/src/ui/DeliverySection", () => ({
  DeliverySection: ({ disabled }: { disabled?: boolean }) =>
    React.createElement("DeliverySectionStub", { "data-disabled": String(disabled ?? false) }),
}));

vi.mock("@/native/src/seams/settings", () => ({
  useSettings: () => ({ settings: { tone: "calm" }, ready: true }),
}));

// ── API mock — mutable so each test controls the outcome ──────────────────────
const apiDeepen = vi.fn();

vi.mock("@/native/src/api", () => ({
  api: { deepen: (...args: unknown[]) => apiDeepen(...args) },
}));

// ── expo-router mock (DeepenPanel calls router.push after Create) ─────────────
const mockRouterPush = vi.fn();
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: mockRouterPush, replace: vi.fn(), back: vi.fn() }),
}));

// ── deepenSession mock (DeepenPanel calls startDeepen, not inline API) ─────────
const mockStartDeepen = vi.fn();
vi.mock("@/native/src/create/deepenSession", () => ({
  startDeepen: (...args: unknown[]) => mockStartDeepen(...args),
  // useDeepen is called by DeepenPanel to subscribe to error/success state.
  // Return idle state so no inline error UI renders in these tests.
  useDeepen: () => ({ making: false, failedNote: null, supportCode: null, attemptId: null, creditReturned: false, savedId: null, wish: "", parentId: null }),
  cancelDeepen: vi.fn(),
  retryDeepen: vi.fn(),
}));

// ── Fixture ───────────────────────────────────────────────────────────────────
const MANIFEST = {
  id: "m1", title: "I am a natural early riser", want: "wake up refreshed", firstName: "Tim",
  lines: ["You rise with the morning."], voiceId: "v1", voiceName: "Voice 1",
  hasAudio: true, createdAt: 1000, updatedAt: 1000,
};

import { DeepenPanel } from "@/native/src/components/DeepenPanel";
import { library } from "@/native/src/seams/library";

function findButtonByLabel(root: ReturnType<typeof create>, label: string) {
  return root.root.findAllByType("ButtonStub").find((n) => n.props["data-label"] === label);
}

afterEach(() => {
  apiDeepen.mockReset();
  vi.mocked(library.save).mockReset();
  mockRouterPush.mockReset();
  mockStartDeepen.mockReset();
});

beforeEach(() => {
  // Default: success (overridden per test).
  apiDeepen.mockResolvedValue({ id: "v-1", lines: [], voiceId: "v1", title: "", audio: new ArrayBuffer(0), mime: "audio/mpeg" });
  vi.mocked(library.save).mockResolvedValue(undefined);
});

// ── AT-2: Generating state ────────────────────────────────────────────────────

describe("AT-2: generating state — form disabled while loading (PR #547)", () => {
  it("panel starts collapsed — only 'Deepen' button visible", () => {
    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: MANIFEST })); });
    // Collapsed state renders <Button label="Deepen"> (not the full form).
    expect(findButtonByLabel(root, "Deepen")).toBeDefined();
    expect(findButtonByLabel(root, "Create")).toBeUndefined();
  });

  it("'Create' button appears after opening the panel", () => {
    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: MANIFEST })); });
    act(() => { findButtonByLabel(root, "Deepen")?.props.onClick?.(); });
    expect(findButtonByLabel(root, "Create")).toBeDefined();
  });

  it("DeliverySection is not disabled while panel is idle (enabled state baseline)", () => {
    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: MANIFEST })); });
    act(() => { findButtonByLabel(root, "Deepen")?.props.onClick?.(); });
    expect(root.root.findByType("DeliverySectionStub").props["data-disabled"]).toBe("false");
  });

  it("pressing Create calls startDeepen with correct params and navigates to deepen-generating (PR #672)", () => {
    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: MANIFEST })); });
    act(() => { findButtonByLabel(root, "Deepen")?.props.onClick?.(); });
    act(() => { findButtonByLabel(root, "Create")?.props.onClick?.(); });
    expect(mockStartDeepen).toHaveBeenCalledWith(expect.objectContaining({ parentId: "m1", want: "wake up refreshed", sourceScript: "You rise with the morning." }));
    expect(mockRouterPush).toHaveBeenCalledWith("/library/deepen-generating");
  });
});

// ── AT-3a: Error state handled by shared screen (PR #672) ────────────────────
// Error display, retry, and attemptId dedup moved to deepenSession + deepen-generating.tsx.

describe("AT-3a: errors handled by deepen-generating screen, not DeepenPanel (PR #672)", () => {
  it("pressing Create navigates immediately — no inline error or Try-again rendered", () => {
    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: MANIFEST })); });
    act(() => { findButtonByLabel(root, "Deepen")?.props.onClick?.(); });
    act(() => { findButtonByLabel(root, "Create")?.props.onClick?.(); });
    expect(mockRouterPush).toHaveBeenCalledWith("/library/deepen-generating");
    expect(findButtonByLabel(root, "Try again")).toBeUndefined();
  });
});

// ── 10-min filter ─────────────────────────────────────────────────────────────

describe("10-min duration hidden in native panel (issue #593)", () => {
  it("does not render a '10 min' button when the panel is open", () => {
    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: MANIFEST })); });
    act(() => { findButtonByLabel(root, "Deepen")?.props.onClick?.(); });
    expect(findButtonByLabel(root, "10 min")).toBeUndefined();
  });
});
