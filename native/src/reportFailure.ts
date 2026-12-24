// Reports a failed re-record or Deepen (#587): no answer, a server error, or a result that could
// not be saved on the device. The server may report it too; duplicates share an attempt_id. Codes only.
import { ApiError } from "@/lib/api/client";

export function reportUnanswered(route: "rerecord" | "deepen", attemptId: string, e: unknown, received = false): void {
  const answer = !received && e instanceof ApiError ? e : undefined;
  // Quiet when the server refused a route request on purpose (4xx with our attempt id).
  if (answer && answer.status < 500 && answer.data?.attemptId && !(route === "deepen" && answer.status === 422 && answer.code === "writer_error")) return;
  const stage = received ? "save" : "network";
  const reason_code = received
    ? "save_error"
    : answer
      ? answer.status === 504 ? "timeout" : "server_error"
      : e instanceof Error && e.name === "AbortError" ? "timeout" : "network_error";
  // Imported here, as the sessions do, so loading this file never loads the device API.
  void import("./api")
    .then(({ api }) => api.clientEvent("attempt_failed", { attempt_id: attemptId, route, stage, reason_code }))
    .catch(() => {});
}
