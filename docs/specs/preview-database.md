# Preview database strategy — Option A: shared preview branch

> Related: [Issue 374](https://github.com/timfong888/neville/issues/374) — Neon preview branches: evict automatically so previews never fail

## Problem

The Neon project `mute-queen-44138923` allows 10 branches. The Neon–Vercel integration
creates one `preview/<git-branch>` branch per preview deployment and never reuses them.
With many parallel PRs, the project hits 10 of 10 and the next preview fails with
"Resource provisioning failed".

PR 389 (evict-on-80%) addresses the symptom. This document addresses the cause: **too
many branches are created in the first place**.

---

## How the app reads DATABASE_URL

Single entry point: `lib/server/db.ts:17` reads `process.env.DATABASE_URL` to create a
`pg.Pool`. Nothing in the app constructs a Neon-specific URL or names a branch; it only
needs a Postgres connection string.

Migrations (`scripts/migrate.mjs:10`) also read `DATABASE_URL` but are guarded by
`MIGRATE_ON_BUILD=true`, which is **not** set for Preview deployments today. Previews
never run migrations.

---

## Where "one Neon branch per PR" is currently assumed

| File | Assumption |
|---|---|
| `.github/scripts/neon-preview-cleanup.sh` | Cleans up branches named `preview/<branch>` |
| `.github/workflows/neon-preview-cleanup.yml` | Triggers on PR events to delete `preview/<branch>` |
| `docs/deploy-failures.md` | Documents that each preview gets a `preview/<git branch>` Neon branch |
| Neon–Vercel integration setting | "Create database branch for deployment" → Preview is **checked** |

The app code (`lib/`, `app/`, `db/`) has no such assumption — it only reads `DATABASE_URL`.

---

## Option A design

**Key idea:** Point all preview deployments at one shared Neon branch (`preview-shared`).
Only PRs labelled `needs-db` (schema or migration work) get their own `preview/<branch>`.

### Normal flow — most PRs

```
Push → Vercel Preview deployment
  → reads DATABASE_URL from project-level Preview env var
  → connects to preview-shared Neon branch
  → no new Neon branch created
```

Demand drops from "every open PR" to a fixed 1 for all shared previews.

### needs-db flow — schema / migration PRs

```
Add label 'needs-db' → neon-preview-db.yml workflow
  → creates preview/<branch> Neon branch via Neon API
  → sets Vercel branch-specific DATABASE_URL for gitBranch=<branch>
    (branch-specific overrides the project-level Preview value)
  → that PR's previews use their own isolated schema
PR close / remove label → workflow deletes the Vercel branch env-var override
  → existing neon-preview-cleanup.yml deletes the preview/<branch> Neon branch
```

### Why the Neon integration cannot filter by label

The Neon–Vercel integration creates branches all-or-nothing per environment (Production /
Preview). There is no per-label filter. The integration must be **disabled for Preview**,
and replaced by:

1. A project-level Preview `DATABASE_URL` env var pointing to `preview-shared`, and
2. A GitHub Actions workflow (`neon-preview-db.yml`) that injects per-PR overrides via the
   Vercel REST API when the `needs-db` label is added.

**Vercel branch-specific env vars** (confirmed in [Vercel docs](https://vercel.com/docs/projects/environment-variables)):
> "Any branch-specific variables will override other preview environment variables with
> the same name."

**Vercel REST API endpoint** (`POST /v10/projects/{id}/env`, `gitBranch` field,
[docs](https://vercel.com/docs/rest-api/projects/create-one-or-more-environment-variables)):
```json
{
  "key": "DATABASE_URL",
  "value": "<neon-branch-connection-string>",
  "type": "encrypted",
  "target": ["preview"],
  "gitBranch": "feature/my-branch"
}
```

**Neon integration toggle** — disable Preview branch creation
([Neon docs](https://neon.com/docs/guides/vercel-managed-integration)):
> Under "Create database branch for deployment", uncheck **Preview**.

---

## Risks

### Shared data between previews

All previews that do not carry `needs-db` share one Neon branch. Any preview can read or
write rows written by another PR's preview.

**Mitigations:**
- Preview data is throwaway; this is acceptable for dev previews.
- For PRs that test migrations or schema changes, `needs-db` isolates them.
- Production is unaffected — it uses its own Neon branch.

### Migrations running against preview-shared

Today `MIGRATE_ON_BUILD=true` is **not** set for Preview, so previews never migrate.
If that ever changes, every preview build would migrate `preview-shared`, which is a
race condition.

**Mitigation:** Do not set `MIGRATE_ON_BUILD=true` for the Preview environment. Schema
changes go through `needs-db` PRs that get their own branch.

### Secrets — VERCEL_TOKEN and NEON_API_KEY in workflow

`.github/workflows/neon-preview-db.yml` holds two secrets: `NEON_API_KEY` (already in
repo) and `VERCEL_TOKEN` (new). Per CLAUDE.md, this workflow needs an independent review
and Tim's explicit word before merge.

### Rollback

To revert to per-PR branches:
1. Re-check **Preview** in the Neon integration settings.
2. Delete the project-level Preview `DATABASE_URL` env var in Vercel.
3. No code change needed; `neon-preview-db.yml` can remain disabled or deleted.

---

## Cleanup script — preview-shared is already protected

The cleanup script (`neon-preview-cleanup.sh`) only considers branches whose name starts
with `"preview/"` (literal slash, line 22: `PREFIX="preview/"`). The name `preview-shared`
starts with `"preview-"`, not `"preview/"`, so the script unconditionally skips it.

A unit test (`tests/neon-preview-cleanup-guard.test.ts`) verifies this invariant.

---

## Tim's steps (owner instructions)

> **Tim sets all values. No tokens, passwords, or connection strings in chat.**

### Step 1 — Neon: create `preview-shared` branch

**Service:** Neon  
**Link:** https://console.neon.tech/app/projects/mute-queen-44138923/branches  
**Action:**
1. Click **New branch**.
2. Name: `preview-shared`, parent: `main`.
3. Click **Create branch**.
4. Open the new branch → click **Connect** → copy the **pooled** connection string
   (format: `postgresql://…`). Save it for step 3.

---

### Step 2 — Neon: disable per-preview branch creation

**Service:** Neon integration settings  
**Link:** https://console.neon.tech/app/projects/mute-queen-44138923/integrations
(verify on screen — exact path may differ)  
**Action:**
1. Find the Vercel integration row for the **neville** project.
2. Open its settings (⋮ → **Edit connection** or equivalent — verify on screen).
3. Under **"Create database branch for deployment"**, uncheck **Preview**.
4. Leave **Production** checked.
5. Save.

---

### Step 3 — Vercel: set shared preview `DATABASE_URL`

**Service:** Vercel project settings  
**Link:** https://vercel.com/dashboard → open **neville** project → **Settings** →
**Environment Variables** (verify on screen)  
**Variable name:** `DATABASE_URL`  
**Environment:** Preview (all branches — not branch-specific)  
**Value:** pooled connection string copied in step 1  
**Action:** Add variable → Save.

---

### Step 4 — GitHub: add secrets for the `needs-db` workflow

**Service:** GitHub repository secrets  
**Link:** https://github.com/timfong888/neville/settings/secrets/actions  
**Secrets to add:**

| Secret name | Where to get the value |
|---|---|
| `VERCEL_TOKEN` | Vercel → Account Settings → Tokens → **Create** (verify on screen) |
| `VERCEL_PROJECT_ID` | Vercel → neville project → Settings → General → **Project ID** (verify on screen) |

`NEON_API_KEY` is already present — verify it's listed, no action needed.

---

### Step 5 — after the orchestrator reviews and merges this PR

**Verification (non-`needs-db` PR):**
1. Push any change to a PR without `needs-db`.
2. Verify the Vercel preview deployment succeeds.
3. In the Neon console, confirm no new branch beyond `preview-shared` was created.

**Verification (`needs-db` PR):**
1. Add label `needs-db` to a PR.
2. Verify the `neon-preview-db.yml` workflow run creates `preview/<branch>` in Neon.
3. Verify the Vercel preview for that branch uses its own connection string.
4. Close the PR → verify the branch env var is removed from Vercel and `preview/<branch>`
   is deleted from Neon (by the existing cleanup workflow).
