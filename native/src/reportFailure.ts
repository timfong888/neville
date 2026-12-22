// Tells the server about a failure it cannot have recorded itself (#587): the request got no
// answer, or the answer could not be saved on the device. Codes only, never text.
import { ApiError } from "@/lib/api/client";

export function reportUnanswered(route: "rerecord" | "deepen", attemptId: string, e: unknown, received = false): void {
  // An ApiError is the server's own answer, and the server records those.
  if (!received && e instanceof ApiError) return;
  const stage = received ? "save" : "network";
  const reason_code = received ? "save_error" : e instanceof Error && e.name === "AbortError" ? "timeout" : "network_error";
  // Imported here, as the sessions do, so loading this file never loads the device API.
  void import("./api")
    .then(({ api }) => api.clientEvent("attempt_failed", { attempt_id: attemptId, route, stage, reason_code }))
    .catch(() => {});
}
