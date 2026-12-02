// AT-374: Neon preview eviction — file-based stub harness (no network)
// AT-1 evicts oldest to 6; AT-2 idle rule; AT-3 keep on failure; AT-4 metric idempotent; AT-5 dry run
// AT-6 old-commit push not idle; AT-7 sweep-deleted branch not re-deleted; AT-8 metric counts across runs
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
  issue)
    shift
    IDIR=$STUB_ISSUE_DIR
    [ -z "$IDIR" ] && IDIR=$STUB_DIR
    IFILE="$IDIR/gh-metric-issue.txt"
    subcmd="$1"; shift
    case "$subcmd" in
      list)
        JQ=""
        while [ $# -gt 0 ]; do
          case "$1" in --jq) JQ="$2"; shift 2 ;; --repo|--state|--label) shift 2 ;; --json) shift 2 ;; --search) shift 2 ;; *) shift ;; esac
        done
        if [ -f "$IFILE" ]; then [ -n "$JQ" ] && echo "42" || echo '[{"number":42}]'
        else [ -n "$JQ" ] && echo "" || echo "[]"; fi ;;
      view)
        shift
        JQ=""
        while [ $# -gt 0 ]; do
          case "$1" in --jq) JQ="$2"; shift 2 ;; --repo) shift 2 ;; --json) shift 2 ;; *) shift ;; esac
        done
        [ -f "$IFILE" ] && cat "$IFILE" || echo "" ;;
      edit)
        shift
        BODY=""
        while [ $# -gt 0 ]; do
          case "$1" in --body) BODY="$2"; shift 2 ;; --repo) shift 2 ;; *) shift ;; esac
        done
        printf '%s' "$BODY" > "$IFILE" ;;
      create)
        TITLE="" BODY=""
        while [ $# -gt 0 ]; do
          case "$1" in
            --title) TITLE="$2"; shift 2 ;;
            --body) BODY="$2"; shift 2 ;;
            --repo|--label) shift 2 ;;
            *) shift ;;
          esac
        done
        printf '%s' "$BODY" > "$IFILE"
        echo "https://github.com/owner/repo/issues/42" ;;
      *) echo "" ;;
    esac; exit 0 ;;
  label) echo ""; exit 0 ;;
  *) echo "[]"; exit 0 ;;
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

// ── AT-6: idle rule uses Neon branch updated_at, not git commit timestamp ──────

describe("AT-6 — idle rule uses Neon branch updated_at, not git commit timestamp", () => {
  it("branch with 100h-old commit but updated_at 1h ago is NOT marked idle", () => {
    // Before this fix, last_push_hours() called the GitHub commits API and used the
    // commit's committer date.  Pushing an old commit (rebase, cherry-pick, etc.)
    // would make a recently-active branch appear idle and get deleted.
    // Fix: use the Neon branch's updated_at field instead.
    const oldCommitDate = new Date(Date.now() - 100 * 3_600_000).toISOString();
    const bs = [
      branch("main", 0, { default: true, primary: true }),
      branch("preview/recently-synced", 1),  // Neon updated_at = 1h ago
    ];
    const { stdout, status, deleted } = run(bs, {
      openPrs: ["recently-synced"],
      commitDates: { "recently-synced": oldCommitDate },  // commit is 100h old
    }, { DRY_RUN: "false", NEON_IDLE_HOURS: "24" });

    expect(status).toBe(0);
    expect(deleted).toHaveLength(0);  // updated_at 1h < 24h → kept
    expect(stdout).toMatch(/KEEP.*recently-synced/);
  });
});

// ── AT-7: sweep-deleted branch not re-deleted; eviction reaches target ─────────

describe("AT-7 — sweep-deleted branch not re-deleted; eviction reaches target", () => {
  it("stale branch deleted in sweep is absent from the eviction list; eviction evicts 3 to reach 6", () => {
    // Before this fix, the eviction pass reused the pre-sweep $all snapshot.
    // The already-deleted branch would return 404, which was counted as a removal,
    // causing the loop to stop one eviction short of the target.
    // Fix: re-list branches after the sweep so the eviction pass operates on
    // current state.
    const bs = [
      branch("main", 0, { default: true, primary: true }),
      branch("tmp/credits-test", 0),
      branch("preview/stale-merged", 100),   // merged PR → swept in regular pass
      branch("preview/pr-a", 1),             // open PRs, not idle → survive sweep
      branch("preview/pr-b", 2),
      branch("preview/pr-c", 3),
      branch("preview/pr-d", 4),
      branch("preview/pr-e", 5),             // older → evicted
      branch("preview/pr-f", 6),             // oldest open-PR → evicted first
      branch("preview/pr-g", 7),             // oldest of all open-PRs → evicted first
    ];
    // stale-merged has a merged PR (in knownRefs, not in openPrs)
    const openPrs = ["pr-a", "pr-b", "pr-c", "pr-d", "pr-e", "pr-f", "pr-g"];
    const knownRefs = ["stale-merged"];

    const { stdout, status, deleted } = run(bs, { openPrs, knownRefs }, {
      DRY_RUN: "false",
      NEON_EVICT_AT: "8",
      NEON_EVICT_TO: "6",
      NEON_BRANCH_LIMIT: "10",
    });

    expect(status).toBe(0);
    // 10 total → 1 swept (stale-merged) → 9 remaining → still >= 8 → eviction fires
    // eviction evicts 3 (pr-g, pr-f, pr-e) → 9 - 3 = 6
    // total actual deletes: 1 (sweep) + 3 (eviction) = 4
    expect(deleted).toHaveLength(4);
    // stale-merged deleted exactly once (by sweep, not by eviction)
    const staleId = "br-preview-stale-merged";
    expect(deleted.filter(d => d === staleId)).toHaveLength(1);
    expect(stdout).toMatch(/6 after/);
  });
});

// ── AT-8: eviction metric accumulates across runs via GitHub issue ─────────────

describe("AT-8 — eviction metric accumulates across runs via GitHub issue persistence", () => {
  it("two sequential runs with different branch sets accumulate 4 unique entries in the GitHub issue", () => {
    // Before this fix, NEON_METRIC_FILE defaulted to /tmp/... on the runner, which
    // is fresh each run.  The daily count never accumulated across workflow runs.
    // Fix: persist to a GitHub issue (title: "neon-eviction-metric:YYYY-MM-DD") so
    // counts survive ephemeral runners.  The stub stores issue state in STUB_ISSUE_DIR.
    const issueDir = mkdtempSync(path.join(rootDir, "issue-persist-"));

    const makeRun1Branches = () => [
      branch("main", 0, { default: true, primary: true }),
      branch("tmp/credits", 0),
      branch("preview/run1-a", 1), branch("preview/run1-b", 2),
      branch("preview/run1-c", 3), branch("preview/run1-d", 4),
      branch("preview/run1-e", 5), branch("preview/run1-f", 6), // oldest → evicted
    ];
    const makeRun2Branches = () => [
      branch("main", 0, { default: true, primary: true }),
      branch("tmp/credits", 0),
      branch("preview/run2-a", 1), branch("preview/run2-b", 2),
      branch("preview/run2-c", 3), branch("preview/run2-d", 4),
      branch("preview/run2-e", 5), branch("preview/run2-f", 6), // oldest → evicted
    ];

    const run1Prs = ["run1-a", "run1-b", "run1-c", "run1-d", "run1-e", "run1-f"];
    const run2Prs = ["run2-a", "run2-b", "run2-c", "run2-d", "run2-e", "run2-f"];

    // Run 1: evicts run1-f and run1-e → creates metric issue with 2 entries.
    // Each run() call creates a fresh stubDir (and thus a fresh NEON_METRIC_FILE),
    // simulating a fresh ephemeral runner with no prior metric file.
    const r1 = run(makeRun1Branches(), { openPrs: run1Prs }, {
      DRY_RUN: "false",
      STUB_ISSUE_DIR: issueDir,
    });
    expect(r1.status).toBe(0);
    expect(r1.stdout).toMatch(/METRIC eviction/i);

    // Run 2: different branch names → evicts run2-f and run2-e → appends 2 more entries.
    // Fresh metric file (new stubDir), but shared STUB_ISSUE_DIR → accumulates in GitHub issue.
    const r2 = run(makeRun2Branches(), { openPrs: run2Prs }, {
      DRY_RUN: "false",
      STUB_ISSUE_DIR: issueDir,
    });
    expect(r2.status).toBe(0);
    expect(r2.stdout).toMatch(/METRIC eviction/i);

    // Verify 4 unique entries accumulated in the persistent GitHub issue
    const issueFile = path.join(issueDir, "gh-metric-issue.txt");
    expect(existsSync(issueFile)).toBe(true);
    const rawEntries = readFileSync(issueFile, "utf8").trim().split("\n").filter(Boolean);
    expect(new Set(rawEntries).size).toBe(4);
  });
});
