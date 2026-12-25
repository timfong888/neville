#!/usr/bin/env bash
# Preserve individual results before the next invocation overwrites the report.
set -eu
dest="${RUNNER_TEMP:?}/verification"
mkdir -p "$dest"
rm -f .factory/verification.json
export FACTORY_ENV="github-actions"
export FACTORY_EVIDENCE_URL="${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}/attempts/${GITHUB_RUN_ATTEMPT}"
rc=0
./scripts/verify.sh check "$1" || rc=$?
mv .factory/verification.json "$dest/$1.json"
exit "$rc"
