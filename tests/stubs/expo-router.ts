// Stand-in so native seam code resolves in the node test run; tests replace it with vi.mock.
const unmocked = () => {
  throw new Error("expo-router is not available in node tests; vi.mock it");
};
export const useRouter = unmocked;
export const useLocalSearchParams = unmocked;
export const useSegments = unmocked;
export const usePathname = unmocked;
export const useNavigation = unmocked;
export const Link = unmocked;
export const Redirect = unmocked;
export const Stack = { Screen: unmocked };
export const Tabs = { Screen: unmocked };
export const Drawer = { Screen: unmocked };
export const router = { push: unmocked, replace: unmocked, back: unmocked, navigate: unmocked };
