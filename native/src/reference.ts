// The one place that turns a failure's reference into the text its Copy control writes (issue #715).
// Every failure screen's CopyCode gets its `text` from here, so the format is identical everywhere
// and the build tag is never missing.
import { type FailureRef } from "@/lib/failureRef";
import { clipboardText } from "@/lib/attemptId";
import { gitSha } from "./config";

export type { FailureRef };

/**
 * "Neville ref <id> <ISO time> <build>". The id is the full attempt id, else the short support code.
 * The build is the server's for this request when it answered (X-Build); when nothing answered (a
 * network failure, a timeout) it is this app's own commit, so the line always names a build of this
 * repository.
 */
export function referenceText(ref: FailureRef): string {
  return clipboardText(ref.attemptId, ref.supportCode, ref.build || gitSha || "");
}
