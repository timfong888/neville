# Recording Screen — Merged Design Spec

**Issue:** [#329 — Merge the recording detail and Player screens into one recording screen](https://github.com/timfong888/neville/issues/329)
**Branch:** `docs/328-recording-screen`
**Status:** Mockups ready, awaiting Tim's option pick before build ticket.

---

## 1. What this spec covers

Merging `native/app/library/[id].tsx` (recording detail) and `native/app/player/[id].tsx` (player) into one unified screen. The same screen is used for single-recording playback and for "Play all" playlist playback. No navigation happens when the user taps Play.

---

## 2. Routes and components — what changes

### Removed routes
| Route | File | Disposition |
|---|---|---|
| `/player/[id]` | `native/app/player/[id].tsx` | **Removed.** Functionality merged into `library/[id]`. An old `/player/:id` link opens the "not found" page (#952). |

### Modified route
| Route | File | Change |
|---|---|---|
| `/library/[id]` | `native/app/library/[id].tsx` | **Extended.** Gains inline playback controls, phrase box, session mode picker, sound options, and queue-strip for playlist context. |

### Web route (unchanged in this phase)
`app/library/[id]/page.tsx` is web-only. This spec covers the native app. The web screen is a separate build ticket.

### Component changes
| Component | Current location | Change |
|---|---|---|
| `PlayOptions` | `native/src/ui/PlayOptions.tsx` | Moved from Player into Sound accordion section |
| `PhraseBox` | `native/src/ui/PhraseBox.tsx` | Stays; shown when playing, hidden when idle |
| `NowPlayingBar` | `native/src/ui/NowPlayingBar.tsx` | Already returns null (#262). No change. |
| `VoiceSection` | `native/src/ui/VoiceSection.tsx` | Moved into Voice accordion section |
| Player session store | `native/src/player/sessionStore.ts` | Shared between both; no structural change |

---

## 3. Control inventory — where every control lands

| Control | Was on | Job | New home |
|---|---|---|---|
| Recording title (h1) | Player + Detail | Identity | Top of screen |
| Voice name | Player + Detail | Show voice | Subtitle / meta line |
| Saved date | Detail | Context | Subtitle / meta line |
| Progress bar | Player (implicit) | Playback position | Below title |
| ▶ Play / ■ Stop | Player | Start / stop | Primary button, below progress bar |
| ▶ Resume / Start over | Player + Detail | Resume from pause | Same row, state-swap |
| Phrase box (now speaking) | Player + Library card | Read-along | Below progress bar, playing state only |
| Session progress (loops left, N of N) | Player | Live status | Below Stop button |
| Script lines | Player + Detail | See script | Scrollable script area |
| Active line highlight | Player | Show speaking line | In script, accent colour |
| Tap to edit a line | Web Detail | Edit one line | Tap script line → inline panel |
| Inline edit input + Save/Cancel | Web Detail | Edit in place | Inline edit panel (C state) |
| Session mode: Until stopped / Loops / Time | Player | Session length | Session › accordion |
| Loops stepper | Player | Loop count | Inside Session › |
| Time picker (presets + fine) | Player | Time target | Inside Session › |
| Plan info (loops estimate, end time) | Player | Preview | Inside Session › |
| Music picker (Off / tracks) | Player PlayOptions | Background music | Sound › accordion |
| Music volume (Quieter / Louder) | Player PlayOptions | Music level | Inside Sound › |
| Bell switch | Player + Library | Bell between plays | Inside Sound › |
| Voice picker | Detail VoiceSection | Recording voice | Voice › accordion |
| Speed picker | Detail VoiceSection | Recording speed | Inside Voice › |
| Cadence picker | Detail VoiceSection | Pause length | Inside Voice › |
| Re-record button | Detail | Record with current settings | Inside Voice › |
| Re-record status messages | Detail | Feedback | Below Voice › (expanded) |
| Edit title | Detail | Rename | Voice › or long-press title (build ticket) |
| Deepen (issue #326) | Not yet built | Guided variation | **More › accordion** |
| Delete button | Detail | Remove permanently | **More › accordion** |
| Delete confirm dialog | Detail | Prevent accidents | Inside More › after Delete tap |
| Prev / Next buttons | Library "Play all" card | Playlist navigation | Transport row (playlist context only) |
| Queue strip "N of N · Next: …" | Library "Play all" card | Position in playlist | Small strip below transport (playlist context) |
| Mini player bar | Library card | Persist while navigating | Bottom bar, **unchanged** |
| Add to playlist dropdown | Web Detail | Add to named playlist | **Removed** — handle in Library list view |
| Share panel | Web Detail | Share link | **Removed** — share via ··· menu (build ticket) |
| In-playlists list | Web Detail | Show playlist membership | **Removed** — library/playlist view |
| Navigation to Player screen | Detail "Play" button | Old navigate-away | **Removed** — Play starts in-place |

---

## 4. Behaviour rules (confirmed by Tim, 2026-11-29)

### Editing while playing
- **Editing a word does not pause playback.** The phrase box keeps updating, the active line keeps highlighting.
- **Tapping Re-record pauses (or stops) playback.** Playback does not resume by itself after a re-record completes.
- The edit panel shows a warning: *"Re-record pauses playback. It will not resume by itself."*
- The Stop button remains accessible in the header while the edit panel is open.

### Play all / playlist
- **No separate queue screen.** Play all uses the same recording screen.
- The screen shows the current recording's title, script, and all controls.
- A compact **queue strip** (`2 of 4 · Next: [title]`) sits below the transport buttons.
- Prev / Next buttons appear in the transport row alongside Stop.
- The user can still edit, re-record, or open Voice/More for the currently-playing recording.

### Mini player bar
- Shows the playing title and a Stop button when the user navigates away.
- **Deepen and Delete are not shown on the mini player.**

### Script focus frame
- **The phrase box (script focus frame) shows whenever playback is active**, regardless of how it started: Play button, Play all, mini player resume, or deep link.
- **The full script list never appears on the main recording screen.** It is only accessible on the Edit screen (tap "Edit script").
- When idle (not playing), neither the phrase box nor the full script is shown on the main screen.

### Script focus frame states (Tim, 2026-11-29)

| State | Trigger | Visual |
|---|---|---|
| **Speaking** | Voice begins the line | Text full brightness. 3 px rail under text fills left-to-right as the line is spoken. |
| **Done in pause** | Line finishes; inter-line pause begins | Rail reaches 100%. Text dims to 60% opacity and stays on screen. A small dot at the right end of the rail pulses slowly (1.6 s, ease-in-out) — signals pause, not stall. |
| **Next line** | Voice starts the next line | New line text fades in over 150 ms. Rail resets to 0% and begins filling again. |

**Reduce motion (`prefers-reduced-motion: reduce`):**
- Pulsing dot is hidden.
- Text opacity steps immediately to 60% at done — no fade transition.
- Next line text appears instantly (no 150 ms fade).

**VoiceOver / accessibility:**
- Line text is announced once via `accessibilityLiveRegion="polite"` when the line starts (Next line state).
- The dim at done is not announced — only the opacity changes, no content change.
- The pulsing dot carries no semantic meaning and has `aria-hidden="true"`.

### Deep links
- The player route is removed. An old `/player/:id` link opens the "not found" page (#952).
- `/library/:id` is the canonical recording URL in both app and web.

---

## 5. Layout options (Tim to pick)

### Option 1 — Stacked accordion sections
Title → progress → Play → Script → Session › → Sound › → Voice › → More ›

**Pro:** Maximum script real estate; all options reachable via accordion.
**Con:** Play button scrolls out of view on long scripts.

### Option 2 — Play hero pinned at top; Session/Sound inline tabs below script
Sticky hero (title + progress + Play/Stop + phrase box) → Script → Session/Sound tabs → Voice › → More ›

**Pro:** Play/Stop always visible; Session and Sound visible without expanding.
**Con:** Hero occupies more vertical space; shorter script visible before scrolling.

---

## 6. How related issues fit

### #319 — Phrase box timing (line display)
- Phase A (word-weight timing, hold through pauses, centre alignment) ships independently.
- The unified screen uses the same PhraseBox component; Phase A's improvements apply immediately.

### #325 — Deleted recording disappears from playlist
- The Delete button lives in More › on the unified screen.
- Deleting from this screen must remove the item from every active playlist queue (the work of #325).
- Build ticket for the unified screen depends on #325 merging first (or in parallel with a guarded flag).

### #326 — Deepen with guided-visualization variation
- The Deepen button lives in More › on the unified screen.
- Tim (2026-11-29): "Do not add to the lower player. We are collapsing record and player to be more concise and intuitive."
- Entry point is More › only. The mini player bar is not modified.

---

## 7. Accessibility notes

- **VoiceOver reading order (top to bottom):** Recording title (header) → voice and date → Play/Stop button → session status → phrase box (live region) → script lines (each is a tappable row: "Line N, [text], edit") → Session accordion → Sound accordion → Voice accordion → More accordion.
- **Large text:** All body text ≥ 15 pt. Muted/meta at 13 pt minimum. Buttons minimum 44 pt tall.
- **Active line:** Announced via `accessibilityLiveRegion="polite"` on the PhraseBox, not on the script line itself (avoids reading every line change mid-session).
- **Editing:** When the edit panel opens, focus moves to the text input. Cancel returns focus to the script line.
- **Re-record warning:** The warning message ("Re-record pauses playback") is a `role="alert"` / `accessibilityLiveRegion="assertive"` region.
- **Reduce-motion:** PhraseBox fade is skipped; active-line colour change is instant.

---

## 8. Acceptance tests (AT-1 to AT-5 from issue #329)

| AT | Statement | Evidence in mockups / spec |
|---|---|---|
| AT-1 | Every control from both current screens appears once in the mockups | Control inventory table in §3 accounts for every control in `library/[id].tsx`, `player/[id].tsx`, and `PlaylistPlayer.tsx`. Nothing is silently dropped; items marked "Removed" are explained. |
| AT-2 | Pressing Play does not change screens in the idle-to-playing flow | Mockup A→B shows identical screen skeleton. Play button becomes Stop; phrase box appears; script gains active-line. No route change. §4 confirms this is the behaviour rule. |
| AT-3 | Playlist context shown | Mockup D shows queue strip ("2 of 4 · Next: …") and prev/next transport. No separate screen. §4 "Play all / playlist" section defines the behaviour. |
| AT-4 | Reading order and large text noted | §7 Accessibility notes lists the VoiceOver order and minimum size rules. |
| AT-5 | Spec lists what is removed and migrated | §2 "Removed routes" and §3 control inventory rows marked Removed cover all removals. |
| AT-6 | Script focus frame appears in every playing state; full script list is Edit-screen only | B and D mockups (both options) show phrase box active in all playing states (Play, Play all, mini player resume, deep link). No script list on the main screen (A, B, D). Script list appears only on the C (Edit) screen for both options. |
| AT-7 | Done state is visible in the playing mockup | option1-focus-done and option2-focus-done mockups show: text at 60% opacity, rail at 100%, pulsing dot at right end. Distinct from the speaking state (partial rail, full brightness) and next-line state (0% rail, 50% opacity fade-in). |

---

## 9. Open questions — resolved

| Question | Tim's answer (2026-11-29) | Impact |
|---|---|---|
| Does editing words pause playback? | No. Editing does not pause. | Phrase box and active-line continue during editing. |
| Does pressing Re-record pause playback? | Yes. Playback pauses (or stops). It does not resume by itself. | Edit panel shows warning. §4 updated. |
| Does "Play all" use a separate queue screen? | No. | Queue strip only. D mockups updated. §4 updated. |
| Where do Deepen and Delete go? | More › in the unified screen. Not on the mini player. | §3 and mockups updated. |

---

## 10. Build sequence (after Tim picks an option)

1. Wait for #319 revert (if needed), #325 (delete from playlist), and #326 (Deepen form) to merge — or coordinate feature flags.
2. Extend `native/app/library/[id].tsx` with the player state machine from `player/[id].tsx`.
3. Add accordion shell: Session, Sound, Voice, More.
4. Redirect `/player/:id` to `/library/:id`.
5. Remove `native/app/player/[id].tsx`.
6. Update any in-app links that point to `/player/`.
7. TestFlight build; Tim verifies Play-in-place, session modes, Deepen/Delete placement.
