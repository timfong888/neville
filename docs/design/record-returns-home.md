# Record returns Home with the Player set (NEV-78)

Ticket: [#952](https://github.com/timfong888/neville/issues/952). Path: Gated. Plan only: no product code changed.
Line numbers are for `main` at `e5d5cc2`. Paths under `create/`, `library/` and `index.tsx` are in `native/app/(tabs)/`.

**Product rule:** Record on Review saves the recording once, then opens Home with the Player on it, paused.

## 1. Decisions to confirm

| # | Chosen | Alternative |
| --- | --- | --- |
| D1 | The charge stays where it is today. Create charges 1. Record charges 1 more only when the script, voice or delivery changed. | Tim's words can also mean "Record is what charges". That needs `/api/manifest` split into a script call and a voice call: a new server contract and a credit-timing change, which this ticket excludes. |
| D2 | "A failed save does not charge" means the save and its retry never add a charge. The earlier charge for making the audio stays. | Refund when the phone cannot save. This is a refund-policy change. |
| D3 | An old `neville://player/<id>` link opens Expo Router's "not found" page. No app code makes such a link. | Keep the 10-line redirect. The ticket says no dead route remains. |
| D4 | Re-Record on Edit Recording (NEV-89) still starts playing by itself on Home. | Make it land paused too: remove `native/src/rerecordSession.ts:122-137`. A separate story. |
| D5 | If the listener is on another tab when Record finishes, the app does not move them. They land on Home when they return to Create. Same as NEV-89. | Move them at once. |

What a listener loses with the old screen: hearing the recording before it is saved, "Undo re-record", and the voice name shown straight after Record.
If a fallback voice spoke after an edit, Home does not say so. The recording's page shows the voice.

## 2. What happens today

### Record

| Step | Where | What it does |
| --- | --- | --- |
| Create is tapped | `create/index.tsx:102`, `native/src/create/session.ts:155` | Calls `/api/manifest`. |
| Server charges | `app/api/manifest/route.ts:165`, `:195`, `:590`, `:605` | Takes a daily slot, charges 1, refunds if the voice fails, marks delivered. |
| Record, nothing changed | `create/script.tsx:196-199` | Opens `/create/recording`. **No save. No charge.** |
| Record, something changed | `create/script.tsx:209-211` | Calls `/api/rerecord` (charges 1 at `app/api/rerecord/route.ts:187`), keeps the audio in memory, opens `/create/recording`. **No save.** |
| Recording screen opens | `create/recording.tsx:207-217` | Plays by itself on a phone. |
| Save is tapped there | `create/recording.tsx:225-232`, `native/src/create/session.ts:479` | The first moment the recording is in the Library. |

So today Record does not save. A listener who leaves before tapping Save loses a paid recording.
Durable saving already exists for Deepen: `keepAndSave` in `native/src/create/saveRecovery.ts:114`. This plan reuses it.

### The "separate Player"

There are two routes. Neither is the Player on Home.

| Route | File | Reached from |
| --- | --- | --- |
| `/create/recording` | `create/recording.tsx` (511 lines) | `create/script.tsx:197` and `:211` only. Registered at `create/_layout.tsx:26`. |
| `/player/[id]` | `native/app/player/[id].tsx` (10 lines, redirects to `/library/:id`) | Nothing in the app. Registered at `native/app/_layout.tsx:86`. |

Only tests import either file. The website has one Create page and no separate Player, so it does not change.

## 3. Contract table

Assumes the paywall is on and the account is not a tester. "Unchanged" and "changed" compare the Review screen with the audio already made.
Charge, refund and slot are for the Record tap. Create has already charged 1 and taken 1 slot.

| Outcome | Charge | Refund | Quota slot | Saved recording | Listener message | Landing screen |
| --- | --- | --- | --- | --- | --- | --- |
| Success, unchanged | 0 | None | 0 | 1, the audio Create made | None | Home, Player on it, paused |
| Success, changed | 1 | None | 1 | 1, the new audio only | "Recording your edits…" while it runs | Home, Player on it, paused |
| Failed save, unchanged | 0 | None (D2) | 0 | 0 in the Library. The audio is kept on the phone, or in memory if the phone is full | "Could not save your recording. Try saving again. This does not use another recording." | Review, button reads "Try saving again" |
| Failed save, changed | 1, for the new audio | None (D2) | 1 | Same as above, new audio | Same as above | Same as above |
| Retry after a failed save | 0 | None | 0 | 1, never 2 | None on success, the same message on failure | Home on success, Review on failure |
| Leaves after a failed save | 0 | None | 0 | 1 after a retry from Home or the next launch. If the phone was full, only a retry before the app closes | Existing Home banner: "A paid recording could not be saved to your Library." | Where they went |
| Double tap, unchanged | 0 | None | 0 | 1 | None | Home, once |
| Double tap, changed | 1 | None | 1 | 1 | "Recording your edits…" | Home, once |
| Offline, unchanged | 0 | None | 0 | 1. Saving needs no network | None | Home, Player on it, paused |
| Offline, changed, request never arrives | 0 | None | 0 | 0. The first audio stays on Review | "The recording could not be made just now." with a code | Review, edits kept |
| Connection lost after the server finished, changed | 1, as today (risk R4) | None, as today | 1 | 0 | "The recording could not be made just now." with a code | Review, edits kept |
| Provider failure, unchanged | 0 | None | 0 | 1. Record calls no provider | None | Home, Player on it, paused |
| Provider failure, changed | 1 | 1, before the answer | 1, kept as today | 0. The first audio stays on Review | "The voice had a problem recording." If refused, the existing "can't be recorded" text | Review, edits kept |
| Provider timeout, changed | 1 | 1, before the answer | 1, kept once the voice has started | 0. The first audio stays on Review | "The recording took too long. Your recording balance was restored." | Review, edits kept |
| No recordings left, changed | 0 | None | 0, given back | 0. The first audio stays on Review | "You have no recordings left. Get more to keep going." | Review, edits kept |

Server code does not change. The charge, refund and slot cells for a changed Record are today's `/api/rerecord` behaviour.

## 4. Design

1. **Save.** `session.save()` calls `keepAndSave`. It makes one Library id per piece of audio (`made.recording`) and reuses it on every retry.
2. **Record.** `recordThis` takes the existing lock on both paths, re-records if needed, stops playback, then saves.
3. **Retry.** After a failed save the button calls the save only. It must not go through `needsRerecord` (R2). Editing the script or a chip brings Record back.
4. **Landing.** When `savedId` is set and nothing is running, Review renders a small `LandOnHome`. On focus it stops playback, selects the recording, calls `dismissTo("/create")`, then `navigate("/")`.
5. **Home.** The "last played" ref (`index.tsx:248-253`) becomes a small store, `homeSelection.ts`. Playing a recording sets it, and so does landing.

I built this as a throwaway and ran it on the web export, with one recording already playing. The code is not in this PR.

| Check | Unchanged | Changed |
| --- | --- | --- |
| Paid requests | 1 `manifest` | 1 `manifest`, 1 `rerecord` |
| After Record | `/`, Player on the new recording, no audio started | Same |
| Then Play | The new 3 s audio | The new 4 s audio |
| Then the Create tab | `/create`, not the old Review | Same |

## 5. PRs, in order

Each PR starts from `main` after the one before it merges. No stacking.
`rules.md` section 2 allows no partial PR for a story, so each row needs its own sub-issue of #952. The orchestrator opens them.

| PR | One concern | Files | Path |
| --- | --- | --- | --- |
| A | A paid recording is kept until the Library has it | 5 | Gated |
| B | Record lands on Home, paused | 11 | Gated |
| C | Delete `/player/[id]` | 8 | Standard |
| D | Delete `/create/recording` | 15 | Gated: it removes a paid caller |
| E | Delete the playback code only that screen used | 9 | Standard |
| F | Delete the voice sheet and leftover session code | 10 | Standard |

I estimate A and B at 400 lines or less each, tests included. The throwaway of both was 47 added and 14 removed lines without tests. The story is visible to Tim after B.

**D is over the cap: 15 files, about 1,500 lines, nearly all deleted.** Every file imports the screen, reads its source or names its route, so it cannot be split without leaving `main` red. It needs the orchestrator's yes.

### A. Keep the paid recording
- Change: `native/src/create/session.ts` (`save()`).
- Add: `tests/nativeAT952-keep-take.test.ts`.
- Update the fake Library so it reports the audio it was given: `tests/nativeCreate435-happyPath.test.ts`, `tests/nativeAT811-timing-persist.test.ts`, `tests/native675-paywall-line-starts-save.test.ts`. In the throwaway, only these 3 of the 24 test files that mention the session failed.

### B. Land on Home
- Change: `create/script.tsx`, `index.tsx`.
- Add: `native/src/create/LandOnHome.tsx`, `native/src/player/homeSelection.ts`.
- Add tests: `native/src/__tests__/AT-952-record.test.tsx`, `native/src/__tests__/AT-952-home-player.test.tsx`, `e2e/tests/acceptance-952-record-returns-home.spec.ts`.
- Update the four assertions that expect `/create/recording`: `ScriptNavigation.test.tsx:306,327`, `tests/nativeCreatePlatformRefusal.test.ts:145,163`.
- Add `verification/verify-952.sh` and its row in `docs/verification.md`.

### C. Delete `/player/[id]`
- Delete: `native/app/player/[id].tsx`. Change: `native/app/_layout.tsx:86`.
- Tests: `AT-329-4`, `AT-384`, `nativeHiddenTabRoutes`, `nativePlaybackWidget`.
- Docs: `native/README.md:25`, `docs/specs/recording-screen.md`.

### D. Delete `/create/recording`
- Delete: `create/recording.tsx`. Change: `create/_layout.tsx:26`.
- Delete tests of that screen: `RecordingRerecordAttemptId615`, `RecordingRerecordDoubleTap615`, `nativeAutoPlay801`, `nativeRecording554`.
- Remove only the cases about that screen: `nativeN516OtherCallers` (keep RT-5b), `nativeHiddenTabRoutes`, `AT-287-write-new-script-label`, `AT-329-4`, `AT-348-1`, `AT-538-title-fix` (538-3), `nativeBackgroundAudio` (line 268), `voiceSheet832` (832-4, 832-8), `nativePlaybackWidget`.

### E. Delete the playback code
- Delete: `native/src/create/playback.ts`, `native/src/create/pauseWatch.ts`. Change: `native/src/player/loop.ts` (`createGapName`).
- Delete tests: `nativeCreatePlaybackMusic596`, `nativeMusicCreateStopSinatra`. Trim: `nativeLoopBell`, `nativeMusic`.
- **Port, do not delete:** `nativeBackgroundAudio` and `nativeAT811-line-lag` check the shared audio seam (lock screen, load failure, line timing) through this code. Point them at `audio.open`, which Home uses.

### F. Delete the leftovers
- Delete: `native/src/ui/VoiceSheet.tsx`, `voiceSheet832.test.tsx`, `tests/native538-title-persistence.test.ts`, and `native/src/ui/darkTheme.ts` (only `nativeRecording554` imports it).
- Change: `native/src/create/session.ts` (`renameRecording`, `persistTitle`, the `savedId` branch of `updateMade`), `native/src/ui/PlayOptions.tsx` (`loop`), `lib/create.ts` (`LIBRARY_TAB_ROUTE`, `lineAt`).
- Tests: `tests/create.test.ts`, `nativeAT811-timing-persist`, `AT-538-title-fix` (538-4 and the export check).
- Keep `playlistLabel` and `rrButtonLabel`: `app/page.tsx` uses them.

I found the C and D lists by deleting each route and running the unit, acceptance, native and jest suites. `nativePlaybackWidget` still passes but lists both routes, so it is updated too.
`AT-329-2`, `AT-341-1` and `playerCurrentLine` name the old routes in comments only; C and D correct them if a line is wrong.
The E and F lists come from the type checker and a search for importers.

**Not in this story.** `/create/voice` also has no caller, and `/spike` is a developer page. Neither is the Player. They need their own ticket.

## 6. Tests

Each fails on `main` unless the table says otherwise.

| Done when | Test | Asserts | PR |
| --- | --- | --- | --- |
| Record saves and charges once | `AT-952-1a: Record on an unchanged script saves once and sends no paid request` | 1 save, 0 `rerecord`, 0 `manifest` | B |
| (same) | `AT-952-1b: Record after an edit sends one paid request and saves that audio` | 1 `rerecord`, then 1 save of the new bytes | B |
| (same) | `AT-952-1c: a double tap saves once` (unchanged, changed) | 1 save, at most 1 `rerecord`, 1 landing | B |
| (same) | `AT-952-1d: a second recording after a failed save is kept, not dropped` | Two pieces of audio get two ids and both reach the Library | A |
| Lands on Home, Player set, not playing | `AT-952-2a: Record lands on Home with playback stopped` | `stop`, `dismissTo("/create")`, `navigate("/")` in order; `play` never called | B |
| (same) | `AT-952-2b: Home shows the new recording even after another one was played` | Play r2, stop, select r1: the Player shows r1 | B |
| (same) | `AT-952-2c: a listener on another tab is not moved until they return` | No navigation while unfocused, one on focus | B |
| (same) | `AT-952-2d` (e2e, unchanged and changed) | URL `/`, new title in the Player, no audio element starts | B |
| Play starts it as normal | `AT-952-3a: Play starts the selected recording` (repeat off, all, one) | The job starts at the new recording's id | B |
| (same) | `AT-952-3b` (e2e) | After Play, the audio that starts has the new recording's length | B |
| Player screen and routes removed | `AT-952-4a: the app has no player route` | The route files under `native/app` do not include `player/[id]` | C |
| (same) | `AT-952-4b: the app has no recording route` | The route files do not include `create/recording`, and Create's stack does not register it | D |
| (same) | `AT-952-4c: the deleted modules are gone` | `playback`, `pauseWatch` and `VoiceSheet` do not exist; the type check passes | E, F |
| Failed save does not charge, shows a retry | `AT-952-5a: a failed save stays on Review and offers a retry` | The message and "Try saving again"; no navigation | B |
| (same) | `AT-952-5b: the retry never sends a paid request` (unchanged, changed, voice id the server replaced) | 0 further `rerecord` calls | B |
| (same) | `AT-952-5c: retrying saves one recording, not two` | Same id each time; the Library holds 1, the pending store 0 | A |
| (same) | `AT-952-5d: a failed save survives a restart` | The pending store holds it; `replayPendingSaves` puts it in the Library | A |
| No price, cap or credit-policy change | `AT-952-6: a failed save and its retry send no refund or credit request` | The only API calls are those in the contract table | B |

`AT-952-6` cannot fail first, because nothing should change. The reviewer also checks that this prints nothing on every PR:
`git diff --name-only origin/main...HEAD -- app/api config/credits.json config/limits.json lib/credits.ts lib/limits.ts lib/server db`

Existing tests keep covering the server side: `tests/credits-routes.test.ts` (one spend, refund on voice failure) and `tests/rerecord-route.test.ts`.

**iPhone check, for a device ticket after the build:** the web run does not prove the native back-swipe lock.
1. Play a recording, then create a new one and tap Record. Home opens on the new one, silent.
2. Tap Play. The new one plays.
3. Tap Create. The Create page opens, not the old script.

## 7. Risks

| # | Risk | Guard |
| --- | --- | --- |
| **R1** | **A paid recording is silently dropped.** `saveOnce` skips the write when the Library already holds that id (`saveRecovery.ts:98-102`). Suppose a save fails, the Home banner saves it later, and the listener then edits and records again. With one id per Review visit, the new paid audio is thrown away and reported as saved. I reproduced this with two saves under one id: both returned `ok`, and only the first was stored. | One id per piece of audio. `AT-952-1d`. |
| R2 | A retry charges again. If the server replaced the voice id, `needsRerecord` stays true after a paid re-record (`script.tsx:175-177`), so a Record-shaped retry pays twice. | The retry calls the save only. `AT-952-5b`. |
| R3 | Home shows the wrong recording. The "last played" ref beats the newest recording. I reproduced this: after playing r2 and stopping, Home stays on r2. | `homeSelection.ts`. `AT-952-2b`. |
| R4 | Already on `main`: each Record tap sends a new attempt id (`script.tsx:207`). If the answer is lost, tapping again pays again. Reusing the id is not enough, because `/api/rerecord` cannot resend finished audio. | Not in this story. Needs its own Gated ticket. |
| R5 | Already on `main`: Cancel or × on Review discards audio Create already charged for. | Not in this story. Needs its own ticket. |
| R6 | Saving restarts a playing playlist (`native/src/player/libraryChange.ts:20-23`). | Stop before the save and again on landing. `AT-952-2a`, `AT-952-2d`. |
| R7 | Navigation is refused while the screen is locked. `usePreventRemove` (`script.tsx:81`) blocks `dismissTo` during a save. | Land only after the save ends. `AT-952-2d` and the iPhone check. |

**First thing for the independent reviewer: R1**, then R2.

## 8. Other work

| Work | State | Effect | Order |
| --- | --- | --- | --- |
| NEV-60 part B, [#980](https://github.com/timfong888/neville/pull/980) | Merged | None. Review already has tone. | Done |
| NEV-60 part C ([split on #928](https://github.com/timfong888/neville/issues/928)) | Not built | It adds tone to the Recording screen and `VoiceSheet`, which D and F delete. | **NEV-78 first. Do not build C.** Review and Edit Recording already show tone. |
| NEV-70, [#960](https://github.com/timfong888/neville/pull/960) | Merged | None. B does not touch `Player.tsx`. | Done |
| NEV-80, [#963](https://github.com/timfong888/neville/pull/963) | Merged | None. B does not touch Home's layout. | Done |
| NEV-81, [#962](https://github.com/timfong888/neville/pull/962) | Merged | None. | Done |
| NEV-82, [#961](https://github.com/timfong888/neville/pull/961) | Merged | None. | Done |
| NEV-93, [#989](https://github.com/timfong888/neville/pull/989) | Merged | Helps: the paused Player already has its full height. | Done |
| NEV-73 1 of 3, [#971](https://github.com/timfong888/neville/pull/971) | Open | Same file as A (`session.ts`), different lines. Changes some limit messages. | #971 first |
| [#791](https://github.com/timfong888/neville/pull/791), [#864](https://github.com/timfong888/neville/pull/864) | Open, older | #791 edits `script.tsx` and `session.ts`; #864 edits `session.ts`. | NEV-78 first |
| [#813](https://github.com/timfong888/neville/pull/813) | Open, conflicts with `main` | Edits `create/recording.tsx`, `script.tsx` and `session.ts`. | NEV-78 first |

No other story should edit `create/script.tsx`, `session.ts` or Home's `index.tsx` while A and B are open.
