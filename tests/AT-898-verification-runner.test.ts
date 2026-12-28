// AT-898: Neville adopts the shared story verification contract.
// https://github.com/timfong888/neville/issues/898
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(file, "utf8");
const stories = () => readdirSync("verification").filter((f) => /^verify-.*\.sh$/.test(f)).sort();
const job = (name: string) => read(".github/workflows/ci.yml").split(/\n(?= {2}[\w-]+:\n)/).find((b) => b.startsWith(`  ${name}:\n`));

const temps: string[] = [];
afterEach(() => temps.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** Runs the real runner and story scripts in a scratch repo, with the test tools replaced by a stub. */
function runSuite(failWhenArgsInclude = "") {
  const repo = mkdtempSync(path.join(tmpdir(), "at898-"));
  temps.push(repo);
  cpSync("scripts/run-verifications.sh", path.join(repo, "scripts/run-verifications.sh"));
  cpSync("verification", path.join(repo, "verification"), { recursive: true });
  for (const tool of ["npx", "npm", "node"]) {
    const stub = path.join(repo, tool);
    writeFileSync(stub, '#!/bin/sh\n[ -z "$FAIL_ON" ] && exit 0\ncase "$*" in *"$FAIL_ON"*) exit 1 ;; esac\n');
    chmodSync(stub, 0o755);
  }
  return spawnSync("bash", ["scripts/run-verifications.sh", "."], {
    cwd: repo,
    encoding: "utf8",
    env: { ...process.env, PATH: `${repo}:${process.env.PATH}`, FAIL_ON: failWhenArgsInclude },
  });
}

describe("AT-898 verification runner", () => {
  it("AT-898-1: every verification command is inventoried and mapped, and story scripts name real files", () => {
    const doc = read("docs/verification.md");
    const commands = Object.keys(JSON.parse(read("package.json")).scripts).filter((s) => /^(test|eval|typecheck)/.test(s));
    for (const name of commands) expect(doc).toContain(`\`npm run ${name}\``);
    for (const script of stories()) {
      expect(doc).toContain(script);
      // Vitest and Jest skip a filter that matches nothing when another one matches.
      for (const file of read(`verification/${script}`).match(/(tests|src|scripts)\/\S+\.(tsx?|mjs)/g) ?? [])
        expect(existsSync(file) || existsSync(`native/${file}`), `${script}: ${file}`).toBe(true);
    }
  });

  it("AT-898-2: the shared runner runs each story script", () => {
    const result = runSuite();
    expect(result.status, result.stderr).toBe(0);
    expect(stories().length).toBeGreaterThan(0);
    for (const script of stories()) expect(result.stdout).toContain(`passed ${script}`);
  });

  it("AT-898-3: CI runs the runner in its own job beside the existing checks", () => {
    expect(job("verification")).toContain("run: bash scripts/run-verifications.sh");
    for (const name of ["unit", "integration", "acceptance", "osv-script", "native"]) expect(job(name)).toBeDefined();
  });

  it("AT-898-4: one failing story script fails the CI step; a passing suite does not", () => {
    const failed = runSuite("728-rename");
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain("failed verify-728.sh");
    for (const script of stories().filter((s) => s !== "verify-728.sh")) expect(failed.stdout).toContain(`passed ${script}`);
    expect(job("verification")).not.toMatch(/continue-on-error|\|\| true/);
    expect(runSuite().status).toBe(0);
  });
});
