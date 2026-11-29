// AT-323 (client): makeManifestation behaviour for adult_writer_unavailable
// AT-3: adultWriterFailed flag set; general script not auto-shown.
// AT-6: fails on main (makeManifestation currently auto-shows neutralScript for any error).

import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/client";
import { makeManifestation } from "@/lib/create";
import type { Made } from "@/lib/create";

const ADULT_WISH = "intimate evening with my wife";

/** ApiError that looks like the new adult_writer_unavailable response. */
function unavailableError(attemptId = "at323-at3"): ApiError {
  return new ApiError(
    "We couldn't write your script this time.",
    503,
    "adult_writer_unavailable",
    undefined,
    { attemptId, supportCode: attemptId.slice(0, 8) },
  );
}

function contentPolicyError(): ApiError {
  return new ApiError("Content policy.", 422, "content_policy");
}

describe("AT-3: makeManifestation for adult_writer_unavailable (AT-6: fails on main)", () => {
  it("AT-3a: sets adultWriterFailed:true when server returns adult_writer_unavailable", async () => {
    const fakeApi = { manifest: async () => { throw unavailableError(); } };
    const made = await makeManifestation(fakeApi, { want: ADULT_WISH, name: "Alex" }, false, "at323-at3a");
    expect((made as Made & { adultWriterFailed?: boolean }).adultWriterFailed).toBe(true);
  });

  it("AT-3b: adultWriterFailed is not set for content_policy (gate block is different path)", async () => {
    const fakeApi = { manifest: async () => { throw contentPolicyError(); } };
    const made = await makeManifestation(fakeApi, { want: "neutral wish", name: "Alex" }, false, "at323-at3b");
    expect((made as Made & { adultWriterFailed?: boolean }).adultWriterFailed).toBeUndefined();
  });

  it("AT-3c: general script NOT auto-shown — lines is empty when adultWriterFailed", async () => {
    const fakeApi = { manifest: async () => { throw unavailableError("at323-at3c"); } };
    const made = await makeManifestation(fakeApi, { want: ADULT_WISH, name: "Alex" }, false, "at323-at3c");
    // After fix: empty lines — user must tap "Get general script" explicitly
    expect(made.lines).toHaveLength(0);
  });

  it("AT-3d: supportCode from server is forwarded onto the Made object", async () => {
    const fakeApi = { manifest: async () => { throw unavailableError("ab12cd34ef56gh78"); } };
    const made = await makeManifestation(fakeApi, { want: ADULT_WISH, name: "Alex" }, false, "at323-at3d");
    expect(made.supportCode).toBeTruthy();
  });
});
