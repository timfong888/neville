// The recording Home's Player shows when nothing is playing: the last one played or selected.
import { useSyncExternalStore } from "react";

let selected = "";
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
const snapshot = () => selected;

export function selectHome(id: string): void {
  selected = id;
  listeners.forEach((fn) => fn());
}

export const useHomeSelection = () => useSyncExternalStore(subscribe, snapshot);
