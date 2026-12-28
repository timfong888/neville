#!/usr/bin/env bash
# The newest recording reaches the Apple Watch.
set -euo pipefail
node native/scripts/verify-watch-spike.mjs
npx --no-install vitest run --project native tests/nativeWatchSync.test.ts
npm test --prefix native -- src/__tests__/watchSync.test.ts src/__tests__/watchSyncCore.test.ts
