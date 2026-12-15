#!/usr/bin/env bash
# Delete stale Neon preview branches (named "preview/<git head ref>").
#
#   neon-preview-cleanup.sh branch <head-ref>   delete that one preview branch
#   neon-preview-cleanup.sh sweep               delete all stale preview/* branches
#   neon-preview-cleanup.sh guard               run the sweep only if branches >= 80% of the limit
#
# Env: NEON_API_KEY, NEON_PROJECT_ID, GH_TOKEN, GITHUB_REPOSITORY, DRY_RUN (true|false)
# Optional: NEON_API_BASE (default https://console.neon.tech/api/v2)
#           NEON_BRANCH_LIMIT, NEON_WARN_THRESHOLD (default: 80% of the limit, rounded up)
#
# Hard guards: only names starting with "preview/"; never the default, primary or
# protected Neon branch; never a branch whose git branch has an open PR; any
# lookup that fails means "keep".
set -uo pipefail

: "${NEON_API_KEY:?NEON_API_KEY is not set}"
: "${NEON_PROJECT_ID:?NEON_PROJECT_ID is not set}"
: "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is not set}"
DRY_RUN="${DRY_RUN:-true}"; DRY_RUN="${DRY_RUN,,}"
API="${NEON_API_BASE:-https://console.neon.tech/api/v2}/projects/${NEON_PROJECT_ID}"
PREFIX="preview/"
ISSUE_TITLE="Neon branch count near the limit"
NEON_EVICT_AT="${NEON_EVICT_AT:-8}"      # evict when branch count >= this
NEON_EVICT_TO="${NEON_EVICT_TO:-6}"      # evict down to this count
NEON_IDLE_HOURS="${NEON_IDLE_HOURS:-24}" # idle rule: hours without a push
NEON_METRIC_FILE="${NEON_METRIC_FILE:-/tmp/neon-evictions-$(date -u +%Y-%m-%d).log}"
failures=0
removed=0    # branches deleted, or that would be deleted in a dry run (for the branch-count report)
evictions=0  # branches removed by the eviction pass this run

neon() { # neon METHOD PATH
  curl -fsS -X "$1" -H "Authorization: Bearer ${NEON_API_KEY}" -H "Accept: application/json" "${API}$2"
}

list_branches() { # prints one JSON object per line
  local cursor="" page next pages=0
  while :; do
    pages=$((pages + 1)); [ "$pages" -le 50 ] || return 1   # page limit: never loop forever
    page=$(neon GET "/branches?limit=100${cursor:+&cursor=$cursor}") || return 1
    jq -c '.branches[]' <<<"$page"
    next=$(jq -r '.pagination.next // empty' <<<"$page")
    [ -z "$next" ] && break
    cursor="$next"
  done
}

# True (keep) unless default, primary and protected are all present and false.
keep_flags() { [ "$(jq -r '[.default, .primary, .protected] | all(. == false)' <<<"$1")" != "true" ]; }

# Canary: the default git branch must resolve with HTTP 200. If it does not, a 404 on any
# other ref is not trustworthy (token or permission problem), so nothing may be called "gone".
canary() {
  local def status
  def=$(gh api "repos/${GITHUB_REPOSITORY}" --jq .default_branch 2>/dev/null) && [ -n "$def" ] || return 1
  status=$(gh api -i "repos/${GITHUB_REPOSITORY}/git/ref/heads/${def}" 2>/dev/null | sed -n '1s/^HTTP[^ ]* \([0-9]*\).*/\1/p')
  [ "$status" = "200" ]
}

delete_branch() { # delete_branch <neon-branch-json> <reason>
  local json="$1" reason="$2" id name
  id=$(jq -r .id <<<"$json"); name=$(jq -r .name <<<"$json")
  if [[ "$name" != "$PREFIX"* ]]; then echo "SKIP   $name (not a preview/ branch)"; return; fi
  if keep_flags "$json"; then
    echo "SKIP   $name (default/primary/protected)"; return
  fi
  if [ "$DRY_RUN" = "true" ]; then
    echo "DRY-RUN would delete $name ($id): $reason"; removed=$((removed + 1)); return
  fi
  # 404 means a concurrent run already deleted it: that is the outcome we wanted, not a failure
  code=$(curl -sS -o /dev/null -w '%{http_code}' -X DELETE -H "Authorization: Bearer ${NEON_API_KEY}" "${API}/branches/${id}") || code=000
  case "$code" in
    2??) echo "DELETED $name ($id): $reason"; removed=$((removed + 1)) ;;
    404) echo "GONE   $name ($id): already deleted"; removed=$((removed + 1)) ;;
    *)   echo "ERROR  failed to delete $name ($id): HTTP $code"; failures=$((failures + 1)) ;;
  esac
}

# Hours since the Neon preview branch was last updated, used as a proxy for the most
# recent git push to that branch.  Uses updated_at from the branch JSON rather than
# git commit timestamps so that force-pushing an old commit does not falsely look idle.
last_push_hours() { # last_push_hours <neon-branch-json>
  local branch_json="$1" ts now pushed
  ts=$(jq -r '.updated_at // empty' <<<"$branch_json") || return 1
  [ -n "$ts" ] || return 1
  now=$(date -u +%s)
  pushed=$(date -u -d "$ts" +%s 2>/dev/null) \
    || pushed=$(python3 -c "import datetime,sys; print(int(datetime.datetime.fromisoformat(sys.argv[1].replace('Z','+00:00')).timestamp()))" "$ts" 2>/dev/null) \
    || return 1
  echo $(( (now - pushed) / 3600 ))
}

# Record one eviction in the per-day metric.  Idempotent by branch+hour.
# Persists to a GitHub issue (title: "neon-eviction-metric:YYYY-MM-DD") so counts
# survive ephemeral GitHub Actions runners.  The local NEON_METRIC_FILE is used as a
# fast within-run dedup cache; it need not persist across runs.
# Opens a needs-human alert issue when unique evictions today exceed 15.
record_eviction_metric() { # record_eviction_metric <branch-name>
  local branch="$1" date_key hour entry issue_num body new_body count
  date_key=$(date -u +%Y-%m-%d)
  hour=$(date -u +%H)
  entry="${branch}:${hour}"
  local metric_title="neon-eviction-metric:${date_key}"

  # Fast within-run dedup via local file (avoids a GitHub API round-trip).
  if [ -n "${NEON_METRIC_FILE:-}" ]; then
    grep -qxF "$entry" "${NEON_METRIC_FILE}" 2>/dev/null && { echo "METRIC already counted (local): $entry"; return 0; }
    echo "$entry" >> "${NEON_METRIC_FILE}"
  fi
  echo "METRIC eviction: $entry"

  # Persist to and count from a GitHub issue so counts survive fresh runners.
  count=1
  if [ -n "${GH_TOKEN:-}" ]; then
    issue_num=$(gh issue list --repo "$GITHUB_REPOSITORY" --state open \
      --search "\"${metric_title}\" in:title" --json number --jq '.[0].number // empty' 2>/dev/null) || issue_num=""
    if [ -z "${issue_num:-}" ]; then
      gh issue create --repo "$GITHUB_REPOSITORY" --title "$metric_title" \
        --body "$entry" >/dev/null 2>&1 || true
      count=1
    else
      body=$(gh issue view "$issue_num" --repo "$GITHUB_REPOSITORY" --json body --jq .body 2>/dev/null) || body=""
      if echo "${body}" | grep -qxF "$entry"; then
        echo "METRIC already counted (remote): $entry"; return 0
      fi
      if [ -n "$body" ]; then
        new_body="${body}"$'\n'"${entry}"
      else
        new_body="$entry"
      fi
      gh issue edit "$issue_num" --repo "$GITHUB_REPOSITORY" --body "$new_body" >/dev/null 2>&1 || true
      count=$(echo "$new_body" | grep -c . 2>/dev/null || echo 1)
    fi
  fi

  if [ "${count:-0}" -gt 15 ] && [ -n "${GH_TOKEN:-}" ]; then
    local alert_title="Neon eviction thrash: ${count} evictions on ${date_key}"
    local existing
    existing=$(gh issue list --repo "$GITHUB_REPOSITORY" --state open \
      --search "\"Neon eviction thrash\" in:title" --json number --jq '.[0].number // empty' 2>/dev/null) || true
    if [ -z "${existing:-}" ]; then
      gh label create needs-human --repo "$GITHUB_REPOSITORY" --color D93F0B \
        --description "Needs a human decision or action" >/dev/null 2>&1 || true
      gh issue create --repo "$GITHUB_REPOSITORY" --title "$alert_title" \
        --body "${count} preview branches evicted today (${date_key}) in Neon project ${NEON_PROJECT_ID}. Consider upgrading the plan or a shared preview branch." \
        --label needs-human >/dev/null 2>&1 || true
      echo "ALERT opened: $alert_title"
    fi
  fi
}

# prs <head-ref> <state> -> JSON array of this repo's own PRs (not fork PRs) with that head branch.
# `gh pr list --head` matches the branch name only, so drop cross-repository (fork) PRs.
# Used only to decide a branch is stale. The open-PR guards deliberately count fork PRs too:
# for "keep" the conservative answer is to count any open PR with that head name.
prs() {
  gh pr list --repo "$GITHUB_REPOSITORY" --head "$1" --state "$2" --json number,state,isCrossRepository \
    --jq '[.[] | select(.isCrossRepository | not)]'
}

# Prints "delete:<reason>" or "keep:<reason>" for a git head ref.
decide() {
  local ref="$1" open all status
  open=$(gh pr list --repo "$GITHUB_REPOSITORY" --head "$ref" --state open --json number --jq 'length') \
    || { echo "keep:could not read open PRs"; return; }
  if [ "$open" != "0" ]; then echo "keep:open PR on $ref"; return; fi

  status=$(gh api -i "repos/${GITHUB_REPOSITORY}/git/ref/heads/${ref}" 2>/dev/null | sed -n '1s/^HTTP[^ ]* \([0-9]*\).*/\1/p')
  case "$status" in
    404) canary || { echo "keep:canary failed, cannot trust 404"; return; }
         echo "delete:git branch $ref is gone"; return ;;
    200) ;;
    *)   echo "keep:could not check git branch (HTTP ${status:-?})"; return ;;
  esac

  all=$(prs "$ref" all | jq -r 'map(.state) | unique | join(",")') \
    || { echo "keep:could not read PRs"; return; }
  if [ -n "$all" ]; then echo "delete:PR for $ref is ${all} (no open PR)"; else echo "keep:branch $ref exists, no PR"; fi
}

# Warn level: NEON_WARN_THRESHOLD, else 80% of the limit rounded up.
warn_threshold() { # warn_threshold <limit>
  echo "${NEON_WARN_THRESHOLD:-$(( ($1 * 80 + 99) / 100 ))}"
}

# Open (or update) one issue, labelled needs-human, when the branch count is at or
# above the warn level. Never fails the run: the caller ignores a non-zero exit.
warn_issue() { # warn_issue <count-after-cleanup> <limit>
  local count="$1" limit="$2" threshold num body
  threshold=$(warn_threshold "$limit")
  if [ "$count" -lt "$threshold" ]; then echo "Neon branch count $count is below the warning level ($threshold of $limit)"; return 0; fi
  body="Neon project ${NEON_PROJECT_ID} has ${count} of ${limit} branches after cleanup (warning level ${threshold}). At the limit, Vercel previews fail with \"Resource provisioning failed\". Delete unused branches in the Neon console or raise the plan limit. Last updated by the Neon preview cleanup workflow."
  gh label create needs-human --repo "$GITHUB_REPOSITORY" --color D93F0B \
    --description "Needs a human decision or action" >/dev/null 2>&1 || true
  num=$(gh issue list --repo "$GITHUB_REPOSITORY" --state open --label needs-human --search "\"$ISSUE_TITLE\" in:title" \
    --json number,title | jq -r --arg t "$ISSUE_TITLE" '[.[] | select(.title == $t)][0].number // empty') || return 1
  if [ -n "$num" ]; then
    gh issue edit "$num" --repo "$GITHUB_REPOSITORY" --body "$body" >/dev/null || return 1
    echo "Updated issue #$num: $ISSUE_TITLE"
  else
    gh issue create --repo "$GITHUB_REPOSITORY" --title "$ISSUE_TITLE" --body "$body" --label needs-human >/dev/null || return 1
    echo "Opened issue: $ISSUE_TITLE"
  fi
}

case "${1:-}" in
  branch)
    ref="${2:?head ref required}"
    name="${PREFIX}${ref}"
    echo "Neon cleanup for closed PR branch: $name (dry-run=$DRY_RUN)"
    json=$(list_branches | jq -c --arg n "$name" 'select(.name == $n)') || { echo "ERROR listing Neon branches"; exit 1; }
    if [ -z "$json" ]; then echo "KEEP   $name (no such Neon branch)"; exit 0; fi
    open=$(gh pr list --repo "$GITHUB_REPOSITORY" --head "$ref" --state open --json number --jq 'length') \
      || { echo "KEEP   $name (could not read open PRs)"; exit 0; }
    if [ "$open" != "0" ]; then echo "KEEP   $name (another open PR on $ref)"; exit 0; fi
    delete_branch "$json" "PR closed"
    ;;
  guard)
    # A failed count means "do nothing": the nightly sweep still runs.
    limit="${NEON_BRANCH_LIMIT:-}"
    if [ -z "$limit" ]; then echo "NEON_BRANCH_LIMIT not set; guard skipped"; exit 0; fi
    all=$(list_branches) || { echo "WARN  could not count Neon branches; guard skipped"; exit 0; }
    total=$(grep -c . <<<"$all" || true)
    threshold=$(warn_threshold "$limit")
    if [ "$total" -ge "$threshold" ]; then
      echo "Neon branches: $total of $limit (warning level $threshold); sweeping before the preview needs a branch"
      exec "$0" sweep
    fi
    echo "Neon branches: $total of $limit (warning level $threshold); no sweep needed"
    ;;
  sweep)
    echo "Neon preview sweep on ${GITHUB_REPOSITORY} (dry-run=$DRY_RUN)"
    canary || { echo "ERROR default branch ref did not resolve (HTTP 200); deleting nothing"; exit 1; }
    all=$(list_branches) || { echo "ERROR listing Neon branches"; exit 1; }
    total=$(grep -c . <<<"$all" || true)
    while IFS= read -r json; do
      [ -z "$json" ] && continue
      name=$(jq -r .name <<<"$json")
      if [[ "$name" != "$PREFIX"* ]]; then echo "KEEP   $name (not a preview/ branch)"; continue; fi
      if keep_flags "$json"; then
        echo "KEEP   $name (default/primary/protected)"; continue
      fi
      verdict=$(decide "${name#"$PREFIX"}")
      # Idle rule: delete open-PR branches with no push for >= NEON_IDLE_HOURS.
      # Uses the Neon branch's updated_at (not commit timestamps) so a force-push
      # of an old commit doesn't make a recently-synced branch look idle.
      if [[ "$verdict" == "keep:open PR on "* ]]; then
        idle_h=$(last_push_hours "$json") \
          && [ "$idle_h" -ge "$NEON_IDLE_HOURS" ] \
          && verdict="delete:open PR idle ${idle_h}h (>${NEON_IDLE_HOURS}h)" \
          || true
      fi
      case "$verdict" in
        delete:*) delete_branch "$json" "${verdict#delete:}" ;;
        *)        echo "KEEP   $name (${verdict#keep:})" ;;
      esac
    done <<<"$all"
    # Eviction pass: re-list after the regular sweep so it operates on the current
    # branch state.  Branches deleted by the sweep are no longer in the list, which
    # prevents double-delete attempts: a 404 on an already-deleted branch is counted
    # as a removal by delete_branch, causing the loop to stop before enough real
    # branches are evicted.  Never deletes main, tmp/, default/primary/protected.
    if [ -n "${NEON_BRANCH_LIMIT:-}" ]; then
      evict_all=$(list_branches) || { echo "WARN could not re-list for eviction; eviction skipped"; evict_all=""; }
      evict_total=$(grep -c . <<<"$evict_all" 2>/dev/null || echo 0)
      if [ "$evict_total" -ge "$NEON_EVICT_AT" ]; then
        echo "Evict mode: $evict_total of ${NEON_BRANCH_LIMIT} >= ${NEON_EVICT_AT}; evicting to ${NEON_EVICT_TO}"
        removed_snap=$removed
        while IFS= read -r ej; do
          [ -z "$ej" ] && continue
          evict_net=$((removed - removed_snap))
          [ "$((evict_total - evict_net))" -le "$NEON_EVICT_TO" ] && break
          ename=$(jq -r .name <<<"$ej")
          delete_branch "$ej" "eviction: $((evict_total - evict_net)) branches >= ${NEON_EVICT_AT}"
          evictions=$((evictions + 1))
          [ "$DRY_RUN" != "true" ] && record_eviction_metric "$ename" || true
        done < <(jq -cs --arg p "$PREFIX" \
          '[.[] | select(.name | startswith($p)) |
            select((.name | ltrimstr($p) | startswith("tmp/")) | not) |
            select([.default,.primary,.protected] | all(. == false))] |
           sort_by(.updated_at) | .[]' \
          <<<"$evict_all")
      fi
    fi
    # Report the branch count after cleanup; warn (issue) at 80% of the limit. Never fails the sweep.
    # A dry run only projects the count, so it never opens an issue.
    remaining=$((total - removed))
    echo "Neon branches: $total before cleanup, $remaining after (limit ${NEON_BRANCH_LIMIT:-unset})"
    if [ "$DRY_RUN" != "true" ] && [ -n "${NEON_BRANCH_LIMIT:-}" ] && [ -n "${GH_TOKEN:-}" ]; then
      warn_issue "$remaining" "$NEON_BRANCH_LIMIT" || echo "WARN  branch-count warning step failed (ignored)"
    fi
    ;;
  *) echo "usage: $0 branch <head-ref> | sweep | guard" >&2; exit 2 ;;
esac

[ "$failures" -eq 0 ] || { echo "$failures delete(s) failed"; exit 1; }
