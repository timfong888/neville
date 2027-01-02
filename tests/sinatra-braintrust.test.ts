import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

// Runs the exact command Sinatra runs, offline: `curl` is a stub that copies fixtures.
const script = readFileSync("scripts/sinatra-braintrust.sh", "utf8");
const [command] = JSON.parse(readFileSync(".sinatrarc.json", "utf8")).sandbox.setup_commands.pre_clone as string[];
const BT_SHA = "24661ef4ff2a1c1e45e3920a0d372dcb0f3dd265757cb92c1fa3ad6971d3c972";
const EXTENSION_SHA = "891fac66a77af0d07a1916836e95004754773ddd79fbd02ebf7aed1248b8800b";
const CHECKOUT_CONFIG = '{"route":{"destination":{"type":"project_logs","project_name":"checkout"}}}';

let root: string, home: string, checkout: string, loader: string;
const sha = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const requests = () => (existsSync(join(root, "requests")) ? readFileSync(join(root, "requests"), "utf8") : "");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sinatra-bt-"));
  home = join(root, "home");
  checkout = join(root, "checkout");
  loader = join(home, ".omp/agent/extensions/braintrust.js");
  for (const dir of ["bin", "home", "checkout/.git", "bt-x86_64-unknown-linux-gnu", "package/dist"])
    mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(checkout, ".braintrust.json"), CHECKOUT_CONFIG);
  writeFileSync(join(root, "bt-x86_64-unknown-linux-gnu/bt"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  // Stands in for the vendor entry point: reports what it was started with.
  writeFileSync(join(root, "package/dist/index.mjs"), `export default (pi) => pi.on(JSON.stringify({
    hasKey: process.env.BRAINTRUST_API_KEY === "synthetic" + "-key", // split, so the key grep skips this file
    cwd: process.cwd(), firstOnPath: process.env.PATH.split(":")[0], settings: JSON.parse(process.env.BT_TRACE_INVOCATION_SETTINGS) }));`);
  for (const [name, dir] of [["bt.tgz", "bt-x86_64-unknown-linux-gnu"], ["extension.tgz", "package"]])
    expect(spawnSync("tar", ["-czf", join(root, name), "-C", root, dir]).status).toBe(0);
  writeFileSync(join(root, "bin/curl"), `#!/bin/sh
echo "$*" >> "${root}/requests"
[ ! -e "${root}/offline" ] || exit 22
for out; do :; done
case "$*" in *registry.npmjs.org*) cp "${root}/extension.tgz" "$out" ;; *) cp "${root}/bt.tgz" "$out" ;; esac
`);
  chmodSync(join(root, "bin/curl"), 0o755);
});
afterEach(() => {
  expect(readFileSync(join(checkout, ".braintrust.json"), "utf8")).toBe(CHECKOUT_CONFIG);
  expect(spawnSync("ls", ["-A", checkout], { encoding: "utf8" }).stdout).toBe(".braintrust.json\n.git\n");
  rmSync(root, { recursive: true, force: true });
});

const env = (key?: string) => ({
  HOME: home, PATH: `${root}/bin:${process.env.PATH}`, NODE_ENV: "test" as const,
  ...(key === undefined ? {} : { BRAINTRUST_API_KEY: key }),
});
function setup({ key, pinFixtures = true }: { key?: string; pinFixtures?: boolean } = {}) {
  const pinned = command.replace(BT_SHA, sha(join(root, "bt.tgz"))).replace(EXTENSION_SHA, sha(join(root, "extension.tgz")));
  const run = spawnSync("sh", ["-c", pinFixtures ? pinned : command], { cwd: checkout, env: env(key), encoding: "utf8" });
  expect(run.status).toBe(0);
  expect(run.stdout + run.stderr).not.toContain("synthetic-key");
  return run;
}
/** Starts the loader as an agent would; returns what the vendor extension registered. */
function launch(key?: string) {
  const code = `const { default: load } = await import(${JSON.stringify(loader)});
    await load({ on: (event) => console.log(event) }); console.error(process.cwd());`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd: checkout, env: env(key), encoding: "utf8" });
  expect(run.status).toBe(0);
  expect(run.stderr).toContain(checkout);
  expect(run.stdout + run.stderr).not.toContain("synthetic-key");
  return run.stdout && JSON.parse(run.stdout);
}

it("ships scripts/sinatra-braintrust.sh unchanged as the pre_clone command", () => {
  expect(command).toBe(script);
});

/** What Sinatra writes for a personal secret, after the setup command has run. */
function writeSecrets(text: string) {
  mkdirSync(join(home, ".sinatra"), { recursive: true });
  writeFileSync(join(home, ".sinatra/personal-secrets.sh"), text);
}

it.each([undefined, "", "  "])("captures once the key file arrives after setup (env %j)", (key) => {
  expect(setup({ key }).stderr).toBe("");
  writeSecrets("export BRAINTRUST_API_KEY='synthetic-key'\n");
  expect(launch(key)).toMatchObject({ hasKey: true });
  expect(spawnSync("grep", ["-rl", "synthetic-key", home], { encoding: "utf8" }).stdout)
    .toBe(`${join(home, ".sinatra/personal-secrets.sh")}\n`);
});

it("captures to the fixed project and tags, without looking at the checkout", () => {
  expect(setup().stderr).toBe("");
  writeSecrets("export BRAINTRUST_API_KEY='stale-file-key'\n"); // the environment wins
  expect(launch("synthetic-key")).toEqual({
    hasKey: true,
    cwd: join(home, ".omp/braintrust"),
    firstOnPath: join(home, ".omp/braintrust/bt-x86_64-unknown-linux-gnu"),
    settings: {
      trace_to_braintrust: true,
      route: {
        auth: { source: "environment", org_name: "Fong888" },
        destination: { type: "project_logs", project_name: "coding-agents" },
        flush_mode: "flush_on_turn_end",
        tags: ["sinatra", "neville"],
        span_plugins: [],
      },
    },
  });
  expect(spawnSync("grep", ["-r", "synthetic-key", home]).status).toBe(1);
});

it.each([undefined, "export OTHER=1\n", "export BRAINTRUST_API_KEY='  '\n"])(
  "captures nothing without a key (secrets file %j)",
  (secrets) => {
    setup({ key: undefined });
    if (secrets !== undefined) writeSecrets(secrets);
    for (const key of [undefined, "", "  "]) expect(launch(key)).toBe("");
  },
);

it.each(["checksum", "download"])("turns tracing off after a failed %s, also over a previous install", (failure) => {
  for (const previous of [false, true]) {
    if (previous) {
      rmSync(join(root, "offline"), { force: true });
      setup();
      expect(existsSync(loader)).toBe(true);
    }
    if (failure === "download") writeFileSync(join(root, "offline"), "");
    const run = setup({ pinFixtures: failure === "download" });
    expect(run.stderr).toMatch(/^braintrust: .+ failed; tracing is off, the task continues\n$/);
    expect(existsSync(loader)).toBe(false);
  }
});
