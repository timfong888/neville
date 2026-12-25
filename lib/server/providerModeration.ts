export type OpenRouterError = {
  code?: unknown;
  type?: unknown;
  message?: unknown;
  metadata?: { error_type?: unknown; flagged_input?: unknown; raw?: unknown };
};

/** OpenRouter's typed provider errors and input-moderation metadata. Never return the payload. */
export function hasModerationMarker(error: OpenRouterError | null | undefined): boolean {
  const metadata = error?.metadata;
  return metadata?.error_type === "content_policy_violation" || metadata?.error_type === "refusal"
    || typeof metadata?.flagged_input === "string";
}
