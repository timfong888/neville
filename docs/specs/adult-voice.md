# Adult voice provider

## Switch and candidate allowlist

`config/limits.json` keeps `adultExplicitTtsProvider` at `null` by default.
The candidate added for review is `orpheus-tara`
(`canopylabs/orpheus-3b-0.1-ft`) through OpenRouter. It is not enabled by this
change.

After policy approval, the one-line activation is:

```json
"adultExplicitTtsProvider": "orpheus-tara"
```

The provider id must name a candidate in `adultTtsCandidates` (the pool the
dedicated explicit route searches). `adultTtsFallback` is a separate list used
only for the ordinary adult-tier fallback chain; a candidate placed there would
become a live non-explicit fallback before the dedicated route is approved, which
is the wrong behaviour. An unknown id has the same fail-closed behavior as
`null`.

## Route gate

The dedicated route is selected only when all of the following are true:

1. The account is on the adult-tier allowlist.
2. The content classifier marks the submitted script for the adult route.
3. The configured provider id resolves to an allowlisted candidate.

All other content stays on the ordinary voice path. Relaxed filtering alone is
not enough to select the dedicated provider.

## Fail closed and accounting

If a script requires the adult route while the provider is `null` or invalid,
the API returns `adult_voice_provider_unavailable` with HTTP 422 before making
a speech request. The request credit is refunded, but the daily quota slot is
retained because the vet call already ran; no recording is produced. The same
rule applies to create and re-record.

Every successful or failed speech attempt is recorded through the existing
ledger with its estimated cost. `underCeiling` is checked before each attempt,
so all recorded speech spend remains subject to `spendCeilingUsd` in
`config/limits.json`.

## Activation decision (Tim, 2026-12-13)

Tim's exact words: "Go ahead with shared key for now."

**What was decided:** `adultExplicitTtsProvider` is set to `"orpheus-tara"` in
`config/limits.json`. Orpheus 3B is served via OpenRouter using the existing
shared production key — no new credential was added.

**Shared-key risk accepted:** The OpenRouter key is used by all production text
and voice calls. If OpenRouter or DeepInfra (the current Orpheus host) enforces
its terms against this content category, they can suspend or rate-limit the
shared key. That action would affect all production text and voice, not only the
adult route. Tim accepted this risk on 2026-12-13 when asked about it explicitly.

**DeepInfra terms unverified:** Orpheus 3B is currently hosted on DeepInfra via
OpenRouter. DeepInfra's terms of service for this content category were not
reviewed: Tim declined to read them. If DeepInfra's terms prohibit this use,
the OpenRouter requirement to comply with the underlying provider's terms
(§7: "not in compliance with the Terms of Service for the Model or Provider
you are using" is prohibited) would be violated. This risk is accepted and
recorded here.

**Reversibility:** Set `"adultExplicitTtsProvider": null` in `config/limits.json`,
commit, and push. Because `lib/server/limits.ts` statically imports
`config/limits.json` at build time, the value is bundled into the Next.js
output — a rebuild and redeploy are required (Vercel redeploys automatically on
push to `main`).

## Hosted open-weight policy review (2026-12-11)

| Candidate and host | Host terms evidence | Model license evidence | Decision |
| --- | --- | --- | --- |
| Orpheus 3B on OpenRouter | [OpenRouter Terms §7](https://openrouter.ai/terms): “not in compliance with the Terms of Service for the Model or Provider you are using” is prohibited. The terms do not grant affirmative adult-route permission. | [Orpheus Apache-2.0 license](https://github.com/canopyai/Orpheus-TTS/blob/main/LICENSE): “grant You a perpetual, worldwide, non-exclusive” copyright license. | Not enabled: host-level model/provider terms still need written confirmation. |
| Kokoro on OpenRouter | [OpenRouter Terms §7](https://openrouter.ai/terms): “not in compliance with the Terms of Service for the Model or Provider you are using” is prohibited; no affirmative permission is stated. | [Kokoro metadata](https://github.com/hexgrad/kokoro/blob/main/pyproject.toml): “Apache Software License”. | Out pending host/provider confirmation. |
| Qwen3-TTS on Qwen Cloud | [Alibaba Cloud terms](https://www.alibabacloud.com/help/en/legal/latest/alibaba-cloud-international-website-terms-of-use) prohibit content that is “obscene” or includes illegal sexual material. | [Qwen3-TTS Apache-2.0 license](https://github.com/QwenLM/Qwen3-TTS/blob/main/LICENSE). | Out: host terms prohibit the proposed category; also needs a separate vendor/key. |
| Step-Audio EditX hosted API | [StepFun terms](https://apis.io/api-terms/stepfun/stepfun-terms-of-service/) say service use is only “as actually provided”; no production hosted EditX entitlement was found. | [Step-Audio EditX repository](https://github.com/stepfun-ai/Step-Audio-EditX) states Apache-2.0. | Out: no verified production host entitlement or key. |

The quoted OpenRouter condition is intentionally treated as a restriction, not
as approval: a model license cannot override hosted-provider terms.

## Non-explicit bake-off

The reproducible command is `node scripts/adult-voice-bakeoff.mjs`. It uses the
existing OpenRouter key and only non-explicit, adult-tier tone samples. The
resulting audio and per-recording provider cost are committed under
`public/voice-samples/adult-bakeoff/`; the issue links each result. These
comparison results do not approve a provider for the gated route.
