// Stand-in so native seam code resolves in the node test run.
// Returns safe no-ops so tests that do not vi.mock("expo-router") do not throw.
// Tests that need controlled router behaviour should vi.mock("expo-router", ...).
const noop = (..._args: unknown[]): void => {};
const noopRouter = { push: noop, replace: noop, back: noop, navigate: noop, dismissTo: noop };
export const useRouter = () => noopRouter;
export const useLocalSearchParams = <T extends Record<string, string>>(): T => ({} as T);
export const useSegments = (): string[] => [];
export const usePathname = (): string => "/";
const noopNavigation = { addListener: (_type: string, _cb: unknown) => () => {} };
export const useNavigation = () => noopNavigation;
export const usePreventRemove = (_prevent: boolean, _cb?: unknown): (() => void) => noop;
export const useFocusEffect = (_fn: unknown): void => {};
export const useIsFocused = (): boolean => true;
export const Link = () => null;
export const Redirect = () => null;
export const Stack = { Screen: () => null };
export const Tabs = { Screen: () => null };
export const Drawer = { Screen: () => null };
export const router = noopRouter;
