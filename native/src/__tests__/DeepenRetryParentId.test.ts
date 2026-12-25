/**
 * P2 regression: retryDeepen must preserve parentId so DeepenPanel keeps
 * showing the error on the same recording's form after a second failure.
 * Tests the real retryDeepen() — no React component rendering, no cross-test
 * state leakage via useSyncExternalStore.
 */
import { startDeepen, retryDeepen, getDeepenState } from "../create/deepenSession";
import { ApiError } from "@/lib/api/client";

jest.mock("../api", () => ({ api: { deepen: jest.fn() } }));
jest.mock("../create/saveRecovery", () => ({
  keepAndSave: jest.fn(),
  retryPendingSave: jest.fn(),
}));
jest.mock("@/lib/voices", () => ({ describeVoice: () => ({ id: "v1", name: "Voice" }) }));
jest.mock("@/lib/attemptId", () => ({ newAttemptId: jest.fn(() => "attempt-1") }));
jest.mock("@/lib/api/client", () => jest.requireActual("@/lib/api/client"));

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

it("retry that fails again still shows the error on the same recording's form (P2)", async () => {
  const { api } = jest.requireMock("../api") as { api: { deepen: jest.Mock } };
  api.deepen.mockRejectedValue(new Error("Network error"));

  startDeepen({ parentId: "m1", want: "test", focus: "I am calm", name: "Tim", voiceId: "v1", durationMinutes: 5 });
  await flush();

  expect(getDeepenState().parentId).toBe("m1");
  expect(getDeepenState().failedNote).not.toBeNull();

  // Retry also fails — parentId must survive the retry reset
  retryDeepen();
  await flush();

  // Without the fix, parentId becomes null and DeepenPanel hides the error
  expect(getDeepenState().parentId).toBe("m1");
  expect(getDeepenState().failedNote).not.toBeNull();
});

it("retains fallback status and the recording title after a failed save is retried", async () => {
  const { api } = jest.requireMock("../api") as { api: { deepen: jest.Mock } };
  api.deepen.mockReset();
  const recovery = jest.requireMock("../create/saveRecovery") as { keepAndSave: jest.Mock; retryPendingSave: jest.Mock };
  api.deepen.mockResolvedValueOnce({ id: "new-id", audio: new ArrayBuffer(1), mime: "audio/wav", lines: ["line"], voiceId: "v1", source: "template" });
  recovery.keepAndSave.mockResolvedValueOnce({ ok: false, reason: "save failed" });
  recovery.retryPendingSave.mockResolvedValueOnce({ ok: true });
  startDeepen({ parentId: "m1", want: "Older saved script", originalWish: Promise.resolve("Original wish"), sourceScript: "line", sourceTitle: "My recording", focus: "I am calm", name: "Tim", voiceId: "v1", durationMinutes: 5 });
  await flush();
  expect(api.deepen).toHaveBeenLastCalledWith(expect.objectContaining({ want: "Original wish", sourceScript: "line" }), expect.anything());
  expect(recovery.keepAndSave).toHaveBeenLastCalledWith(expect.objectContaining({
    variation: expect.objectContaining({ want: "Original wish" }),
  }));
  retryDeepen();
  expect(getDeepenState().wish).toBe("My recording");
  await flush();
  expect(getDeepenState()).toEqual(expect.objectContaining({ savedId: "new-id", fallback: true }));
  expect(api.deepen).toHaveBeenCalledTimes(1);
});

it("reuses an uncertain attempt until the ledger confirms the refund", async () => {
  const { api } = jest.requireMock("../api") as { api: { deepen: jest.Mock } };
  const { newAttemptId } = jest.requireMock("@/lib/attemptId") as { newAttemptId: jest.Mock };
  newAttemptId.mockReturnValueOnce("first").mockReturnValueOnce("fresh");
  api.deepen.mockReset()
    .mockRejectedValueOnce(new ApiError("Refund pending.", 503, "refund_pending"))
    .mockRejectedValueOnce(new ApiError("Refunded.", 409, "attempt_refunded"))
    .mockRejectedValueOnce(new Error("Provider unavailable."));
  startDeepen({ parentId: "m1", want: "Original wish", focus: "I am calm", name: "Tim", voiceId: "v1", durationMinutes: 5 });
  await flush();
  retryDeepen();
  await flush();
  retryDeepen();
  await flush();
  expect(api.deepen.mock.calls.map(([, options]) => options.attemptId)).toEqual(["first", "first", "fresh"]);
});
