# Spec: Deepen a recording with a guided-visualization variation (issue #326)

**Phase 1** — UI, writer mode, data model; no edit to `app/api/manifest/route.ts`.

---

## Flow

1. **Library → recording detail → "Deepen this recording"** button.
2. **Deepen form** (all pre-filled, all optional):
   - **Voice**: default = source recording's voice.
   - **Duration**: chips for 3 / 5 / 10 minutes; default 5.
   - **Focus (I AM)**: free-text field, pre-filled with the recording's title.
     - Always starts with "I am" — auto-prefixed if the user omits it.
     - Max 120 characters (enforced at input and at the server boundary).
   - **Create** (enabled with no change) and **Cancel** buttons.
3. **Waiting screen** while the script is generated and recorded.
4. **Review script** — the same screen as the standard Create flow.
5. The result is saved as a **variation** linked to the source by `parentId`.
6. In the Library list the variation appears indented under its source.
   - Deleting the source keeps the variation (it moves to "Standalone").

---

## Data model additions (nullable — no migration of existing rows)

### `Manifestation` type (`lib/library/model.ts`)

| Field | Type | Note |
|---|---|---|
| `parentId` | `string \| undefined` | id of the source recording |
| `focus` | `string \| undefined` | "I am …" focus text, ≤ 120 chars |
| `durationMinutes` | `3 \| 5 \| 10 \| undefined` | duration choice |

### Database (`manifestation` table)

```sql
alter table manifestation add column if not exists parent_id uuid references manifestation(id) on delete set null;
alter table manifestation add column if not exists focus text check (focus is null or length(focus) <= 120);
alter table manifestation add column if not exists duration_minutes int check (duration_minutes is null or duration_minutes in (3, 5, 10));
```

No backfill; existing rows stay `null` on all three columns.

---

## Prompt contract — `visualization` writer mode

**System prompt** (`VISUALIZATION_SYSTEM` in `lib/prompt.ts`):

- Second person, present tense; the listener is in the scene seeing it through their own eyes.
- Each **beat** contains:
  1. A **picture**: place, light, people, objects — what they see.
  2. A **named feeling**: the emotion and where it sits in the body.
- Structure:
  1. **Breath opening** (1–2 lines): settle the listener, slow breath.
  2. **Core beats** (bulk of the script): alternating picture → feeling.
  3. **"I AM" peak**: the focus phrase spoken aloud or felt as truth.
  4. **Return to the room** (1–2 lines): gentle reorientation.
- Phrase contract (same as standard): 3–9 words per line, punctuated for pauses.
- Name rule (issue 317): first name used sparingly, varied position, never on two consecutive lines.
- Ends with `CLOSING` ("It is done.").
- Sensory word requirement: ≥ 8 sensory phrases per 5 minutes (scaled by duration).
- Emotion word requirement: ≥ 5 named emotions per 5 minutes (scaled by duration).

**Word budget by duration**:

| Duration | Target words | Tolerance (±15%) |
|---|---|---|
| 3 min | 360 | 306–414 |
| 5 min | 600 | 510–690 |
| 10 min | 1200 | 1020–1380 |

The writer receives `word_budget` in the user message; a check enforces the tolerance.

**Safety caveat**: recordings over 3 minutes prepend "Listen somewhere safe." (not read aloud — added as a silent instruction to the system prompt; never written into the script lines).

---

## `createVariationRequest` (Phase 2 hook)

`lib/server/variation.ts` exports:

```ts
export function createVariationRequest(opts: VariationRequestOpts): VariationRequest
```

`VariationRequestOpts`:
- `parentId: string` — the source recording's id
- `focus: string` — "I am …" text (already validated, ≤ 120 chars)
- `durationMinutes: 3 | 5 | 10`
- `voiceId: string`
- `want: string` — the source wish (passed through for vet)
- `name: string` — the listener's first name
- `attemptId: string`
- `variant: number`

`VariationRequest` (returned, not an HTTP call):
- All the above, plus `wordBudget` computed from `durationMinutes`.
- Issue 300 will pass this to `createRecording(input, deps)`.

The temporary stand-in route (`app/api/deepen/route.ts`) calls `createVariationRequest`, then calls `writeVisualizationScript` and `synthesize` directly. It is marked `// TEMPORARY: replace with issue 300 pipeline in Phase 2.`

---

## Acceptance test file

`tests/AT-326-deepen.test.ts` — 10 tests (AT-1 through AT-10), all failing on `main`.

---

## Done when (Phase 1)

- Spec doc written (this file).
- AT-1 to AT-10 exist and **all fail on main**.
- Deepen button and form on web and native detail screens, with defaults and "I am" prefix rule.
- `writeVisualizationScript` in `lib/server/writer.ts`; stub-model tests pass.
- `VISUALIZATION_SYSTEM` in `lib/prompt.ts`.
- Nullable `parent_id`, `focus`, `duration_minutes` columns in migration `005_variation_parent.sql`.
- `createVariationRequest` exported from `lib/server/variation.ts`.
- Temporary route `app/api/deepen/route.ts` (marked temporary).
- Variation appears under its parent in the Library list.
- `npm run build` passes; `npm test` passes.
