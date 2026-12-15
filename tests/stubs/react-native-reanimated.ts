// Stub for react-native-reanimated used in Vitest.
export const useSharedValue = (init: unknown) => ({ value: init });
export const useAnimatedStyle = (fn: () => unknown) => fn();
export const withTiming = (val: unknown) => val;
export const withSpring = (val: unknown) => val;
export const runOnJS = (fn: (...args: unknown[]) => unknown) => fn;
export const runOnUI = (fn: (...args: unknown[]) => unknown) => fn;
export default {};
