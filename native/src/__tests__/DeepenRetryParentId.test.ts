/**
 * P2 regression: retryDeepen must preserve parentId so DeepenPanel keeps
 * showing the error on the same recording's form after a second failure.
 * Tests the real retryDeepen() — no React component rendering, no cross-test
 * state leakage via useSyncExternalStore.
 */
import { startDeepen, retryDeepen, getDeepenState } from "../create/deepenSession";

jest.mock("../api", () => ({ api: { deepen: jest.fn() } }));
jest.mock("../create/saveRecovery", () => ({
  keepAndSave: jest.fn(),
  retryPendingSave: jest.fn(),
}));
jest.mock("@/lib/voices", () => ({ resolveVoice: () => ({ id: "v1", name: "Voice" }) }));
jest.mock("@/lib/attemptId", () => ({ newAttemptId: () => "attempt-1" }));
jest.mock("@/lib/api/client", () => ({ ApiError: class ApiError extends Error {} }));

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

it("retry that fails again still shows the error on the same recording's form (P2)", async () => {
  const { api } = jest.requireMock("../api") as { api: { deepen: jest.Mock } };
  api.deepen.mockRejectedValue(new Error("Network error"));

  startDeepen({ parentId: "m1", want: "test", originalWant: "test", sourceTitle: "t", focus: "I am calm", name: "Tim", voiceId: "v1", durationMinutes: 5 });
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
