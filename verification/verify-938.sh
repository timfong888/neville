#!/usr/bin/env bash
# #938 (NEV-68): Appearance is an expandable section right after Pauses.
set -euo pipefail
npm test --prefix native -- src/__tests__/AT-938-appearance-section.test.tsx
