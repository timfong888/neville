# Neville

Voice manifestation app. This repo holds the architecture spec and a clickable prototype.

- Spec: [docs/specs/architecture.md](docs/specs/architecture.md)
- PRD coverage: [docs/specs/prd-coverage.md](docs/specs/prd-coverage.md)
- App: `npm install && npm run dev`, then open:
  - `/` — type a wish; the app writes a short affirmation and records it in your chosen voice.
  - `/library` — manifestations you saved with **Save** on the player; open one to edit its title and script.
  - `/playlists` — named, ordered playlists that play back to back; "Play all" plays the whole library.
  - `/account` — create a free account with Google, move device work into it, sign out, delete the account.
  - `/settings` — choose a voice. The choice is kept on the device; no account.
  - `/voices` — voice bake-off: one script, several OpenRouter voices, price per clip.

## Sinatra session tracing

With `BRAINTRUST_API_KEY` set, new Sinatra sandboxes for this repository install
checksum-verified `bt` 0.37.0 and `@braintrust/pi-extension` 2.5.0 before the agent
starts. Sessions go to `Fong888` / `coding-agents`, tagged `sinatra` and `neville`.
Traces contain prompts, tool inputs/outputs and file contents, including anything
printed by tools: do not print secrets. Credentials stay in the task environment,
not in the tracing settings. Without the key, setup does nothing; setup failures
only warn and never block the task.

The trusted `BT_TRACE_INVOCATION_SETTINGS` supplied by `.sinatrarc.json` defaults
to disabled, preventing fallback to persistent or checkout tracing settings.
Setup replaces the installed package's discovered entry with a trusted guard.
On every agent launch, before loading capture code, it checks for a nonempty
`BRAINTRUST_API_KEY`. Without it (including an empty or whitespace-only value),
no capture callbacks are registered and no events reach the daemon or its journal,
even in a retained sandbox. With it, the guard supplies the fixed invocation route
and an empty `span_plugins` list before initializing the pinned extension.
A checkout cannot enable JavaScript span plugins or redirect traces through its
tracing settings. Do not replace this with globally enabled persistent tracing.

Before upstream initialization, the guard checks the working directory and Git
root's `.braintrust.json`, plus their legacy `.pi/braintrust.json` and
`.omp/braintrust.json`. Symlinks, files larger than 65,536 bytes (64 KiB), and
non-regular files are replaced with an empty regular configuration without
reading their contents. If replacement fails, or a legacy parent is not a real
directory, tracing stays off for that run and warns; directories are never
recursively deleted. Files at or below the limit are left untouched.
Setup also applies an idempotent patch to the pinned extension so invocation
settings take effect before any persistent/project configuration read. This
avoids reopening a path after the check and bypasses legacy/global config reads.

After running setup, run the offline regression harness with
`node scripts/test-sinatra-braintrust.mjs`. It exercises the actual discovered
entry against hostile checkout settings with present, absent, empty and whitespace
keys, using synthetic values and a local daemon-protocol fixture, not external
services. It includes `/dev/zero` symlinks, oversized and exactly-at-limit files,
FIFOs, directories and unsafe legacy parents; each subprocess has a deadline.

The `pre_clone` hook applies only when Sinatra knows the repository before
creating the sandbox. Retained sandboxes are not retroactively updated; tasks
that select this repository later need setup before their next agent launch.
`post_clone` is only a setup hint, not an automatic startup hook. See
[Sinatra sandbox setup](https://docs.sinatra.dev/docs/configuration/sandboxes#setup).
After setup has installed the guard, removing the key and restarting the agent
stops capture as well as uploads. Restart the tracing daemon too to clear
credentials already held in memory; existing traces and journals are not deleted.

The hook fetches `scripts/sinatra-braintrust.sh` from `main` and verifies its
pinned checksum before execution. When changing that script, update the checksum
in `.sinatrarc.json` too. Until both land on `main`, fresh sandboxes warn and skip
setup rather than execute a mismatched script.

## Voices on offer

`config/voices.json` holds the list people can choose from and the default.
Edit it to change what is offered; no code change is needed.

- `enabled: false` hides a voice and stops it being accepted. A device that had
  chosen it falls back to the default.
- `default` must be the `id` of an enabled voice.
- `sample` is a pre-made clip under `public/`, so listening costs nothing.
- Do not reuse an `id` for a different voice: devices remember the id.

- `tier` is `free`, `cheap`, `low`, `mid` or `premium`, by price.

- `generate: true` lets new audio be recorded in that voice. `false` means
  sample only: it can be heard in Settings but not chosen. Keep `generate` for
  cheap voices; every visitor can pick any voice that has it.

A mistake in the file fails the build, so it cannot reach the live site.

## Delivery: pace and tone

Settings has a Pace (Slow, Very slow) and a Tone (Calm, Soft, Sleep). Defaults are
Slow and Calm. The presets, with the numbers behind them, live in `lib/delivery.ts`;
the browser sends only the two ids and the server turns them into speech settings.

- **Script:** the prompt asks for 10 to 12 short present-tense lines, a repeated
  refrain, no exclamation marks, no sales words. The tone adds a one-line "feel".
- **Speed:** sent to the model as `speed`. A model that refuses it is asked again
  without it; `X-Speed-Applied` on the response says which happened.
- **Pauses:** voices that return raw PCM (HeyGen, Gemini) are recorded one line at
  a time and joined with silence (1.5 s Slow, 2.6 s Very slow, longer for Soft and
  Sleep). If the file would be too big for a response, the pauses shrink first.
  Other voices get one request with a blank line between sentences.
- **Style instruction:** sent to Gemini voices, which take one.

`node scripts/record-samples.mjs` records before/after clips into
`public/delivery-samples/` (needs the key, ffmpeg and a running dev server).

## Tests

Tests come in three levels. CI runs one job for each, named `unit`,
`integration` and `acceptance`, so a red check names the failing layer.

| Command | Level | Needs |
| --- | --- | --- |
| `npm run test:unit` | Pure functions. No network, no database server. | Nothing |
| `npm run test:integration` | One real boundary: Postgres. Today all four files run on in-process PGlite. A test that needs a real server must skip without `DATABASE_URL`; the first one arrives with #182. | Nothing today. A server test needs `DATABASE_URL`, after `npm run migrate` |
| `npm run test:acceptance` | One test per story criterion, named `AT-<ticket>-<n>`. | Nothing yet |

`npm test` runs all three. A file's level comes from its name: `*Db.test.ts`,
`*-db.test.ts`, `*concurrency*.test.ts` and `tests/integration/` are integration;
`AT-*.test.ts` and `tests/acceptance/` are acceptance; the rest are unit (see
`vitest.config.ts`).

`npm run test:native` runs the tests of `native/` code (`tests/native*.test.ts`,
`tests/webAudioSeam.test.ts`). It installs `native/` first, because they need the
Expo modules. CI runs them, with `npm run typecheck --prefix native`, in a
`native` job on PRs that touch native code. `npm run typecheck` checks the web types.

To run the server tests locally:

```
docker run --rm -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres postgres:16
export DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres
npm run migrate && npm run test:integration
```

## Paid calls and what bounds them

`POST /api/manifest` is the app's one paid path, and it runs on the live site.
It writes the script with a cheap text model and records it, both through
`OPENROUTER_API_KEY`. Nothing is stored. A typical request costs about half a
cent; the dearest voice allowed about one cent.

Limits are in `config/limits.json`:

- **Hard cap: `spendCeilingUsd`.** Before every recording the server asks
  OpenRouter for the key's total usage and refuses once it reaches this number.
  OpenRouter keeps the count, so it holds across every server instance. If the
  usage cannot be read, nothing is recorded. This is the only server-side guard
  that bounds spend.
- **Daily caps: `perIpPerDay`, `globalPerDay`.** Counted in Upstash Redis when
  it is connected (Vercel Marketplace, Storage, Upstash for Redis; it sets
  `UPSTASH_REDIS_REST_URL`/`_TOKEN` or `KV_REST_API_URL`/`_TOKEN`, and both
  pairs are read). Then every server instance shares one count, it survives
  restarts, and a visitor cannot get extra recordings by landing on another
  instance. Both limits are checked before anything is counted, in one Redis script,
  so a refused request changes no count and one visitor's retries cannot use
  up other visitors' share of the day. A visitor (or day) already known to
  be full is refused for a minute from memory, without a Redis call. If
  Redis cannot be reached, recording is refused (fail closed), like the spend
  ceiling. Visitor addresses are stored only as an HMAC
  keyed by a server secret (`LIMITS_SALT` if set, otherwise derived from the
  OpenRouter key) and the day, and keys expire after two days. Without the variables
  (local dev, tests) the counters fall back to memory, one copy per instance.
  The two free creations before the sign-up prompt are softer: that count is
  in the browser's own storage. No bot check yet.
- `maxWantChars`, `maxScriptChars` — input and script length. Scripts are scenes of about 90 to 120 words (#170). `maxScriptChars` is set so the recording fits the 4 MB response limit at the slow paces (`npm run eval:audio` measures it), `scriptMinLines` and `scriptMinWords` the floor below which a reply is asked for again.
- `scriptModels`, `scriptReasoningEffort`, `scriptMaxTokens` — the models that write scripts, best first (a 429, a 5xx or a timeout hands over to the next), the reasoning effort sent to them, and the reply limit. `scriptTimeoutMs` is the whole script budget and `scriptTryTimeoutMs` the share one model gets. `vetModels` are the cheap models that check a script a listener edits (they do not write scripts).
  `npm run eval:compare` runs the same wishes through the old and the new setup and writes `evals/scripts-compare.snapshot.md`; it costs a few cents.
- `generationEnabled` — `false` switches recording off. Setting the environment
  variable `SPEECH_ENABLED=false` does the same without a code change.

Beyond these, the key's own limit and the account balance at OpenRouter apply.
When a new recording is refused or fails, the page shows a retry without script
lines or built-in device-voice playback. Existing saved recordings are unchanged.

## Usage ledger, kill switch and budget alerts

- **Ledger.** Every paid call, with the one gap noted below, (`/api/manifest` script and speech, `/api/rerecord`
  vet and speech) is recorded: route, kind, model, characters, estimated cost.
  Each entry is one `[ledger]` JSON line in the runtime log (Vercel, project,
  Logs), which is the durable record. The last 500 are also kept in memory per
  server instance for the admin page. `lib/server/ledger.ts` has a
  `LedgerStore` interface so a database table can replace the memory store
  later without touching the routes. Speech cost is an estimate from
  OpenRouter's per-character price; voices priced by token show "—".
- **Alerts.** Each time the server reads the key's usage (before every paid
  request) it checks it against `spendCeilingUsd`. At 50%, 80% and 100% it
  logs `[budget-alert]` and, if `ALERT_WEBHOOK_URL` is set, POSTs
  `{text, content, level, usage, ceiling}` there (a Slack or Discord incoming
  webhook works as is). No email service is connected. Each server instance
  alerts a level once, so the same level can arrive more than once; a webhook
  that fails is logged and not retried.
- **Failed recordings** are recorded too (`ok: false`, unpriced), since a long
  script can be billed in part before it fails; the admin page marks them.
  A script check that answers with nothing usable is recorded as well.
  Script-writing calls are recorded unpriced (fractions of a cent). Known gap:
  a script-writing reply that arrives but is unusable is not recorded yet.
  The listener can retry and the reserved credit is returned. The ceiling and alerts are not
  affected: they use OpenRouter's own usage counter.
- **Admin page.** Set `ADMIN_TOKEN` in Vercel, open `/admin/usage` and enter
  it once (a 12-hour httpOnly cookie holds a signed session whose expiry the
  server checks; the token never goes in a URL or the cookie): a banner at 50/80/100%, kill-switch state and recent ledger rows.
  Without `ADMIN_TOKEN` the page is a 404. Use a long random token (32+
  characters, e.g. `openssl rand -base64 32`); after 10 wrong tries a visitor
  is refused for 15 minutes. That throttle is best effort: it is counted in
  memory per server instance (durable once a shared store such as Upstash is
  added, issue #8), and it identifies the visitor by `x-real-ip` /
  `x-forwarded-for`, which only Vercel's own edge sets reliably; behind any
  other proxy those headers can be forged. Changing the token signs every session out.
- **Kill switch.** `SPEECH_ENABLED=false` (Vercel env, then redeploy: about a
  minute) or `generationEnabled: false` in `config/limits.json`. For an
  instant stop, disable the key at openrouter.ai: recording refuses whenever
  usage cannot be read.

`POST /api/speak` (the bake-off) stays off in production. `GET /api/status`
reports whether the key is present; on previews also its budget. It never
returns the key.

## Accounts

Off until every variable below is set; until then saved work stays in the
browser and `/account` says what is missing (variable names only, never
values, and not on production).

| Variable | Where it comes from |
|---|---|
| `ACCOUNTS_ENABLED` | set to `true` |
| `DATABASE_URL` | Neon, added from the Vercel Marketplace |
| `BLOB_READ_WRITE_TOKEN` | a **private** Vercel Blob store connected to the project |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth Web client. Authorized redirect URIs: `https://getneville.vercel.app/api/auth/callback/google` and `https://neville-delta.vercel.app/api/auth/callback/google` (plus a preview branch URL if you test sign-in there); JavaScript origins: the same two hosts |
| `BETTER_AUTH_SECRET` | 32+ random characters |
| `BETTER_AUTH_URL` | optional; production defaults to `https://getneville.vercel.app`, previews to their branch URL. `https://neville-delta.vercel.app` stays a trusted origin |
| `APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` | optional: Sign in with Apple appears (Services ID return URLs: `https://getneville.vercel.app/api/auth/callback/apple` and `https://neville-delta.vercel.app/api/auth/callback/apple`; domains: `getneville.vercel.app`, `neville-delta.vercel.app`) when all four are set and the key parses. A key that does not parse switches only Apple off (one log line names the variable); Google keeps working. The Services ID, the 10-character Team ID, the key's Key ID, and the full contents of its `.p8` file. The app signs Apple's client secret from the key itself, so nothing expires by hand. |
| `APPLE_APP_BUNDLE_ID` | optional, for the future iOS app: also accept Apple ID tokens issued to this bundle id (the Services ID stays accepted) |

## Credits and the paywall (#168)

Off until `PAYWALL_ENABLED=true`. Then `/api/manifest` needs sign-in and spends one credit per
recording; the IP, daily and spend-ceiling guards above run first, then the sign-in check. A signed-out request therefore uses up a network slot, as an anonymous one does today. Credits live in
Postgres (`credit_ledger`, migration 004; balance is the sum of `delta`). Packs, the free
allowance and "sign-in required" are in `config/credits.json`. Prices are set in App Store
Connect, not here. Environment variables (names only):

| Variable | Purpose |
|---|---|
| `PAYWALL_ENABLED` | `true` turns the paywall on. Anything else, or unset, leaves recording as it was. |
| `UNLIMITED_USER_EMAILS` | comma list of tester emails that skip the spend. Matched against the signed-in account's own verified email on the server; each recording still writes a `tester` row. |
| `UNLIMITED_USER_IDS` | second list, of Better Auth user ids, for accounts whose email is not usable (Sign in with Apple can return a private-relay address). Matched against the session's user id; same `tester` rows. |
| `REVENUECAT_ACCEPT_SANDBOX` | `true` lets SANDBOX purchases (TestFlight tests) add credits. Off by default: sandbox purchases are free, so on a live paywall they would mint real credits. Turn it on for the sandbox test, off after. |
| `REVENUECAT_WEBHOOK_AUTH` | the exact `Authorization` header value RevenueCat sends to `POST /api/revenuecat/webhook`. Unset: the webhook refuses every call. |

- `GET /api/credits` (signed in): `{ balance, unlimited, paywallEnabled, signInRequired, packs }`. `first_recording` is listed only until it has been bought. The free credit is given the first time an account is seen here or spends.
- **Cost per action:** `costs` in `config/credits.json` (`manifest` 1, `rerecord` 1, Tim 2026-11-26: re-record costs a credit). Change a number to change the price; no code change. Every spend, refund and tester row records `route` and `action`, so real cost per action can be compared later (#181).
- `POST /api/rerecord` follows the same rules as `/api/manifest`: sign-in, `402 no_credits`, tester skip, refund when no recording is made.
- `POST /api/manifest` with the paywall on: `401 {code:"sign_in_required"}` signed out; `402 {code:"no_credits", balance}` at zero; `X-Credits-Left` on success. A recording that fails after the credit was taken gives it back: the refund is keyed to the spend, so it is retried (3 tries) and can never happen twice; if every try fails the log line `[credits] refund failed` carries the spend id.
- **Retries:** every paid request carries an `X-Attempt-Id`, and the spend is keyed to it, so a retry is never charged. A retry of an id the account already used is answered from the ledger before any guard counts it (`priorAttempt()` in `lib/server/paywall.ts`): a finished Deepen whose recording was stored gets the same answer again (the same JSON and headers, while the file is still waiting to be saved); otherwise `409` with `attempt_fulfilled_no_replay` (delivered, nothing left to send again), `attempt_refunded` (the first try failed and the credit is back) or `attempt_already_used` (still running). If a fulfil and the deadline's refund both land, the refund wins: the credit is back, so nothing is replayed.
- **Deadline:** with the paywall on, a paid route that has not finished by `deadlineMs` (50 s; the routes' `maxDuration` is 60) answers `504 {code:"timeout"}` and refunds. `creditReturned` is true only once the refund was written, false when nothing was charged or the refund failed, and left out while the credit is still being taken. No paid call (script, vet, voice) starts after the deadline, and a timed-out spend is never marked fulfilled. A function killed outright is caught by `reconcileUnfulfilledSpends()` in `lib/server/creditsDb.ts`: it refunds spends older than 120 s that were never marked `fulfilled_at` (set just before a recording is returned) and have no `refund:<id>` row. It heals an account on its own: `GET /api/credits` and every charge on the paid routes first run it for the calling account only, so a credit lost to a killed function comes back the next time that user opens the app or tries to record (keyed and idempotent, one indexed query). The all-accounts form is not scheduled anywhere; run it from a job or by hand if a sweep is wanted.
- **Sandbox cap:** `sandboxGrantCap` in `config/credits.json` (100 credits in total per account) limits what SANDBOX purchases can add, even with `REVENUECAT_ACCEPT_SANDBOX=true`. A capped event answers 200 with `status: sandbox_capped`. Production grants are never capped.
- `POST /api/revenuecat/webhook`: handles `NON_RENEWING_PURCHASE` and `INITIAL_PURCHASE` for product ids `first_recording` and `pack5`. The store transaction id (the event id when there is none) is the idempotency key, so a repeat or a restore answers 200 and adds nothing. SANDBOX events are ignored (200) unless `REVENUECAT_ACCEPT_SANDBOX=true`. Sandbox and production purchases are owned separately: a sandbox `first_recording` (a TestFlight test) never stops the real `first_recording` from granting, and `/api/credits` hides `first_recording` only after a real one. Sandbox credits are spendable like any others. A purchase whose user is not an account yet answers 503 (RevenueCat retries; one log line per event id). `first_recording` is a non-consumable in the store (one purchase per Apple ID); `pack5` is a consumable.
- **Id mapping:** RevenueCat's app user id must be our account id (`"user".id`). On iOS the app calls `Purchases.logIn(<that id>)` after sign-in and `logOut` on sign-out (`native/app/_layout.tsx`), and the purchase client (`native/src/paywall/purchaseClient.native.ts`, the RevenueCat SDK) checks that id again before every buy or restore, so it never buys while anonymous or as a previous user of the device. The build carries the public key in `EXPO_PUBLIC_RC_IOS_KEY`; `eas-build-pre-install` (`native/scripts/check-rc-keys.mjs`) fails a production or testing build without a real `appl_` key. After a purchase the app polls `GET /api/credits` until the webhook has added the credits. **Web:** the paywall lists the packs, but buying says it is iOS-only for now; RevenueCat Web Billing is not built (#93). `npm run rc:sync` (`scripts/rc-sync.mjs`) creates the RevenueCat products, offering and packages from `config/credits.json`.
- Concurrency: `tests/credits-concurrency.test.ts` runs the spend and grant races on separate real connections when `DATABASE_URL` is set (a throwaway Neon branch with migration 004 applied, never production). It must pass there before `PAYWALL_ENABLED` goes on.
- Roll back migration 004 by hand with `db/rollback/004_credit_ledger.down.sql`.

Schema: `db/migrations/*.sql`, applied in order by `scripts/migrate.mjs`. A
build applies them only when `MIGRATE_ON_BUILD=true`; `npm run migrate`
applies them by hand against `DATABASE_URL`. Each applied migration is recorded
with a SHA-256 of its file; if a migration that already ran is later edited, the
run stops before applying anything and the build fails. Never edit a migration
that has run: add a new one. Recordings are kept in private
Blob storage and only served through `/api/library/.../audio` to their owner.
Deleting an account deletes the user row, which cascades to every saved row,
then deletes the recordings.
