/**
 * Background-completion disclosure: when the user navigates away while a Deepen is
 * in flight, the fallback notice must still appear when the response arrives with
 * fallbackUsed=true and the save succeeds.
 *
 * Without the fix: run_deepen bails at the stale-run guard before calling Alert.
 * With the fix: Alert.alert fires when saved.ok && r.fallbackUsed, even when run !== mine.
 */
import { Alert } from "react-native";
import { startDeepen, cancelDeepen } from "../create/deepenSession";

jest.mock("../api", () => ({ api: { deepen: jest.fn() } }));
jest.mock("../create/saveRecovery", () => ({
  keepAndSave: jest.fn(() => Promise.resolve({ ok: true })),
  retryPendingSave: jest.fn(),
}));
jest.mock("@/lib/voices", () => ({
  describeVoice: () => ({ id: "v1", name: "Voice" }),
}));
jest.mock("@/lib/attemptId", () => ({ newAttemptId: () => "attempt-bg" }));
jest.mock("@/lib/api/client", () => ({ ApiError: class ApiError extends Error {} }));

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

it("shows the fallback alert even when the user left before the background response arrived", async () => {
  const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});

  const { api } = jest.requireMock("../api") as { api: { deepen: jest.Mock } };
  let resolveDeepen!: (v: unknown) => void;
  api.deepen.mockReturnValueOnce(new Promise(resolve => { resolveDeepen = resolve; }));

  startDeepen({ parentId: "p1", want: "long source text", focus: "I am at peace", name: "Tim", voiceId: "v1", durationMinutes: 5 });
  await flush(); // let run_deepen start the api.deepen call

  // User navigates away: run increments, making the in-flight request stale (run !== mine).
  cancelDeepen();

  // Server responds with fallbackUsed: true after the user has left.
  resolveDeepen({
    id: "var-1",
    title: "Peace",
    lines: ["You are at peace."],
    voiceId: "v1",
    focus: "I am at peace",
    durationMinutes: 5,
    audio: new ArrayBuffer(10),
    mime: "audio/mpeg",
    fallbackUsed: true,
  });

  await flush();
  await flush(); // second flush for keepAndSave to settle

  expect(alertSpy).toHaveBeenCalledWith(
    "Script adjusted",
    "We used your current script because the writer was unavailable.",
  );

  alertSpy.mockRestore();
});

it("does NOT show the fallback alert when the user left and fallbackUsed is false", async () => {
  const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});

  const { api } = jest.requireMock("../api") as { api: { deepen: jest.Mock } };
  let resolveDeepen!: (v: unknown) => void;
  api.deepen.mockReturnValueOnce(new Promise(resolve => { resolveDeepen = resolve; }));

  startDeepen({ parentId: "p2", want: "long source text", focus: "I am calm", name: "Tim", voiceId: "v1", durationMinutes: 5 });
  await flush();

  cancelDeepen();

  resolveDeepen({
    id: "var-2",
    title: "Calm",
    lines: ["You are calm."],
    voiceId: "v1",
    focus: "I am calm",
    durationMinutes: 5,
    audio: new ArrayBuffer(10),
    mime: "audio/mpeg",
    fallbackUsed: false,
  });

  await flush();
  await flush();

  expect(alertSpy).not.toHaveBeenCalled();

  alertSpy.mockRestore();
});
