#!/usr/bin/env bash
# #633, #678: Settings and Profile show the app version and build.
set -euo pipefail
npm test --prefix native -- src/__tests__/AT-633-version-build.test.tsx src/__tests__/settingsFooter.test.tsx src/__tests__/ProfileFooter.test.tsx src/__tests__/config.test.ts
