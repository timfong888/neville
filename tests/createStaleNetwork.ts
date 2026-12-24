import { expect, vi, type Mock } from "vitest";

export async function expectStaleNetworkFailure(
  manifest: Mock,
  clientEvent: Mock,
  create: () => boolean,
  leave: () => void,
  state: () => unknown,
  retry: boolean,
): Promise<void> {
  const request = Promise.withResolvers<never>();
  manifest.mockReturnValueOnce(request.promise);
  if (retry) manifest.mockRejectedValueOnce(new TypeError("offline"));
  expect(create()).toBe(true);
  await vi.waitFor(() => expect(manifest).toHaveBeenCalledTimes(1));
  const attemptId = manifest.mock.calls[0][1].attemptId;
  leave();
  const afterLeaving = state();
  request.reject(new TypeError("offline"));
  await vi.waitFor(() => expect(clientEvent).toHaveBeenCalledOnce());
  expect(clientEvent).toHaveBeenCalledWith("attempt_failed", {
    attempt_id: attemptId, route: "manifest", stage: "network", reason_code: "network_error",
  });
  expect(state()).toEqual(afterLeaving);
}
