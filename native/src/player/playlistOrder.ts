// Persistent custom playlist order: a JSON array of manifestation IDs in KV.
// New items (not yet in the saved order) appear at the top, newest-first,
// so a fresh recording is immediately visible before the user repositions it.
import type { KV } from "../seams/kv.types";
import { watchSettingsChanged } from "./watchSettingsEvents";

export const ORDER_KEY = "nvn_playlist_order";

export async function readOrder(kv: KV): Promise<string[]> {
  const v = await kv.get(ORDER_KEY);
  if (!v) return [];
  try {
    const parsed: unknown = JSON.parse(v);
    return Array.isArray(parsed) ? (parsed as unknown[]).filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export async function writeOrder(kv: KV, ids: string[]): Promise<boolean> {
  const saved = await kv.set(ORDER_KEY, JSON.stringify(ids));
  if (saved) watchSettingsChanged();
  return saved;
}

/**
 * Sort `items` by `savedIds`. Items absent from `savedIds` appear first (newest-first)
 * since they are newly added recordings the user hasn't yet placed.
 * When `savedIds` is empty, falls back to newest-first (the default sort).
 */
export function applyOrder<T extends { id: string; createdAt: number }>(items: T[], savedIds: string[]): T[] {
  if (savedIds.length === 0) return [...items].sort((a, b) => b.createdAt - a.createdAt);
  const pos = new Map(savedIds.map((id, i) => [id, i]));
  const inOrder: T[] = [];
  const newItems: T[] = [];
  for (const item of items) {
    if (pos.has(item.id)) {
      inOrder.push(item);
    } else {
      newItems.push(item);
    }
  }
  inOrder.sort((a, b) => pos.get(a.id)! - pos.get(b.id)!);
  newItems.sort((a, b) => b.createdAt - a.createdAt);
  return [...newItems, ...inOrder];
}

/** Move `items[from]` to `items[to]`, returning the new array and the new ID order. */
export function reorder<T extends { id: string }>(items: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return items;
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}
