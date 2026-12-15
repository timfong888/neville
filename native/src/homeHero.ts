import type { Manifestation } from "@/lib/library/model";

/** Returns the most recently updated recording with audio, or null for empty library. */
export function selectHeroItem(items: Manifestation[]): Manifestation | null {
  const withAudio = items.filter((m) => m.hasAudio);
  if (!withAudio.length) return null;
  return withAudio.reduce((best, m) => (m.updatedAt > best.updatedAt ? m : best));
}
