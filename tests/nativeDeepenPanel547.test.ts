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
  DEFAULT_CADENCE_STEP: "normal",
  DEFAULT_SPEED_STEP: "normal",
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

// ── API mock — mutable so each test controls the outcome ──────────────────────
const apiDeepen = vi.fn();

vi.mock("@/native/src/api", () => ({
  api: { deepen: (...args: unknown[]) => apiDeepen(...args) },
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

  it("VoiceSection is not disabled while panel is idle (enabled state baseline)", () => {
    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: MANIFEST })); });
    act(() => { findButtonByLabel(root, "Deepen")?.props.onClick?.(); });
    expect(root.root.findByType("VoiceSectionStub").props["data-disabled"]).toBe("false");
  });

  it("VoiceSection is disabled while form is submitting (AT-2 core: fails without disabled wiring)", async () => {
    // Block the API so we can read state mid-flight.
    let unblock!: (v: unknown) => void;
    apiDeepen.mockReturnValue(new Promise((r) => { unblock = r; }));

    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: MANIFEST })); });
    act(() => { findButtonByLabel(root, "Deepen")?.props.onClick?.(); });

    // Trigger submit — does NOT await, so loading=true is immediately visible.
    act(() => { findButtonByLabel(root, "Create")?.props.onClick?.(); });

    // Loading is true: VoiceSection must be disabled.
    expect(root.root.findByType("VoiceSectionStub").props["data-disabled"]).toBe("true");

    // Unblock cleanly to prevent pending async state updates after test ends.
    await act(async () => {
      unblock({ id: "v-1", lines: [], voiceId: "v1", title: "", audio: new ArrayBuffer(0), mime: "audio/mpeg" });
      await Promise.resolve();
    });
  });
});

// ── AT-3a: Error state ────────────────────────────────────────────────────────

describe("AT-3a: error state — message + Try again button (PR #547)", () => {
  async function openAndFail(root: ReturnType<typeof create>, errorMsg: string) {
    apiDeepen.mockRejectedValue(new Error(errorMsg));
    act(() => { findButtonByLabel(root, "Deepen")?.props.onClick?.(); });
    await act(async () => {
      findButtonByLabel(root, "Create")?.props.onClick?.();
      // Flush the promise rejection.
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  it("'Try again' button appears after a failed submit (AT-3a: fails without error box)", async () => {
    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: MANIFEST })); });
    await openAndFail(root, "The script writer could not complete your request.");
    // Before PR #547: no error state, no Try again button.
    expect(findButtonByLabel(root, "Try again")).toBeDefined();
  });

  it("error message text from the API is shown in the tree", async () => {
    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: MANIFEST })); });
    await openAndFail(root, "This focus could not be recorded.");
    expect(JSON.stringify(root.toJSON())).toContain("could not be recorded");
  });

  it("'Try again' triggers a fresh API call (retry behaviour)", async () => {
    apiDeepen.mockRejectedValue(new Error("fail"));
    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: MANIFEST })); });
    act(() => { findButtonByLabel(root, "Deepen")?.props.onClick?.(); });

    // First submit — fails.
    await act(async () => {
      findButtonByLabel(root, "Create")?.props.onClick?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(apiDeepen).toHaveBeenCalledTimes(1);

    // Click Try again — should trigger a second submit.
    await act(async () => {
      findButtonByLabel(root, "Try again")?.props.onClick?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(apiDeepen).toHaveBeenCalledTimes(2);
  });

  it("AT-3-native: retries send the same attemptId so the server dedup guard fires (AT-3)", async () => {
    apiDeepen.mockRejectedValue(new Error("fail"));
    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: MANIFEST })); });
    act(() => { findButtonByLabel(root, "Deepen")?.props.onClick?.(); });

    // First submit — fails.
    await act(async () => {
      findButtonByLabel(root, "Create")?.props.onClick?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    // Click Try again.
    await act(async () => {
      findButtonByLabel(root, "Try again")?.props.onClick?.();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(apiDeepen).toHaveBeenCalledTimes(2);
    const opts1 = apiDeepen.mock.calls[0][1] as { attemptId?: string };
    const opts2 = apiDeepen.mock.calls[1][1] as { attemptId?: string };
    expect(opts1.attemptId).toBeTruthy();
    expect(opts1.attemptId).toBe(opts2.attemptId);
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

// ── #616: a replayed recording keeps its own focus and duration ──────────────

describe("#616-native: a retry answered with the first try's recording keeps what was recorded", () => {
  it("saves the focus and duration the server names, falling back to the form only when it names none", async () => {
    apiDeepen.mockResolvedValueOnce({
      id: "v-1", lines: ["You wake before the light."], voiceId: "v1", title: "Early light", audio: new ArrayBuffer(0), mime: "audio/mpeg",
      focus: "I am a natural early riser", durationMinutes: 3,
    });
    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: MANIFEST })); });
    act(() => { findButtonByLabel(root, "Deepen")?.props.onClick?.(); });
    act(() => { findButtonByLabel(root, "5 min")?.props.onClick?.(); }); // the form was edited before the retry
    await act(async () => {
      findButtonByLabel(root, "Create")?.props.onClick?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    const [variation] = vi.mocked(library.save).mock.calls[0];
    expect(variation.focus).toBe("I am a natural early riser");
    expect(variation.durationMinutes).toBe(3);
    expect(variation.title).toBe("Early light");
  });
});

// ── P2-native: attempt ID cleared after pending-save success ──────────────────

describe("P2-native: attempt ID cleared after a pending-save success", () => {
  it("reopening the panel after a pending-save success mints a fresh attempt ID", async () => {
    vi.mocked(library.save)
      .mockRejectedValueOnce(new Error("Could not save"))
      .mockResolvedValueOnce(undefined);

    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: MANIFEST })); });
    act(() => { findButtonByLabel(root, "Deepen")?.props.onClick?.(); });

    // First submit — API succeeds, save fails
    await act(async () => {
      findButtonByLabel(root, "Create")?.props.onClick?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    const opts1 = apiDeepen.mock.calls[0][1] as { attemptId?: string };

    // Retry save only — succeeds, panel closes, attemptIdRef cleared (P2 fix)
    await act(async () => {
      findButtonByLabel(root, "Try again")?.props.onClick?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(apiDeepen).toHaveBeenCalledTimes(1);

    // Reopen and submit — must get a fresh attempt ID
    act(() => { findButtonByLabel(root, "Deepen")?.props.onClick?.(); });
    await act(async () => {
      findButtonByLabel(root, "Create")?.props.onClick?.();
      await Promise.resolve();
      await Promise.resolve();
    });

    const opts2 = apiDeepen.mock.calls[1][1] as { attemptId?: string };
    expect(opts1.attemptId).toBeTruthy();
    expect(opts2.attemptId).toBeTruthy();
    expect(opts1.attemptId).not.toBe(opts2.attemptId);
  });
});

// ── P1-native: 409 attempt_already_used shows library-check message ───────────

describe("P1-native: 409 attempt_already_used shows library-check message, not 'Try again'", () => {
  it("shows special message and 'Try again anyway'; Try again anyway sends a fresh attempt ID", async () => {
    const { ApiError } = await import("@/lib/api/client");
    apiDeepen
      .mockRejectedValueOnce(
        new ApiError("This recording request was already received.", { code: "attempt_already_used", supportCode: "abc" })
      )
      .mockResolvedValueOnce({ id: "v-2", lines: [], voiceId: "v1", title: "", audio: new ArrayBuffer(0), mime: "audio/mpeg" });

    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: MANIFEST })); });
    act(() => { findButtonByLabel(root, "Deepen")?.props.onClick?.(); });

    // First submit — returns attempt_already_used
    await act(async () => {
      findButtonByLabel(root, "Create")?.props.onClick?.();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(JSON.stringify(root.toJSON())).toContain("We already received this request, but could not confirm it finished");
    expect(findButtonByLabel(root, "Try again")).toBeUndefined();
    expect(findButtonByLabel(root, "Try again anyway")).toBeDefined();

    const opts1 = apiDeepen.mock.calls[0][1] as { attemptId?: string };

    // Click "Try again anyway" — must send a fresh attempt ID
    await act(async () => {
      findButtonByLabel(root, "Try again anyway")?.props.onClick?.();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(apiDeepen).toHaveBeenCalledTimes(2);
    const opts2 = apiDeepen.mock.calls[1][1] as { attemptId?: string };
    expect(opts1.attemptId).toBeTruthy();
    expect(opts2.attemptId).toBeTruthy();
    expect(opts1.attemptId).not.toBe(opts2.attemptId);
  });
});

// ── P1-native copy: recovery text for attempt_already_used ────────────────────

describe("P1-native copy: 409 attempt_already_used shows the correct recovery text", () => {
  it("shows 'We received your earlier request' — fails if old library-check copy is used", async () => {
    const { ApiError } = await import("@/lib/api/client");
    apiDeepen.mockRejectedValueOnce(
      new ApiError("This recording request was already received.", { code: "attempt_already_used" })
    );

    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: MANIFEST })); });
    act(() => { findButtonByLabel(root, "Deepen")?.props.onClick?.(); });

    await act(async () => {
      findButtonByLabel(root, "Create")?.props.onClick?.();
      await Promise.resolve();
      await Promise.resolve();
    });

    const json = JSON.stringify(root.toJSON());
    expect(json).toContain("We already received this request, but could not confirm it finished");
    expect(json).not.toContain("already be in your library");
    expect(json).not.toContain("did not arrive");
  });
});
