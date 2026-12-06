# Architecture review — weekly outcomes 2026-12-02

Epic: [#446](https://github.com/timfong888/neville/issues/446).
PRD: [Google Doc "Neville", Weekly tab](https://docs.google.com/document/d/1fBH5TIdn_nzCYWX4KSIH9MoJWmm_X4_tYLbhw-mTyWc/edit?tab=t.zh6hrwi0z0gj).
Reviewed against: [`docs/specs/architecture.md`](https://github.com/timfong888/neville/blob/docs/weekly-2026-12-02-architecture/docs/specs/architecture.md), [`docs/specs/native-ios.md`](https://github.com/timfong888/neville/blob/docs/weekly-2026-12-02-architecture/docs/specs/native-ios.md), [`docs/specs/plan.md`](https://github.com/timfong888/neville/blob/docs/weekly-2026-12-02-architecture/docs/specs/plan.md), [`docs/specs/recording-screen.md`](https://github.com/timfong888/neville/blob/docs/weekly-2026-12-02-architecture/docs/specs/recording-screen.md), [`docs/specs/voice-library.md`](https://github.com/timfong888/neville/blob/docs/weekly-2026-12-02-architecture/docs/specs/voice-library.md), [`native-web.md`](https://github.com/timfong888/neville/blob/docs/weekly-2026-12-02-architecture/docs/specs/native-web.md).

---

## Ticket verdicts

### 1. [#384 — Offline playback](https://github.com/timfong888/neville/issues/384)

**Verdict: extends** (no schema change, no new service).

| Question | Answer |
|---|---|
| Where is audio stored on device? | [`native/src/seams/library.native.ts`](https://github.com/timfong888/neville/blob/docs/weekly-2026-12-02-architecture/native/src/seams/library.native.ts): `expo-file-system` documents folder (`Paths.document/library/`). One file per recording plus `library.json` index. Already on disk — not cache, so the OS does not evict it. |
| Cache rules | No separate cache layer. The library store **is** the offline store; recordings are written once at create time. Gap clips are generated on device; music tracks are bundled assets. No network-fetched audio to cache. |
| What still waits on the network? | PR [#385](https://github.com/timfong888/neville/pull/385) (commit `1818fe2`) already added an offline harness, `play_failed` log, and a missing-audio message. Remaining risk: `refreshCredits()` in [`native/src/creditsStore.ts`](https://github.com/timfong888/neville/blob/docs/weekly-2026-12-02-architecture/native/src/creditsStore.ts) calls the server on screen load — if the fetch blocks the UI before play starts, it gates playback. The fix is to make credit refresh fire-and-forget and never block the play path. |
| Web vs iOS | Web uses IndexedDB ([`native/src/seams/library.web.ts`](https://github.com/timfong888/neville/blob/docs/weekly-2026-12-02-architecture/native/src/seams/library.web.ts)); same `libraryCore` logic. Web offline is limited by browser storage quotas and requires a service worker for true offline (not in scope here). iOS is the target. |

**Architecture impact:** no new tables, no new services. The seam boundary (`library.native.ts` / `library.web.ts`) already exists. Work is fixing the play path so no network call sits between the user tapping Play and audio starting. Pure client change.

---

### 2. [#444 — Pricing: $2.99 first recording, then packs of 5](https://github.com/timfong888/neville/issues/444)

**Verdict: extends** the credit ledger; **revises** `config/credits.json` product definitions.

| Question | Answer |
|---|---|
| How it fits the credits ledger | The `credit_ledger` table ([`db/migrations/004_credit_ledger.sql`](https://github.com/timfong888/neville/blob/docs/weekly-2026-12-02-architecture/db/migrations/004_credit_ledger.sql)) already supports multiple products via `product_id` and `once_key`. The `starter` product (3 credits, non-consumable, `oncePerAccount: true`) needs its credits changed from 3 → 1 and its price from $2.99 for 3 to $2.99 for 1. A new `pack5` product replaces `pack10`. |
| `config/credits.json` changes | Current: `starter` (3 credits, non-consumable), `pack10` (10 credits, consumable). Proposed: `starter` (1 credit, non-consumable, $2.99), `pack5` (5 credits, consumable, $9.99). The `once_key` constraint (`credit_ledger_once_unique`) already enforces one starter per account. |
| Stripe on web | **Not built.** [`lib/architecture.ts`](https://github.com/timfong888/neville/blob/docs/weekly-2026-12-02-architecture/lib/architecture.ts) has display text only; no Stripe integration exists in code. Web payments are Phase 3 (`native-ios.md`). This ticket should not add Stripe. |
| Apple in-app purchase on iPhone | RevenueCat integration exists: [`native/src/paywall/revenueCatStub.ts`](https://github.com/timfong888/neville/blob/docs/weekly-2026-12-02-architecture/native/src/paywall/revenueCatStub.ts), [`native/src/paywall/PaywallSheet.tsx`](https://github.com/timfong888/neville/blob/docs/weekly-2026-12-02-architecture/native/src/paywall/PaywallSheet.tsx). The app calls `Purchases.logIn(id)` after sign-in. The webhook (`POST /api/revenuecat/webhook`) handles `NON_RENEWING_PURCHASE` and `INITIAL_PURCHASE`. Changing product SKUs requires matching updates in **App Store Connect** and **RevenueCat dashboard** — not just code. |
| Entitlement checks | Credits are checked server-side in [`lib/credits.ts`](https://github.com/timfong888/neville/blob/docs/weekly-2026-12-02-architecture/lib/credits.ts) and [`lib/server/paywall.ts`](https://github.com/timfong888/neville/blob/docs/weekly-2026-12-02-architecture/lib/server/paywall.ts). `PAYWALL_ENABLED` (default off) gates the entire flow. Balance = `sum(delta)` from `credit_ledger`. No entitlement table; all entitlement logic is credit-based. |
| Idempotent purchase events | `source_id` column with a unique constraint ensures a RevenueCat event is processed at most once. `once_key` ensures starter is granted once per account. Both already work. |

**Architecture impact:** no new tables. One config change (`credits.json`), one App Store Connect change, one RevenueCat dashboard change. The `pack_label` function in `PaywallSheet.tsx` needs a `pack5` case. No schema migration needed — existing columns handle the new products.

**Risk: the ambiguous "$9.99 each" price.** See Decisions below.

---

### 3. [#445 — Edit-count metric](https://github.com/timfong888/neville/issues/445)

**Verdict: extends** (new client-side event, new display element).

| Question | Answer |
|---|---|
| Event id | Deterministic: `edit:{renditionId}:{editNumber}` — idempotent, same edit same id. The edit flow is in [`native/app/(tabs)/library/[id].tsx`](https://github.com/timfong888/neville/blob/main/native/app/(tabs)/library/%5Bid%5D.tsx) (inline edit panel; it sits in the Library tab stack). |
| Storage | **No analytics infrastructure exists in `native/`.** No PostHog, no telemetry module, no tracking files. The event needs a destination. Options: (a) PostHog SDK — adds a new dependency and a new service; (b) a simple counter column on the `rendition` table — a schema migration; (c) log line counted from the server. |
| Where the graph lives | For Tim's admin view: either PostHog (new vendor) or a query on the server's `/admin/usage` page (exists in Next). |
| Display on new recording | The create flow ([`native/app/(tabs)/create.tsx`](https://github.com/timfong888/neville/blob/docs/weekly-2026-12-02-architecture/native/app/(tabs)/create.tsx)) would show the user's total edit count, fetched from whatever stores it. |

**Architecture impact:** this is the only ticket that may introduce a **new external service** (PostHog) or a **new migration** (counter column). Either path is small, but the choice should be explicit.

**Recommendation:** add an `edit_count` integer column to `rendition` (a one-column migration), increment it on each edit server-side, and chart it on `/admin/usage`. Avoids a new vendor. PostHog can come later when broader analytics are needed.

---

### 4. [#441 — Onboarding copy](https://github.com/timfong888/neville/issues/441)

**Verdict: no architecture change.**

No onboarding or walkthrough files exist in `native/`. The PRD mentions a four-step walkthrough (PR #21), but it was part of the old DOM screens, which are being replaced. The new native onboarding is a **new screen** in `native/app/`, but it is a pure UI addition — no new API endpoints, no schema change, no new services. Text lives in the component or a local JSON file.

**Architecture impact:** none. Pure frontend content.

---

### 5. [#442 — Onboarding graphics](https://github.com/timfong888/neville/issues/442)

**Verdict: no architecture change.**

Static images bundled into the app or loaded from Vercel Blob. No new services, no schema change. The images must be optimised for the app bundle size (recommend Blob with a build-time download, not bundled PNGs).

**Architecture impact:** none.

---

### 6. [#443 — UI/UX passes](https://github.com/timfong888/neville/issues/443)

**Verdict: no architecture change.**

Design-driven changes to existing components. May touch theme tokens in [`native/src/theme.ts`](https://github.com/timfong888/neville/blob/docs/weekly-2026-12-02-architecture/native/src/theme.ts) (colors, spacing, type scale). No new routes, no API changes, no schema changes.

**Architecture impact:** none, unless a pass recommends a new navigation pattern (e.g., bottom sheet library). Flag if that happens.

---

## Summary table

| # | Ticket | Verdict | Reason |
|---|---|---|---|
| 1 | [#384](https://github.com/timfong888/neville/issues/384) Offline playback | **Extends** | Fix play path to never block on network; no new tables or services |
| 2 | [#444](https://github.com/timfong888/neville/issues/444) Pricing | **Extends / revises config** | New product SKUs in `credits.json`, App Store Connect, RevenueCat; no schema migration |
| 3 | [#445](https://github.com/timfong888/neville/issues/445) Edit-count metric | **Extends** | New event + display; needs a storage decision (migration or new vendor) |
| 4 | [#441](https://github.com/timfong888/neville/issues/441) Onboarding copy | **No change** | Pure UI content |
| 5 | [#442](https://github.com/timfong888/neville/issues/442) Onboarding graphics | **No change** | Static assets |
| 6 | [#443](https://github.com/timfong888/neville/issues/443) UI/UX passes | **No change** | Theme/component adjustments |

---

## New risks

1. **Pricing ambiguity blocks the highest-risk ticket.** "#444 $9.99 each" can mean $9.99/pack or $9.99/recording. Building the wrong one wastes an App Store review cycle.
2. **No analytics infrastructure.** #445 is the first ticket that needs event tracking. Adding PostHog is a new vendor, a new bill, and a privacy-policy update. Deferring it (use a DB column) is simpler but limits future telemetry.
3. **Starter product redefinition.** Changing `starter` from 3 credits to 1 credit affects any existing sandbox testers who already purchased it. The `once_key` constraint means they cannot buy it again. If those accounts matter, a migration must handle them.
4. **Web payments gap.** #444 defines pricing but Stripe is not built. Web users who see the price have no way to pay. Ensure `PAYWALL_ENABLED` stays off on web, or the paywall sheet shows "Available on iPhone" on web.
5. **Credit refresh blocking play.** If `refreshCredits()` runs on library screen mount and the network is slow, it could delay the play button. This intersects #384 (offline) and #444 (paywall).

---

## Conflicts with current design

- **`starter` product identity.** The current `starter` is 3 credits. The proposed `starter` is 1 credit. If both use the same `product_id` and `once_key`, existing test accounts see no change but new accounts get fewer credits. If renamed, the `once_key` constraint needs care. **Recommendation:** keep `product_id = "starter"` but change `credits` to 1 in `credits.json`. Existing purchases already granted 3; new ones grant 1. The ledger is additive, so this is safe — it only affects future purchases.
- **`pack10` → `pack5` rename.** `pack10` is a consumable with no uniqueness constraint. Replacing it with `pack5` in `credits.json` and RevenueCat is clean — no migration needed, since `pack10` rows in the ledger keep their `product_id` as historical records.

---

## Build order (with dependencies)

```
Phase 1 — no dependencies, parallelisable
├── #441 Onboarding copy           (no arch change, no code deps)
├── #443 UI/UX passes              (no arch change, independent)
└── #384 Offline playback          (client only, PR #385 is base)

Phase 2 — depends on #441
└── #442 Onboarding graphics       (needs final copy to know which benefits to illustrate)

Phase 3 — depends on Tim's pricing answer
└── #444 Pricing                   (config + App Store Connect + RevenueCat; Tim merges)

Phase 4 — can start in Phase 1 but display depends on #444
└── #445 Edit-count metric         (event + storage; display on new recording ties to create flow)
```

**Critical path:** #444 (pricing) is blocked on Tim's answer to the ambiguity question. Everything else can start immediately.

**Recommended parallel lanes:**
- **Lane A:** #384 (offline) → #445 (edit metric) — both touch the native play/create paths.
- **Lane B:** #441 (copy) → #442 (graphics) — sequential, copy-first.
- **Lane C:** #443 (UI/UX passes) — independent, can run any time.
- **Lane D:** #444 (pricing) — blocked on decision, then one PR held for Tim.

---

## Decisions for Tim

| # | Question | Options | Recommendation |
|---|---|---|---|
| 1 | "$9.99 each" means what? | **(a)** $9.99 per pack of 5 (~$2/recording) **(b)** $9.99 per recording in a pack of 5 ($49.95 total) | **(a)** — $2/recording after a $2.99 trial is a natural step-up; $9.99/recording is 3× the trial price |
| 2 | Does the $2.99 first recording count as one of the five in the pack? | **(a)** Yes, it is the first of 5 **(b)** No, it is a separate trial; packs are additional | **(b)** — cleaner mental model: "try one, then buy packs" |
| 3 | Where should edit-count data live? | **(a)** PostHog (new vendor, richer analytics) **(b)** `rendition.edit_count` column + `/admin/usage` chart (no new vendor) | **(b)** for now — avoids a new vendor; PostHog can come when broader analytics are needed |
