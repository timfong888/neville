# Story verification

Each covered User Story has a script, `verification/verify-<ticket-or-slug>.sh`, that runs the
story's tests. This follows the shared
[verification contract](https://github.com/timfong888/orchestrator/blob/main/docs/verification-contract.md);
`scripts/run-verifications.sh` is a copy of the orchestrator's runner.

```sh
npm ci && npm ci --prefix native
bash scripts/run-verifications.sh
```

The runner runs every script, and fails if any fails or if there are none. CI runs it in the
`verification` job. A script needs no credentials and no database server.

A feature with no script here is not covered by this job. When you add a User Story, add its script.

## Story scripts

| Script | Story |
| --- | --- |
| `verify-168.sh` | Credits are granted once and charged once |
| `verify-938.sh` | Appearance is an expandable Settings section right after Pauses |
| `verify-633.sh` | Settings and Profile show the app version and build |
| `verify-645.sh` | Free library with no credits: the permission helper only, not playback |
| `verify-728.sh` | Rename a recording |
| `verify-watch-playback.sh` | The newest recording reaches the Apple Watch |
| `verify-939.sh` | Settings has no "Your choices are kept" paragraph |
| `verify-952.sh` | Record saves the recording once and returns Home with the Player on it, paused |

## Command inventory

The existing CI jobs still run whole suites. Story scripts run only their own files.

| Command | Checks | Story scripts |
| --- | --- | --- |
| `npm run test:unit` | Vitest `unit` project | `verify-645.sh` |
| `npm run test:integration` | Vitest `integration` project | `verify-168.sh` |
| `npm run test:acceptance` | Vitest `acceptance` project | `verify-728.sh` |
| `npm run test:native` | Vitest `native` project | `verify-728.sh`, `verify-watch-playback.sh` |
| `npm test --prefix native` | Jest, `native/src/__tests__/` | `verify-633.sh`, `verify-watch-playback.sh` |
| `node native/scripts/verify-watch-spike.mjs` | Watch app configuration | `verify-watch-playback.sh` |
| `npm run test` | unit, integration and acceptance together | covered by the three rows above |
| `npm run typecheck`, `npm run typecheck --prefix native` | Types | none: not tied to one story (`unit`, `native` jobs) |
| `npx expo export --platform web` | Web build of `native/` | none: not tied to one story (`native` job) |
| `npm run test:e2e` | Playwright on the web export | none yet: needs a build and a browser (`E2E (web)` workflow) |
| `node .github/scripts/osv-open-issues.test.mjs` | OSV issue script | none: not a product story (`osv-script` job) |
| `npm run eval:scripts`, `npm run eval:compare`, `npm run eval:audio`, `npm run eval:deepen`, `npm run eval:titles` | Model output quality | none: needs live credentials and is not deterministic |
| `tests/WatchPlaylistLoopTests.swift` | Watch playlist loop | none: needs a Swift compiler; no CI job runs it |
