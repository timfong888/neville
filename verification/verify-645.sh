#!/usr/bin/env bash
# N645: the free library plays for an account with no credits.
set -euo pipefail
npx --no-install vitest run --project unit tests/N645-library-play-free.test.ts
