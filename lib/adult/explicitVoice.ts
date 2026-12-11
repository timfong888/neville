// Chooses a dedicated voice only for explicit content on an allowlisted adult
// account. The provider id is deliberately configuration-gated: an empty value
// keeps the normal voice path unchanged.

export type ExplicitVoiceCandidate = {
  id: string;
  model: string;
  voice: string;
  atomic?: boolean;
};

export type ExplicitVoiceRoute =
  | { voiceRoute: "standard"; provider: null; voice: null }
  | { voiceRoute: "adult"; provider: string; voice: ExplicitVoiceCandidate };

export function explicitVoiceRoute(opts: {
  allowlistedAdult: boolean;
  explicit: boolean;
  providerId: string | null | undefined;
  candidates: readonly ExplicitVoiceCandidate[];
}): ExplicitVoiceRoute {
  if (!opts.allowlistedAdult || !opts.explicit || !opts.providerId) {
    return { voiceRoute: "standard", provider: null, voice: null };
  }
  const voice = opts.candidates.find((candidate) => candidate.id === opts.providerId);
  if (!voice) return { voiceRoute: "standard", provider: null, voice: null };
  return { voiceRoute: "adult", provider: voice.model.split("/")[0] ?? voice.model, voice };
}
