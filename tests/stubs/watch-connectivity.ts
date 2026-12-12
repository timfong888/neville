// Minimal stub for watch-connectivity so Vitest can resolve the module without
// importing expo-modules-core (which requires __DEV__ and native device context).
// Individual tests override specific functions via vi.mock("watch-connectivity", factory).

const UNSUPPORTED = {
  supported: false, activated: false, paired: false, installed: false,
  reachable: false, pending: 0, pendingFiles: [] as string[], finished: [] as never[],
};

export const getWatchState = () => UNSUPPORTED;
export const sendFileToWatch = (_uri: string, _meta: Record<string, string>) => false;
export const onWatchStateChange = (_fn: (state: typeof UNSUPPORTED) => void) => ({ remove: () => {} });
