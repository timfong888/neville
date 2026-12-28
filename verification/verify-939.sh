#!/usr/bin/env bash
# #939 (NEV-69): Settings no longer shows the "Your choices are kept" paragraph.
set -euo pipefail
npm test --prefix native -- src/__tests__/AT-939-settings-footnote.test.tsx
