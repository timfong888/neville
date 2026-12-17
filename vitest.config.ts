import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Tests are sorted into levels by file name, so a new test lands in the right
// level without a config change. A file that matches no pattern below is a unit test.
//
//   unit         pure functions; no network, no database server.
//   integration  one real boundary: a Postgres engine (PGlite in process, or the
//                server in DATABASE_URL). Name it *Db.test.ts, *-db.test.ts,
//                *concurrency*.test.ts, or put it in tests/integration/.
//   acceptance   one test per story criterion, named AT-<ticket>-<n>.test.ts, or in
//                tests/acceptance/.
//   native       tests of native/ code. They need `npm ci --prefix native` (Expo
//                modules and its tsconfig), so they run in their own CI job.
//
// Run one level with `npm run test:unit`, `test:integration`, `test:acceptance`,
// `test:native`. `npm test` runs unit, integration and acceptance.
const integration = [
  "tests/integration/**/*.test.ts",
  "tests/**/*Db.test.ts",
  "tests/**/*-db.test.ts",
  "tests/**/*concurrency*.test.ts",
  "tests/migrate.test.ts",
];
const acceptance = ["tests/acceptance/**/*.test.ts", "tests/**/AT-*.test.ts"];
const native = ["tests/native*.test.ts", "tests/webAudioSeam.test.ts"];

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL(".", import.meta.url)),
      // Native modules are not installed for this run; tests that touch them vi.mock these.
      "expo-audio": fileURLToPath(new URL("./tests/stubs/expo-audio.ts", import.meta.url)),
      "expo-file-system": fileURLToPath(new URL("./tests/stubs/expo-file-system.ts", import.meta.url)),
      "expo-clipboard": fileURLToPath(new URL("./tests/stubs/expo-clipboard.ts", import.meta.url)),
      // react-native uses Flow types that Rolldown cannot parse; stub it for tests.
      "react-native": fileURLToPath(new URL("./tests/stubs/react-native.ts", import.meta.url)),
      // Native packages that require a device runtime; stub them for all test levels.
      "expo-router": fileURLToPath(new URL("./tests/stubs/expo-router.ts", import.meta.url)),
      // react-native-safe-area-context pulls in codegenNativeComponent (Flow-typed RN internals)
      // which cannot be parsed by Rolldown. Stub it so tests that render SafeAreaView work.
      "react-native-safe-area-context": fileURLToPath(new URL("./tests/stubs/react-native-safe-area-context.ts", import.meta.url)),
      "react-native-sortables": fileURLToPath(new URL("./tests/stubs/react-native-sortables.ts", import.meta.url)),
      "react-native-reanimated": fileURLToPath(new URL("./tests/stubs/react-native-reanimated.ts", import.meta.url)),
      "react-native-gesture-handler": fileURLToPath(new URL("./tests/stubs/react-native-gesture-handler.ts", import.meta.url)),
      // watch-connectivity is a native iOS module that imports expo-modules-core
      // (which requires __DEV__). Alias it to a stub for all test levels so
      // Vitest never loads the device runtime, regardless of whether native deps
      // are installed.
      "watch-connectivity": fileURLToPath(new URL("./tests/stubs/watch-connectivity.ts", import.meta.url)),
      // Force a single React instance across the workspace. native/ has its own
      // node_modules/react (19.3.0) which differs from the root (19.3.1). Without
      // this alias, react-test-renderer and LibraryRow use different React instances,
      // causing "Cannot read properties of null (reading 'useRef')" in hook calls.
      "react": fileURLToPath(new URL("./node_modules/react", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["tests/**/*.test.ts"],
          exclude: [...integration, ...acceptance, ...native, "**/node_modules/**"],
        },
      },
      { extends: true, test: { name: "integration", include: integration } },
      { extends: true, test: { name: "acceptance", include: acceptance } },
      {
        extends: true,
        test: {
          name: "native",
          include: native,
          setupFiles: ["./tests/setup/native-asset-stubs.ts"],
        },
      },
    ],
  },
});
