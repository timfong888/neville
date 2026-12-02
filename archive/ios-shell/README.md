# archive/ios-shell — ARCHIVED (must not be built)

**Status:** Archived 2026-12-01. This directory must not be built for TestFlight or any other distribution.

## What it was

A legacy WebView shell (version 1.1.0, min iOS 15.1). It was the original Neville iOS client before the full native rewrite. The last builds from this directory were **builds 189 and 190** (version 1.1.0), which landed hidden under the 2.0.0 version train in TestFlight because TestFlight only shows the highest version.

## Why it is archived

The shipping app is `native/` (React Native / Expo Router, version 2.0.0, build 191+). The WebView shell is not the end goal and has been superseded. Keeping it compilable would risk accidental builds; archiving it here preserves the git history.

## The workflow (`neville-ios-testflight.yml`)

The `neville_dir` input no longer exists. The workflow hardcodes `native` as the only build target. There is no mechanism to build `ios-shell` from the TestFlight workflow.

## Canonical versioning process

See [`docs/specs/versioning.md`](../../docs/specs/versioning.md).
