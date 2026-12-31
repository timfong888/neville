// #1009 (NEV-78): the client code that can start a paid request is exactly the contract table on
// https://github.com/timfong888/neville/issues/1009. A new or moved caller must be added there first.
// 7a and 7b read the syntax tree and see only the forms listed on `paidRequest` and `starter`. A renamed
// `api` object, a URL built elsewhere or a `store.startDeepen` property access is not seen.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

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

const PAID_ROUTE = /\/api\/(manifest|rerecord|deepen)(?![\w/-])/;
const PAID_METHOD = /^(manifest|rerecord|deepen)$/;
const STARTER = /^(create|newVariation|startRecording|startDeepen|retryDeepen)$/;

/** "file: name" -> how many syntax nodes in the file `match` names. Comments and line breaks do not count. */
function references(files: string[], match: (n: ts.Node) => string | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of files) {
    const visit = (n: ts.Node) => {
      const name = match(n);
      if (name) out[`${f}: ${name}`] = (out[`${f}: ${name}`] ?? 0) + 1;
      ts.forEachChild(n, visit);
    };
    visit(ts.createSourceFile(f, readFileSync(join(root, f), "utf8"), ts.ScriptTarget.Latest, true));
  }
  return out;
}

const only = (name: string, names: RegExp) => (names.test(name) ? name : undefined);

/** `api.x`, `api?.x`, `api["x"]`, `const { x } = api`, or a paid URL handed to `fetch` or `call`. */
function paidRequest(n: ts.Node): string | undefined {
  if (ts.isPropertyAccessExpression(n) && n.expression.getText() === "api") return only(n.name.text, PAID_METHOD);
  if (ts.isElementAccessExpression(n) && n.expression.getText() === "api" && ts.isStringLiteralLike(n.argumentExpression))
    return only(n.argumentExpression.text, PAID_METHOD);
  if (ts.isBindingElement(n) && ts.isVariableDeclaration(n.parent.parent) && n.parent.parent.initializer?.getText() === "api")
    return only((n.propertyName ?? n.name).getText(), PAID_METHOD);
  if (ts.isCallExpression(n) && /^(fetch|call)$/.test(n.expression.getText())) return n.arguments[0]?.getText().match(PAID_ROUTE)?.[1];
}

/** A call or bare reference, a destructured store method, or an import under another name. Not a declaration. */
function starter(n: ts.Node): string | undefined {
  if (!ts.isIdentifier(n) || !STARTER.test(n.text)) return;
  const p = n.parent;
  if (ts.isImportSpecifier(p)) return p.propertyName === n ? n.text : undefined;
  if (ts.isBindingElement(p)) return (p.propertyName ?? p.name) === n ? n.text : undefined;
  if (ts.isPropertyAccessExpression(p) && p.name === n) return;
  if ((ts.isDeclarationStatement(p) || ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isPropertyAssignment(p) ||
    ts.isPropertySignature(p) || ts.isMethodDeclaration(p) || ts.isMethodSignature(p) || ts.isJsxAttribute(p)) && p.name === n) return;
  return n.text;
}

describe("AT-952-7: the paid callers equal the contract table (#1009)", () => {
  it("AT-952-7a: the code that sends a paid request", () => {
    expect(references(sources(CLIENT, NOT_CLIENT), paidRequest)).toEqual({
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
    expect(references(files, starter)).toEqual({
      "native/app/(tabs)/create/index.tsx: create": 1,
      "native/app/(tabs)/create/script.tsx: newVariation": 3,
      "native/app/(tabs)/library/[id].tsx: startRecording": 1,
      "native/app/(tabs)/library/deepen-generating.tsx: retryDeepen": 1,
      "native/src/components/DeepenPanel.tsx: startDeepen": 1,
      "native/src/components/DeepenPanel.tsx: retryDeepen": 1,
    });
  });

  it("AT-952-7c: the three paid routes refund their own charge, /api/credits reconciles, no client can ask for a refund", () => {
    expect(Object.keys(count(sources(["app/api"]), /\b(charged\??\.refund|refundCredit|reconcileUnfulfilledSpends)\b(?=\()/g)).sort()).toEqual([
      "app/api/credits/route.ts: reconcileUnfulfilledSpends",
      "app/api/deepen/route.ts: charged.refund",
      "app/api/manifest/route.ts: charged.refund",
      "app/api/rerecord/route.ts: charged.refund",
    ]);
    expect(count(sources(CLIENT, NOT_CLIENT), /(\/api\/[\w/-]*refund)/g)).toEqual({});
  });
});
