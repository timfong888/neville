# Trace a generation attempt

Take the reference from the failure screen (e.g. `7F3A-91C2`) or the full copy line (`Neville ref <uuid> <time> <build>`), then find every step of the attempt in under a minute.

## 1. PostHog — HogQL query

Replace `<attempt-id>` with the full UUID from the copy line.

```sql
SELECT event, properties.step, properties.try, properties.reason,
       properties.elapsedMs, properties.model, properties.build,
       timestamp
FROM events
WHERE properties.attempt_id = '<attempt-id>'
ORDER BY timestamp ASC
```

Expected rows: `attempt_started`, then `script_ok` or `script_failed`, then `voice_ok` or `voice_failed`, then `attempt_done` on success.

A re-record that was made but could not be stored sends `voice_failed` with step `store` and reason `storage_failed`. Every failure event carries `attempt_id`, `step`, `reason` and `build`: `script_failed`, `voice_failed`, `manifest_timeout`, `adult_models_unavailable`, `server_error` (a route crashed) and `attempt_failed` (sent by the app when a re-record or Deepen failed or a paid recording could not be saved, and by the server when a content check or the platform refused a script or voice). A Deepen the content check refused has reason `output_gate` (word gate), `vet_rejected` (model check) or `vet_unavailable` (the model check gave no answer, and the script has a child word or a word Create's gate refuses), and a `category`. The `script_failed`, `voice_failed`, `manifest_timeout` and `attempt_failed` events the Deepen route sends also carry `durationMinutes`, the length the listener chose; `server_error` and events the app sends do not. Codes only, never user text. The server and the app can both report one failure, so count attempts by `attempt_id`, not events. A non-UUID id shows as `unknown`.

## 2. Vercel logs — keyword search

Go to the Neville project in Vercel → Logs. Set time window to ±5 min around the timestamp from the copy line.

Filter: `attempt_id`

Then filter by the first 8 characters of the UUID (e.g. `7f3a91c2`) to narrow the logs to that attempt. Look for `[script_fallback]`, `[voice_failed]`, or `[ALERT]` lines — each one includes the full `attempt_id` and `reason`.

## 3. Fallback "A moment of calm" — reason codes today

The title appears when `writeScript` returns `source: "template"` (`lib/server/writer.ts`). Reasons:

| Reason emitted | What happened |
|---|---|
| `filter_withheld` | Wish involves sexual content about a minor; never sent to a model |
| `writer_timeout` | OpenRouter network timeout or abort |
| `writer_refused` | Platform content moderation blocked the script |
| `writer_error` | HTTP 5xx, parse error, unusable model reply, or no model listed |
| `voice_refused` | Platform content moderation blocked the voice recording |

Voice failure (`voice_provider_error`) shows "The voice could not be recorded" — the title stays as whatever was generated. A platform content refusal (`voice_refused`) shows "The voice platform cannot record this script."

A complete API failure (network error, server 500 before the response body) is caught on the client and also shows "A moment of calm" with note "The recording could not be made just now."

## 4. What a recording cost

Every paid call sends one PostHog event, `paid_call`: `attempt_id`, `route`, `step` (`script`, `name`, `title`, `speech` or `vet`), `model`, `voice`, `chars`, `estUsd`, `audioSec`, `ok`, `try`, `generation_ids` and `build`. Codes and numbers only, never script or wish text. Section 1 shows them for one attempt.

OpenRouter separately sends what it billed for each request as `$ai_generation`. `generation_ids` joins the two. This query gives one row per recording, last 30 days, newest first. It uses the billed cost, or `estUsd` when a billed cost is missing. Filter on `attempt` for one recording.

```sql
WITH billed AS (
  SELECT properties.$ai_span_id AS id, max(toFloat(properties.$ai_total_cost_usd)) AS usd
  FROM events WHERE event = '$ai_generation' AND timestamp > now() - INTERVAL 30 DAY
  GROUP BY id
), requests AS (
  SELECT properties.attempt_id AS attempt, uuid AS call, timestamp AS at, properties.route AS route, properties.step AS step,
         properties.model AS model, toFloat(properties.chars) AS chars, toFloat(properties.audioSec) AS sec, toFloat(properties.estUsd) AS est,
         toString(properties.ok) IN ('true', '1') AS ok,
         arrayJoin(splitByChar(',', ifNull(properties.generation_ids, ''))) AS id
  FROM events WHERE event = 'paid_call' AND timestamp > now() - INTERVAL 30 DAY
), calls AS (
  SELECT r.attempt AS attempt, r.call AS call, min(r.at) AS at, any(r.route) AS route, any(r.step) AS step, any(r.model) AS model,
         any(r.chars) AS chars, any(r.sec) AS sec, any(r.ok) AS ok, if(countIf(b.usd IS NOT NULL) = count(), sum(b.usd), any(r.est)) AS cost
  FROM requests AS r LEFT JOIN billed AS b ON b.id = r.id
  GROUP BY attempt, call
)
SELECT attempt, min(at) AS started, any(route) AS made_by, groupUniqArray(model) AS models,
       sumIf(chars, step = 'speech' AND ok) AS characters_spoken, max(sec) AS seconds,
       round(sum(cost), 5) AS usd, countIf(cost IS NULL) AS calls_without_a_cost
FROM calls GROUP BY attempt ORDER BY started DESC
```

- `usd` includes failed tries; `characters_spoken` does not. `calls_without_a_cost` above 0 means the total may be too low: a call that got an HTTP error or never answered may still be billed.
- `name` is the call that adds the listener's name to a script; it runs once or twice. `script` covers every script try that answered; each Create try that failed is its own call.
- `estUsd` is the billed cost for `script`, `name`, `title` and `vet`. For speech it is characters times the list price, and empty for Gemini voices, which are priced by token.
- Deepen does not send `audioSec`. Its length in seconds is `audioBytes / 48000` on its `deepen_done` event (24 kHz voices).
- Known gap: on an adult Deepen the content check logs one call. If it asked a second model or got no answer, the other calls are missing from the total.
- Share-link checks are not recordings. They stay in the `[ledger]` log lines only.
