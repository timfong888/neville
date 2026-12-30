#!/usr/bin/env bash
# #952 (NEV-78): Record saves the recording once and returns Home with the Player on it, paused.
set -euo pipefail
npx --no-install vitest run --project native tests/nativeAT952-keep-take.test.ts
npm test --prefix native -- src/__tests__/AT-952-record.test.tsx src/__tests__/AT-952-home-player.test.tsx
