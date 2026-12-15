// Regression for #516: the Recording screen crashed as soon as a saved item loaded.
//
// library/[id].tsx called useMemo after `if (m === undefined) return …`. The first render (item
// still loading) ran fewer hooks than the next (item loaded), so React threw "Rendered more
// hooks than during the previous render" and the screen went blank. Found in a browser build
// once the hidden-tab redirect no longer hid the screen. Fails on main c84acad.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const appDir = join(root, "native/app");

function screens(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? screens(p) : /\.tsx$/.test(f) ? [p] : [];
  });
}

/** Hooks called at the top level of the default-exported screen, after its first top-level early return. */
function hooksAfterEarlyReturn(src: string): string[] {
  const start = src.search(/^export default function /m);
  if (start < 0) return [];
  const body = src.slice(start).split("\n");
  const out: string[] = [];
  let returned = false;
  let inTopIf = false;
  for (const line of body.slice(1)) {
    if (/^}/.test(line)) break;
    // Top-level statements of the component are indented by exactly two spaces.
    if (/^ {2}if \(.*\) return\b/.test(line)) returned = true;
    else if (/^ {2}if \(.*\) \{$/.test(line)) inTopIf = true;
    else if (/^ {2}\}/.test(line)) inTopIf = false;
    else if (inTopIf && /^ {4}return\b/.test(line)) returned = true;
    const hook = /^ {2}(?:const .* = |)(use[A-Z]\w*)\(/.exec(line);
    if (returned && hook) out.push(hook[1]);
  }
  return out;
}

describe("#516: no screen calls a hook after an early return", () => {
  for (const file of screens(appDir)) {
    it(relative(root, file), () => {
      expect(hooksAfterEarlyReturn(readFileSync(file, "utf8"))).toEqual([]);
    });
  }

  it("the detector catches the original bug shape", () => {
    const bad = "export default function X() {\n  const a = useState(0);\n  if (!a) return null;\n  const b = useMemo(() => 1, []);\n  return null;\n}\n";
    expect(hooksAfterEarlyReturn(bad)).toEqual(["useMemo"]);
  });
});
