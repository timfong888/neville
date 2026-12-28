import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

// What one request to a paid route has bought so far. OpenRouter reports the billed cost of each generation
// to PostHog under its own id, so the ids noted here tie that cost to the attempt.
const requests = new AsyncLocalStorage<{ id: string; generations: string[] }>();

export const runWithPaidCalls = <T>(work: () => Promise<T>): Promise<T> => requests.run({ id: randomUUID(), generations: [] }, work);

/** Names this request, so two requests with the same attempt id stay two. */
export const paidRequestId = (): string | undefined => requests.getStore()?.id;

export function noteGeneration(id: string | null): void {
  if (id) requests.getStore()?.generations.push(id);
}

/** The ids noted since the last call, which clears them. */
export const takeGenerations = (): string[] => requests.getStore()?.generations.splice(0) ?? [];
