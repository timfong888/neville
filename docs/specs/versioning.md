# Neville iOS Versioning Process

Canonical source: [GitHub issue #393](https://github.com/timfong888/neville/issues/393). Established 2026-12-01.

## Seven-Step Process

### 1. One shipping app: `native/`

`native/` is the only iOS app built for TestFlight. Its `app.json` `version` field is the single source of truth for the version number (currently `2.0.0`).

`ios-shell/` is **archived** at `archive/ios-shell/` (a WebView shell, version 1.1.0, min iOS 15.1). It must not be built. See [`archive/ios-shell/README.md`](../../archive/ios-shell/README.md).

### 2. Build numbers from EAS remote auto-increment

Build numbers come from EAS remote auto-increment (`eas.json` → `cli.appVersionSource: "remote"`), one sequence across the app. Build numbers are never reused or set by hand.

### 3. Workflow hardcodes `native`

The `neville-ios-testflight.yml` workflow in `timfong888/would-you-rather` hardcodes `native` as the build target. There is no `neville_dir` input — building the archived `ios-shell` is not possible through the workflow.

### 4. Version preflight before any build

Before the EAS build step, a preflight reads the highest existing App Store Connect pre-release version for the app (bundle id `pckg.neville`, ASC app `6740147041`). If the version being built is **lower** than the highest existing version, the run fails immediately with:

```
this build would be hidden under an older version train: building X.Y.Z but A.B.C already exists in TestFlight
```

This prevents builds from landing silently under a hidden version train (the root cause of builds 189 and 190 being invisible).

### 5. Summary and run name format

Every build job summary and workflow run name prints:

```
Neville <version> (<build>) from native at <sha7>
```

Example: `Neville 2.0.0 (191) from native at 5399b1d`

### 6. Every message names the build as "version (build)"

Every message to Tim that names a build says "version (build)", for example `2.0.0 (191)`, plus the git sha. The ledger row for any device test names it the same way.

### 7. Version bumps are product decisions

A version bump (e.g. `2.0.0 → 2.1.0`) is a product decision recorded on a GitHub issue. Patch builds only change the build number (EAS auto-increment). Never bump the version without explicit approval.

## Evidence

Builds 189 and 190 were built from `ios-shell/` (version 1.1.0) because the workflow's `neville_dir` input defaulted to `ios-shell`. TestFlight groups builds by version train and displays only the highest train; the 1.1.0 builds sat invisible under 2.0.0. Build 191 (native, 2.0.0, sha `5399b1d`) is the correct build.
