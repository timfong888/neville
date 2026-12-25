# Merge-policy review contract

Review the whole pull request for real defects. Report P0 and P1 findings as
blocking; report P2/P3, style, and path-risk observations as advisory unless they
show a failed condition below. Do not require an owner or Tim approval merely to
pass the review.

The merge gate is:

- Routine changes: green required CI and no open P0/P1.
- **Gated review** — changes to charging, credits, paywall, sign-in, secret handling, or a data
  migration: the routine gate plus an independent PASS on the exact head SHA and
  an `@codeant-ai review` on that SHA. A new commit voids the PASS.

A `.github/workflows/**` edit is an advisory note, not an owner-review requirement
or a blocking verdict, except when it touches secrets, `permissions:`,
`pull_request_target`, `workflow_run`, or adds a third-party action. Those workflow
changes use the gated review: an independent PASS on the exact head SHA plus an
`@codeant-ai review`, per the gated-review rule above. A migration is subject to the gated review, but an additive
migration is an advisory note for Tim's one-way list, not a request for Tim to
approve the PR. Escalate only a production migration that drops, rewrites, or
deletes data.

SonarCloud is off (Tim, 2026-12-17). Its check, comments and duplication results never block.

CodeAnt participates only in the gated review above; its risk assessments and approval-agent verdicts are advisory and do not gate merges ([orchestrator #317](https://github.com/timfong888/orchestrator/issues/317), 2026-12-23).

Always flag loss of saved data or paid work, a wrong charge, a lockout, or a broken
ticket requirement at P0/P1 as appropriate. Cosmetic findings and P3 findings do
not block a merge.

A P0 always blocks. On a Gated paid-path PR after the second fix round, a P1 blocks only if it breaks a safety rule or charges a listener for nothing (Tim, 2026-12-25). Report a spend leak under the global ceiling as a ticket, not a block. If the same file has drawn a P1 three times, say so and call it a design problem.
