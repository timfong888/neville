// AT-374: Neon preview eviction — file-based stub harness (no network)
// AT-1 evicts oldest to 6; AT-2 idle rule; AT-3 keep on failure; AT-4 metric idempotent; AT-5 dry run
import {
  mkdtempSync, writeFileSync, rmSync, chmodSync, readFileSync, existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SCRIPT = path.resolve(__dirname, "../.github/scripts/neon-preview-cleanup.sh");
const PROJECT_ID = "test-project-123";

type NeonBranch = {
  id: string;
  name: string;
  default: boolean;
  primary: boolean;
  protected: boolean;
  updated_at: string;
};

function branch(name: string, hoursAgo: number, flags: Partial<NeonBranch> = {}): NeonBranch {
  const d = new Date(Date.now() - hoursAgo * 3_600_000);
  return {
    id: `br-${name.replace(/[^a-zA-Z0-9]/g, "-")}`,
    name,
    default: false,
    primary: false,
    protected: false,
    updated_at: d.toISOString(),
    ...flags,
  };
}

let rootDir: string;
beforeAll(() => { rootDir = mkdtempSync(path.join(tmpdir(), "neon-test-")); });
afterAll(() => { rmSync(rootDir, { recursive: true, force: true }); });

function writeCurlStub(binDir: string) {
  const s = `#!/usr/bin/env bash
M="GET"; U=""; W=""; O="/dev/stdout"
while [ $# -gt 0 ]; do
  case "$1" in
    -f|-s|-S|-fsS|-fsSL|-sS) shift ;; -X) M="$2"; shift 2 ;; -H) shift 2 ;;
    -o) O="$2"; shift 2 ;; -w) W="$2"; shift 2 ;; http*) U="$1"; shift ;; *) shift ;;
  esac
done
BF="\${STUB_DIR}/branches.json"; DF="\${STUB_DIR}/deleted.txt"
em() { [ -n "$W" ] && { printf '%s' "$1"; return; }; [ "$1" -ge 400 ] && exit 22; printf '%s' "$2" > "$O"; }
if [ "$M" = "GET" ] && [[ "$U" == */branches* ]]; then
  [ "\${STUB_FAIL_LIST:-false}" = "true" ] && { printf '{}' > "$O" 2>/dev/null; exit 22; }
  em 200 "\$(cat "$BF" 2>/dev/null || echo '{"branches":[]}')"
  exit 0
fi
if [ "$M" = "DELETE" ] && [[ "$U" == */branches/* ]]; then
  ID="\${U##*/branches/}"; ID="\${ID%%\\?*}"
  if jq -e --arg id "$ID" '.branches[] | select(.id == \$id)' "$BF" > /dev/null 2>&1; then
    T=\$(mktemp); jq --arg id "$ID" 'del(.branches[] | select(.id == \$id))' "$BF" > "$T" && mv "$T" "$BF"
    echo "$ID" >> "$DF"; em 200 '{}'; exit 0
  fi
  em 404 '{}'; exit 0
fi
exit 22
`;
  writeFileSync(path.join(binDir, "curl"), s);
  chmodSync(path.join(binDir, "curl"), 0o755);
}

function writeGhStub(binDir: string, opts: {
  defaultBranch?: string;
  openPrs?: string[];
  knownRefs?: string[];
  commitDates?: Record<string, string>;
}) {
  const def = opts.defaultBranch ?? "main";
  const open = (opts.openPrs ?? []).join(":");
  const known = (opts.knownRefs ?? []).join(":");
  const commits = JSON.stringify(opts.commitDates ?? {}).replace(/'/g, "'\\''");
  const s = `#!/usr/bin/env bash
DEF='${def}'; OPEN='${open}'; KNOWN='${known}'; CD='${commits}'
_in() { IFS=':' read -ra a <<< "$2"; for x in "\${a[@]}"; do [ "$x" = "$1" ] && return 0; done; return 1; }
case "$1" in
  api)
    shift; WH=false; [ "$1" = "-i" ] && { WH=true; shift; }; URL="$1"; shift
    JQ=""; while [ $# -gt 0 ]; do [ "$1" = "--jq" ] && { JQ="$2"; shift 2; } || shift; done
    if [[ "$URL" == *"/git/ref/heads/"* ]]; then
      R="\${URL##*/git/ref/heads/}"
      if [ "$R" = "$DEF" ] || _in "$R" "$KNOWN"; then
        $WH && printf "HTTP/2 200\\r\\n\\r\\n" || echo "{}"
      else
        $WH && printf "HTTP/2 404\\r\\n\\r\\n" || { echo '{"message":"Not Found"}'; exit 1; }
      fi; exit 0
    fi
    if [[ "$URL" == *"/commits?"* ]]; then
      R="\${URL##*commits?sha=}"; R="\${R%%&*}"
      T=\$(printf '%s' "$CD" | jq -r --arg r "$R" '.[$r] // empty' 2>/dev/null)
      [ -z "$T" ] && T=\$(python3 -c "from datetime import datetime,timedelta; print((datetime.utcnow()-timedelta(hours=1)).strftime('%Y-%m-%dT%H:%M:%SZ'))" 2>/dev/null)
      echo "$T"; exit 0
    fi
    [ -n "$JQ" ] && [[ "$JQ" == *"default_branch"* ]] && { echo "$DEF"; exit 0; }
    echo "{}"; exit 0 ;;
  pr)
    shift; [ "$1" = "list" ] && shift; H=""; S=""
    while [ $# -gt 0 ]; do case "$1" in --head) H="$2"; shift 2;; --state) S="$2"; shift 2;; *) shift;; esac; done
    if [ "$S" = "open" ]; then _in "$H" "$OPEN" && echo 1 || echo 0
    else
      _in "$H" "$OPEN" && echo '[{"state":"OPEN","isCrossRepository":false,"number":1}]' \
        || { _in "$H" "$KNOWN" && echo '[{"state":"MERGED","isCrossRepository":false,"number":2}]' || echo '[]'; }
    fi; exit 0 ;;
  issue|label) echo ""; exit 0 ;; *) echo "[]"; exit 0 ;;
esac
`;
  writeFileSync(path.join(binDir, "gh"), s);
  chmodSync(path.join(binDir, "gh"), 0o755);
}

function run(
  bs: NeonBranch[],
  ghOpts: Parameters<typeof writeGhStub>[1],
  extraEnv: Record<string, string> = {},
): { stdout: string; stderr: string; status: number | null; deleted: string[] } {
  const stubDir = mkdtempSync(path.join(rootDir, "run-"));
  const binDir = mkdtempSync(path.join(rootDir, "bin-"));

  writeFileSync(path.join(stubDir, "branches.json"), JSON.stringify({ branches: bs }));
  writeFileSync(path.join(stubDir, "deleted.txt"), "");

  writeCurlStub(binDir);
  writeGhStub(binDir, ghOpts);

  const result = spawnSync("bash", [SCRIPT, "sweep"], {
    env: {
      ...process.env,
      PATH: `${binDir}:${process.env.PATH ?? ""}`,
      NEON_API_KEY: "fake-key",
      NEON_PROJECT_ID: PROJECT_ID,
      NEON_API_BASE: "http://stub/api/v2",
      GITHUB_REPOSITORY: "owner/repo",
      NEON_BRANCH_LIMIT: "10",
      NEON_EVICT_AT: "8",
      NEON_EVICT_TO: "6",
      NEON_IDLE_HOURS: "24",
      NEON_METRIC_FILE: path.join(stubDir, "metric.log"),
      GH_TOKEN: "fake-gh-token",
      STUB_DIR: stubDir,
      ...extraEnv,
    } as unknown as NodeJS.ProcessEnv,
    encoding: "utf8",
    timeout: 30_000,
  });

  const deleted = existsSync(path.join(stubDir, "deleted.txt"))
    ? readFileSync(path.join(stubDir, "deleted.txt"), "utf8").trim().split("\n").filter(Boolean)
    : [];

  return {
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    status: result.status,
    deleted,
  };
}

describe("AT-1 — eviction at 8-of-10 brings count to 6", () => {
  it("evicts 2 oldest preview/ branches (open PRs) → 6 remain; main and tmp/ untouched", () => {
    const bs = [
      branch("main", 0, { default: true, primary: true }),
      branch("tmp/credits-test", 1),
      branch("preview/pr-a", 1),   // newest (kept)
      branch("preview/pr-b", 2),
      branch("preview/pr-c", 3),
      branch("preview/pr-d", 4),
      branch("preview/pr-e", 5),   // oldest - 1 (evicted)
      branch("preview/pr-f", 6),   // oldest (evicted first)
    ];
    const openPrs = ["pr-a", "pr-b", "pr-c", "pr-d", "pr-e", "pr-f"];
    const { stdout, status, deleted } = run(bs, { openPrs }, { DRY_RUN: "false" });

    expect(status).toBe(0);
    expect(deleted).toHaveLength(2);
    expect(stdout).toMatch(/evict/i);
    expect(stdout).toMatch(/6 after/);
    // main and tmp/ not evicted
    expect(deleted).not.toContain("br-main");
    expect(deleted).not.toContain("br-tmp-credits-test");
  });

  it("AT-1 guard: NEON_EVICT_AT >> total → no eviction, 8 branches kept", () => {
    const bs = [
      branch("main", 0, { default: true, primary: true }),
      branch("tmp/credits-test", 1),
      branch("preview/pr-a", 1),
      branch("preview/pr-b", 2),
      branch("preview/pr-c", 3),
      branch("preview/pr-d", 4),
      branch("preview/pr-e", 5),
      branch("preview/pr-f", 6),
    ];
    const openPrs = ["pr-a", "pr-b", "pr-c", "pr-d", "pr-e", "pr-f"];
    const { stdout, status, deleted } = run(bs, { openPrs }, { NEON_EVICT_AT: "999" });

    expect(status).toBe(0);
    expect(deleted).toHaveLength(0);
    expect(stdout).toMatch(/8 before cleanup, 8 after/);
  });
});

describe("AT-2 — idle rule (24 h)", () => {
  it("deletes a preview/ branch with open PR but no push for 25 h; keeps one pushed 1 h ago", () => {
    const idle25h = new Date(Date.now() - 25 * 3_600_000).toISOString();
    const ago1h = new Date(Date.now() - 1 * 3_600_000).toISOString();

    const bs = [
      branch("main", 0, { default: true, primary: true }),
      branch("preview/idle-pr", 25),
      branch("preview/active-pr", 1),
    ];

    const { stdout, status, deleted } = run(bs, {
      openPrs: ["idle-pr", "active-pr"],
      commitDates: { "idle-pr": idle25h, "active-pr": ago1h },
    }, { DRY_RUN: "false" });

    expect(status).toBe(0);
    expect(deleted).toHaveLength(1);
    expect(deleted[0]).toBe("br-preview-idle-pr");
    expect(stdout).toMatch(/idle/i);
    expect(stdout).toMatch(/KEEP.*active-pr/);
  });
});

describe("AT-3 — API failure means keep", () => {
  it("list_branches failing exits with non-zero and deletes nothing", () => {
    const bs = [
      branch("main", 0, { default: true, primary: true }),
      branch("preview/stale", 100),
    ];
    const { status, deleted } = run(bs, {}, { STUB_FAIL_LIST: "true" });

    expect(status).not.toBe(0);
    expect(deleted).toHaveLength(0);
  });
});

// ── AT-4: idempotent metric — same eviction counted once ────────────────────

function readMetric(f: string) {
  return existsSync(f) ? readFileSync(f, "utf8").trim().split("\n").filter(Boolean) : [];
}

describe("AT-4 — eviction metric idempotency", () => {
  it("recording the same branch+hour twice adds only one entry to the metric file", () => {
    const bs8 = () => [
      branch("main", 0, { default: true, primary: true }),
      branch("tmp/credits", 0),
      branch("preview/pr-a", 1), branch("preview/pr-b", 2),
      branch("preview/pr-c", 3), branch("preview/pr-d", 4),
      branch("preview/pr-e", 5), branch("preview/pr-f", 6),
    ];
    const openPrs = ["pr-a", "pr-b", "pr-c", "pr-d", "pr-e", "pr-f"];

    const metricDir = mkdtempSync(path.join(rootDir, "metric-"));
    const metricFile = path.join(metricDir, "metric.log");

    // Run 1: fires eviction, records metric
    run(bs8(), { openPrs }, { DRY_RUN: "false", NEON_METRIC_FILE: metricFile });
    const afterFirst = readMetric(metricFile);
    expect(afterFirst.length).toBeGreaterThan(0);

    // Run 2: same branches + same metric file → should see "already counted"
    const { stdout: out2 } = run(bs8(), { openPrs }, { DRY_RUN: "false", NEON_METRIC_FILE: metricFile });
    const afterSecond = readMetric(metricFile);

    // Idempotency: no new unique entries, no duplicates
    expect(afterSecond.length).toBe(new Set(afterSecond).size);
    expect(afterSecond.length).toBe(afterFirst.length);
    expect(out2).toMatch(/already counted/i);
  });
});

describe("AT-5 — dry run", () => {
  it("prints DRY-RUN lines and makes no actual deletes", () => {
    const bs = [
      branch("main", 0, { default: true, primary: true }),
      branch("tmp/credits-test", 0),
      branch("preview/pr-a", 1),
      branch("preview/pr-b", 2),
      branch("preview/pr-c", 3),
      branch("preview/pr-d", 4),
      branch("preview/pr-e", 5),
      branch("preview/pr-f", 6),
    ];
    const openPrs = ["pr-a", "pr-b", "pr-c", "pr-d", "pr-e", "pr-f"];
    const { stdout, status, deleted } = run(bs, { openPrs }, { DRY_RUN: "true" });

    expect(status).toBe(0);
    expect(deleted).toHaveLength(0);
    expect(stdout).toMatch(/DRY-RUN would delete/i);
  });
});
