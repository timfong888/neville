// Stub for react-native-safe-area-context used in Vitest.
// The real package pulls in react-native internals (codegenNativeComponent) which
// use Flow types that Rolldown cannot parse. Tests that render SafeAreaView
// vi.mock this module; this stub ensures the native resolver never touches
// the Flow-typed internals even when no per-test mock is registered.
export const SafeAreaView = "SafeAreaView";
export const SafeAreaProvider = "SafeAreaProvider";
export const useSafeAreaInsets = () => ({ top: 0, bottom: 0, left: 0, right: 0 });
