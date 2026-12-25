# Agent rules for Neville

Applies to every coding agent on this repo: Sinatra, Blocks, Codex, Claude. Also read `CLAUDE.md`.
Source: orchestrator `docs/rules.md` section 4, "Paid-path discipline" (Tim, 2026-12-25).

## Before you code
1. Find the product rule for the ticket in one sentence. If the ticket has none, stop and ask the orchestrator. Do not guess it in code.
2. Check the size. Keep a paid-path PR (credits, charging, refunds, quota, replay) near 10 files or 400 changed lines. If the work is larger, propose a split before you code.
3. Keep one story per branch. When you find a second story, open a new ticket for it.

## While you fix
4. Fix only the findings on the exact head the orchestrator names. A new commit voids earlier reviews.
5. Do not fix a stacked PR until its base PR merges.
6. Check who owns the branch. If another agent owns it, do not push. If a person tags you on it, push and say so on the PR.
7. If the same file draws a P1 three times, stop. Report a design problem and propose a split. Do not start another round.

## Severity
8. A P0 always blocks. After the second fix round on a Gated paid-path PR, a P1 blocks merge only if it breaks a safety rule or charges a listener for nothing. A spend leak under the global ceiling becomes a ticket.

## Report
9. End each push with the new head sha, each finding you fixed, and each finding you left with the reason.

## Merging
10. A Blocks session may merge a Gated PR itself (Tim, 2026-12-25: "Yes, I want Blocks to merge Gate PRs"). Merge only when the Gated merge gate in `.blocks/review.md` holds on the exact head. That gate includes the independent read-only PASS and the CodeAnt review on that sha (Tim, 2026-12-25: "Yes", keep the PASS). Findings that rule 8 allows do not block. Name the head sha in the merge call. Sinatra tasks never merge.

## Verification contract v1

Read `.factory/contract.yaml` for the check inventory. From the repo root use Node 22, Python 3 and `npm ci`. Use `./scripts/verify.sh quick` for type checking and unit tests. CI calls `./scripts/verify.sh check NAME` in each isolated environment, preserving parallel jobs. Keep a copy of `.factory/verification.json` after each invocation, before running another.

For `full` install `npm ci --prefix native` and Chromium via `node_modules/.bin/playwright install chromium`, set `EXPO_PUBLIC_PAYWALL=1` and `CI=true`, and migrate **only a disposable PostgreSQL 16 test database** with `DATABASE_URL` and `npm run migrate`. The wrapper never provisions or migrates a database. Web E2E uses an exported bundle and intercepted API responses. Optional model evaluations under evals/ can incur costs and remain separate.

Run `./scripts/verify.sh ticket 767` or `release` with native dependencies installed. AC-767-01 checks queue selection with a stubbed audio engine. AC-767-02 needs actual locked-screen audio on the target iPhone build. The release and smoke checks stay incomplete until independently verified. Record the evidence on the ticket. A green web export or mocked queue test cannot validate device behavior. Use stable AC-<ticket>-<number> test names for new criteria and update the ticket mappings.
