export const nameFrequencyOptions = { nameMin: 0.35, nameMax: 0.5, minGapWords: 10 };

export const nameFrequencyLimits = { nameEveryWords: 50, ...nameFrequencyOptions };

export function createLimitsMock(overrides: object = {}) {
  return {
    LIMITS: Object.defineProperties(
      { maxWantChars: 280, maxScriptChars: 800, adultTtsFallback: [], ...nameFrequencyLimits },
      Object.getOwnPropertyDescriptors(overrides),
    ),
    generationEnabled: () => true,
    takeSlot: async () => null,
    underCeiling: async () => ({ ok: true, usage: 0 }),
  };
}
