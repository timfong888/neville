#!/usr/bin/env node
// EAS pre-install hook: captures EAS_BUILD_GIT_COMMIT_HASH into src/gitsha.json
// so config.ts can read the sha at Metro bundle time.
// Remote EAS builds have no EXPO_PUBLIC_* from CI, but EAS always sets this var.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const sha = process.env.EAS_BUILD_GIT_COMMIT_HASH ?? "";
const dest = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'gitsha.json');
writeFileSync(dest, JSON.stringify({ sha }));
console.log(`[write-git-sha] sha=${sha || "(not set)"}`);
