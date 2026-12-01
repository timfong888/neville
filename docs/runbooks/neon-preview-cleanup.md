# Neon preview branch cleanup

The workflow `.github/workflows/neon-preview-cleanup.yml` runs every 30 minutes and
keeps the Neon preview branch count below the plan limit.  Three paths can delete a
`preview/<head-ref>` branch.

## Path 1 — PR closed or merged

**Trigger:** GitHub `pull_request` event with `types: [closed]`.

**What happens:** The workflow runs `neon-preview-cleanup.sh branch <head-ref>`.  If a
Neon branch named `preview/<head-ref>` exists and no other open PR is using that ref,
the branch is deleted immediately.

**Hard guards:** The branch is kept if another open PR on the same ref is found, or if
any lookup fails (conservative: keep on error).

## Path 2 — Idle 24 h (open PR, no activity)

**Trigger:** Every sweep (every 30 minutes).

**What happens:** The sweep iterates all `preview/` branches.  For each branch that has
an open PR, it checks the branch's `updated_at` field from the Neon API.  If the branch
has not been updated for ≥ `NEON_IDLE_HOURS` (default 24 h), it is deleted.

**Key design decision:** `updated_at` from the Neon branch JSON is used as the
activity timestamp — not the git commit's author/committer date.  A force-push of an
old commit does not reset the commit timestamp, but it does cause Vercel to sync the
Neon preview branch, updating `updated_at`.  Using `updated_at` avoids false-positive
idle detections.

**Hard guards:** `main`, `tmp/`, and branches flagged `default`, `primary`, or
`protected` in Neon are never deleted.

## Path 3 — Eviction at 8 of 10

**Trigger:** Every sweep, after the regular pass, when `NEON_BRANCH_LIMIT` is set.

**What happens:** After the regular sweep, the script re-lists the current branches.
If the count is still ≥ `NEON_EVICT_AT` (default 8), the oldest-updated `preview/`
branches are deleted one by one — including those with open PRs — until the count
reaches ≤ `NEON_EVICT_TO` (default 6).

**Why re-list:** The eviction pass re-lists rather than reusing the pre-sweep snapshot.
If the sweep already deleted branches, the stale snapshot would cause 404 responses
that the code counted as successful removals, stopping eviction one or more branches
short of the target.

**Metric persistence:** Each eviction is recorded as `branch-name:hour` in a GitHub
issue titled `neon-eviction-metric:YYYY-MM-DD`.  This persists across ephemeral
runners.  When unique evictions today exceed 15, a `needs-human` alert issue is opened.

**Hard guards:** Same as path 2 — `main`, `tmp/`, and protected/primary/default
branches are never evicted.

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `NEON_IDLE_HOURS` | `24` | Hours without a Neon branch update before an open-PR branch is deleted |
| `NEON_EVICT_AT` | `8` | Eviction fires when post-sweep count ≥ this |
| `NEON_EVICT_TO` | `6` | Eviction stops when count ≤ this |
| `NEON_BRANCH_LIMIT` | _(unset)_ | Warn-issue threshold; eviction requires this to be set |
| `NEON_METRIC_FILE` | `/tmp/neon-evictions-YYYY-MM-DD.log` | Local within-run dedup cache (not persistent across runners) |
| `DRY_RUN` | `true` | When `true`, prints what would be deleted but makes no changes |
