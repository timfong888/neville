# Content safety: what we rely on

Create and re-record do not send scripts to a separate model vet. Deepen retains its existing model vet for allowlisted adult scripts; public share links have a separate check (below). Recording routes block stated ages below 18 in `N year old` or `N-year-old` form from request text. Create also checks generated scripts, including the plural `years old`. Adult content and the adult voice require the account allowlist. An allowlisted adult request fails closed when the dedicated adult voice is not configured. A platform content refusal stops voice fallback, returns a clear message, and refunds the credit; rate limits, timeouts and server errors are failures the user can retry.

| Scenario | Today | Platform covers | What we keep |
| --- | --- | --- | --- |
| Standard script; platform refuses or returns no audio | The route reports the refusal and refunds. | [Google policy](https://policies.google.com/terms/generative-ai/use-policy) prohibits sexual content and child exploitation; [HeyGen moderation policy](https://www.heygen.com/moderation-policy) applies to generated speech. | No model vet. Stop fallback on a refusal; refund and show an edit-the-script message. |
| Standard script mentions a minor | A stated age below 18 is blocked from the request before any paid call. | Google says child-safety harm is always blocked in [its safety settings](https://aistudio.google.com/docs/safety-settings). HeyGen prohibits content with an underage person in its [moderation policy](https://www.heygen.com/moderation-policy). | Deterministic stated-age check on every writing and recording route. |
| Allowlisted adult script between adults | The dedicated adult voice is used only for an allowlisted account. | [xAI AUP](https://x.ai/legal/acceptable-use-policy) prohibits sexualizing or exploiting children. Orpheus/DeepInfra filtering is unverified. | Account allowlist and configured dedicated voice; fail closed if it is absent. |
| Adult script mentions a minor | A stated age below 18 is blocked from the request before any paid call. | Adult-route provider filtering is not a sufficient child-safety floor: [xAI TTS moderation is fail-open](https://docs.grok.com/developers/model-capabilities/audio/text-to-speech.md); [Orpheus model card](https://huggingface.co/canopylabs/orpheus-3b-0.1-ft) does not describe an input filter. | Deterministic stated-age check. |
| Platform outage or timeout | The voice route reports a temporary failure and refunds. | No policy guarantee applies to availability. | Existing timeout and refund handling. |
| Non-consent or real-person wording | Create and re-record send the script to the selected voice platform. | [Google policy](https://policies.google.com/terms/generative-ai/use-policy) bars NCII and child exploitation; [xAI AUP](https://x.ai/legal/acceptable-use-policy) bars deceptive impersonation and sexualized likenesses. Voice-step enforcement is provider-specific. | Platform enforcement; Deepen retains its adult-script model vet. |
| Voice platform refuses | The route stops fallback, reports the refusal, and refunds. | The provider receives the final script and applies its own policy. | Clear `not_recordable` response, no second model, no fallback after refusal, credit refund. |

## Failed new recordings

If a new recording fails, including a platform refusal, outage or timeout, Create and Deepen return no script lines for device playback. The listener sees the failure and can retry; the built-in device voice is not a fallback. Existing saved recordings keep their playback behavior.

## Public share links

Only free AppCreator library content is eligible for public links. No voice platform sees the text on a public share page, so creating a link runs one model safety check on the title and lines. The link is refused if the check flags the text (422 `not_shareable`) or gives no verdict (503 `vet_unavailable`, and the day's link attempt is given back).

## Daily slot

Once any paid call has run for a request (writer or voice), its daily slot stays counted, even when the credit is refunded.

Provider policy is an external control, not a promise that every policy is enforced before speech is produced. The deterministic minor-age check and adult allowlist are Neville controls.
