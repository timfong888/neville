import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

const identities = new AsyncLocalStorage<string | null>();

export function telemetryIdentity(): string | null {
  return identities.getStore() ?? null;
}

export function runWithTelemetryIdentity<T>(identity: string | null, work: () => Promise<T>): Promise<T> {
  return identities.run(identity, work);
}
