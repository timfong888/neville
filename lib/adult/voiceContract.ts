// A rollout capability, not an authorization signal. Account eligibility is checked separately.
// Installed clients without this contract compare delivered and selected voice IDs.
export const FIXED_VOICE_HEADERS = { "X-Neville-Voice-Contract": "fixed-v1" };
export function supportsFixedVoice(req: Request): boolean {
  return req.headers.get("X-Neville-Voice-Contract") === "fixed-v1";
}
