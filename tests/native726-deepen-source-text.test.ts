/**
 * AT-726: Deepen sends the recording's current script, not its original wish.
 *
 * Criteria from issue #726:
 * 1. want = m.lines.join(" "), not m.want, when lines differ from want.
 * 2. DeepenState.wish holds the recording's title, not the want text.
 * 3. When lines = [], fall back to m.want.
 * 4. Full-length valid scripts are preserved.
 *
 * These tests fail without the fix (DeepenPanel sent m.want and displayed want on the wait screen).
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
  const StyleSheet = { create: <T extends object>(s: T): T => s };
  return { View, Text, TextInput, StyleSheet };
});

vi.mock("@/native/src/theme", async () => (await import("./helpers/native-screen-mocks")).themeMock);

vi.mock("@/native/src/seams/library", () => ({
  library: { save: vi.fn().mockResolvedValue(undefined) },
}));

vi.mock("@/lib/voice/options", () => ({
  DEFAULT_CADENCE_STEP: "natural",
  DEFAULT_SPEED_STEP: "normal",
  resolveSpeed: (id: unknown) => ({ id: id || "normal", label: String(id || "normal"), speed: 1 }),
  resolveCadence: (id: unknown) => ({ id: id || "natural", label: String(id || "natural"), pauseMs: 500 }),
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

vi.mock("@/native/src/ui/Button", () => ({
  Button: ({ label, onPress, disabled }: { label: string; onPress?: () => void; disabled?: boolean }) =>
    React.createElement("ButtonStub", { "data-label": label, "data-disabled": String(disabled ?? false), onClick: onPress }, label),
}));

vi.mock("@/native/src/ui/DeliverySection", () => ({
  DeliverySection: ({ disabled }: { disabled?: boolean }) =>
    React.createElement("DeliverySectionStub", { "data-disabled": String(disabled ?? false) }),
}));

vi.mock("@/native/src/seams/settings", () => ({
  useSettings: () => ({ settings: { tone: "calm" }, ready: true }),
}));

const mockStartDeepen = vi.fn();
vi.mock("@/native/src/create/deepenSession", () => ({
  startDeepen: (...args: unknown[]) => mockStartDeepen(...args),
  useDeepen: () => ({ making: false, failedNote: null, supportCode: null, attemptId: null, creditReturned: false, savedId: null, wish: "", parentId: null }),
  cancelDeepen: vi.fn(),
  retryDeepen: vi.fn(),
}));

const mockRouterPush = vi.fn();
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: mockRouterPush, replace: vi.fn(), back: vi.fn() }),
}));

// ── Fixtures ─────────────────────────────────────────────────────────────────

const EDITED_RECORDING = {
  id: "m1",
  title: "I am a natural early riser",
  want: "wake up refreshed",
  firstName: "Tim",
  lines: ["You rise with the morning.", "The sun greets you warmly.", "You feel alive and ready."],
  voiceId: "v1",
  voiceName: "Voice 1",
  hasAudio: true,
  createdAt: 1000,
  updatedAt: 1000,
};

const EMPTY_LINES_RECORDING = {
  ...EDITED_RECORDING,
  id: "m2",
  lines: [],
};

import { DeepenPanel } from "@/native/src/components/DeepenPanel";
import { MAX_LINE, MAX_LINES } from "@/lib/library/model";

function findButtonByLabel(root: ReturnType<typeof create>, label: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return root.root.findAllByType("ButtonStub" as any).find((n: any) => n.props["data-label"] === label);
}

function openAndCreate(root: ReturnType<typeof create>) {
  act(() => { findButtonByLabel(root, "Deepen")?.props.onClick?.(); });
  act(() => { findButtonByLabel(root, "Create")?.props.onClick?.(); });
}

afterEach(() => {
  mockStartDeepen.mockReset();
  mockRouterPush.mockReset();
});

// ── Criterion 1: send the original wish and current script separately ──────────

describe("AT-726-1: Deepen sends the original wish and joined lines separately", () => {
  it("startDeepen receives both the original wish and the joined script lines", () => {
    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: EDITED_RECORDING })); });
    openAndCreate(root);

    const params = mockStartDeepen.mock.calls[0][0];
    expect(params.want).toBe("wake up refreshed");
    expect(params.sourceScript).toBe("You rise with the morning. The sun greets you warmly. You feel alive and ready.");
  });
});

// ── Criterion 2: wish = title, not want ─────────────────────────────────────

describe("AT-726-2: startDeepen passes sourceTitle for the wait screen", () => {
  it("startDeepen params include sourceTitle matching the recording's title", () => {
    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: EDITED_RECORDING })); });
    openAndCreate(root);

    const params = mockStartDeepen.mock.calls[0][0];
    expect(params.sourceTitle).toBe("I am a natural early riser");
  });
});

// ── Criterion 3: empty lines fall back to m.want ────────────────────────────

describe("AT-726-3: empty lines fall back to m.want", () => {
  it("startDeepen receives m.want when lines is empty", () => {
    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: EMPTY_LINES_RECORDING })); });
    openAndCreate(root);

    const params = mockStartDeepen.mock.calls[0][0];
    expect(params.want).toBe("wake up refreshed");
    expect(params.sourceScript).toBeUndefined();
  });
});

describe("AT-726-4: full-length scripts", () => {
  it("startDeepen receives all valid lines and separators", () => {
    const lines = Array.from({ length: MAX_LINES }, (_, i) => String(i % 10).repeat(MAX_LINE));
    const longRecording = { ...EDITED_RECORDING, id: "m3", lines };
    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: longRecording })); });
    openAndCreate(root);

    const params = mockStartDeepen.mock.calls[0][0];
    expect(params.want).toBe(EDITED_RECORDING.want);
    expect(params.sourceScript).toBe(lines.join(" "));
  });

  it("uses the wish for whitespace-only lines", () => {
    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: { ...EDITED_RECORDING, lines: [" ", "\t"] } })); });
    openAndCreate(root);
    const params = mockStartDeepen.mock.calls[0][0];
    expect(params.want).toBe(EDITED_RECORDING.want);
    expect(params.sourceScript).toBeUndefined();
  });
});
