#!/usr/bin/env bash
# N645: the play-permission helper allows zero credits. It does not exercise playback.
set -euo pipefail
npx --no-install vitest run --project unit tests/N645-library-play-free.test.ts
