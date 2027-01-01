// Reports a failed re-record or Deepen (#587): no answer, a server error, or a result that could
// not be saved on the device. The server may report it too; duplicates share an attempt_id. Codes only.
import { ApiError } from "@/lib/api/client";

/** What the phone's network layer says, as a code. Its text is matched here and never sent. A phone set to another language gives "other". */
const ERROR_CLASSES: [string, RegExp][] = [
  ["timeout", /timed? ?out/i],
  ["offline", /offline|network is unreachable/i],
  ["connection_reset", /connection (was lost|reset|abort)|unexpected end of stream|stream was reset|broken pipe/i],
  ["connect_failed", /could not connect|failed to connect|unable to resolve host|hostname could not be found|secure connection|ssl/i],
];
const errorClass = (e: unknown): string => {
  const text = e instanceof Error ? `${e.name} ${e.message}` : "";
  return ERROR_CLASSES.find(([, pattern]) => pattern.test(text))?.[0] ?? "other";
};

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
  const error_class = received ? "save" : reason_code === "network_error" ? errorClass(e) : reason_code === "timeout" ? "timeout" : "server";
  // Imported here, as the sessions do, so loading this file never loads the device API.
  void import("./api")
    .then(({ api }) => api.clientEvent("attempt_failed", { attempt_id: attemptId, route, stage, reason_code, error_class }))
    .catch(() => {});
}
