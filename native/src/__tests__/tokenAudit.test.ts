/**
 * Token audit: every screen under native/app must reference colours via theme tokens.
 * Hard-coded hex or rgba literals are a build smell — they break dark/light mode.
 *
 * Exempt:
 *   spike.tsx  — dev prototype, not shipped to users
 */

import * as fs from "fs";
import * as path from "path";

const APP_DIR = path.join(__dirname, "../../app");
const EXEMPT = new Set(["spike.tsx"]);

// Matches #RGB, #RRGGBB, rgba(...), rgb(...)
const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\s*\(/g;

function collectFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(full));
    else if (entry.isFile() && (entry.name.endsWith(".tsx") || entry.name.endsWith(".ts")))
      out.push(full);
  }
  return out;
}

describe("token audit — no hard-coded colour literals in app screens", () => {
  const files = collectFiles(APP_DIR);
  expect(files.length).toBeGreaterThan(0);

  for (const file of files) {
    const name = path.basename(file);
    if (EXEMPT.has(name)) continue;

    it(`${path.relative(APP_DIR, file)} has no colour literals`, () => {
      const src = fs.readFileSync(file, "utf8");
      // Strip comments so `// #abc` and `/* rgba(0,0,0) */` don't fire.
      const stripped = src
        .replace(/\/\/[^\n]*/g, "")
        .replace(/\/\*[\s\S]*?\*\//g, "");
      const hits = stripped.match(COLOR_RE);
      expect(hits).toBeNull();
    });
  }
});
