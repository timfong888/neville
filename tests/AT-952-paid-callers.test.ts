// #1009 (NEV-78): the client code that can start a paid request is exactly the contract table on
// https://github.com/timfong888/neville/issues/1009. A new or moved caller must be added there first.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

const CLIENT = ["app", "lib", "native/app", "native/src"];
const NOT_CLIENT = /^(app\/api|lib\/server)\/|\/__tests__\//;

function sources(dirs: string[], skip = /(?!)/): string[] {
  return dirs
    .flatMap((d) => readdirSync(join(root, d), { recursive: true }).map((f) => `${d}/${String(f).replaceAll("\\", "/")}`))
    .filter((f) => /\.tsx?$/.test(f) && !skip.test(f));
}

/** "file: name" -> how many times the file matches, where `name` is the pattern's first group. */
function count(files: string[], pattern: RegExp): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of files) {
    for (const m of readFileSync(join(root, f), "utf8").matchAll(pattern)) {
      const key = `${f}: ${m[1]}`;
      out[key] = (out[key] ?? 0) + 1;
    }
  }
  return out;
}

describe("AT-952-7: the paid callers equal the contract table (#1009)", () => {
  it("AT-952-7a: the code that sends a paid request", () => {
    expect(count(sources(CLIENT, NOT_CLIENT), /(?:\bapi\.|(?:fetch|call)\(\s*["'`]\/api\/)(manifest|rerecord|deepen)(?:\((?!\))|["'`])/g)).toEqual({
      "app/components/DeepenPanel.tsx: deepen": 1,
      "app/page.tsx: manifest": 1,
      "app/page.tsx: rerecord": 1,
      "lib/api/client.ts: manifest": 1,
      "lib/api/client.ts: rerecord": 1,
      "lib/api/client.ts: deepen": 1,
      "lib/create.ts: manifest": 1,
      "native/app/(tabs)/create/script.tsx: rerecord": 1,
      "native/src/create/deepenSession.ts: deepen": 1,
      "native/src/create/session.ts: manifest": 2,
      "native/src/rerecordSession.ts: rerecord": 1,
    });
  });

  it("AT-952-7b: the app screens that start one through a session store", () => {
    const files = sources(["native/app", "native/src"], NOT_CLIENT);
    expect(count(files, /(?<!function )(?<![.\w])(create|newVariation|startRecording|startDeepen|retryDeepen)\(/g)).toEqual({
      "native/app/(tabs)/create/index.tsx: create": 1,
      "native/app/(tabs)/create/script.tsx: newVariation": 3,
      "native/app/(tabs)/library/[id].tsx: startRecording": 1,
      "native/app/(tabs)/library/deepen-generating.tsx: retryDeepen": 1,
      "native/src/components/DeepenPanel.tsx: startDeepen": 1,
      "native/src/components/DeepenPanel.tsx: retryDeepen": 1,
    });
  });

  it("AT-952-7c: only the three paid routes give a credit back; no client can ask for a refund", () => {
    expect(Object.keys(count(sources(["app/api"]), /charged\.(refund)\(\)/g)).sort()).toEqual([
      "app/api/deepen/route.ts: refund",
      "app/api/manifest/route.ts: refund",
      "app/api/rerecord/route.ts: refund",
    ]);
    expect(count(sources(CLIENT, NOT_CLIENT), /(\/api\/[\w/-]*refund)/g)).toEqual({});
  });
});
