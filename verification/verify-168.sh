#!/usr/bin/env bash
# #168: credits are granted once and charged once.
set -euo pipefail
npx --no-install vitest run --project integration tests/credits-db.test.ts tests/idempotency-db.test.ts
