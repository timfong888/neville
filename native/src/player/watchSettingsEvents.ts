// Notify watch sync only after a relevant preference has been persisted.
const listeners = new Set<() => void>();

export function watchSettingsChanged(): void {
  listeners.forEach((listener) => listener());
}

export function subscribeWatchSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
