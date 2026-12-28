#!/usr/bin/env bash
# #728: rename a recording from its screen.
set -euo pipefail
npx --no-install vitest run --project acceptance tests/AT-728-rename.test.ts
npx --no-install vitest run --project native tests/native728-rename.test.ts
