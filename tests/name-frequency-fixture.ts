export const nameFrequencyOptions = { nameMin: 0.35, nameMax: 0.5, minGapWords: 10 };

export const nameFrequencyLimits = { nameEveryWords: 50, ...nameFrequencyOptions };

export function createCreditsMock() {
  return {
    isFilterRelaxed: () => false,
    isUnlimited: () => false,
    paywallEnabled: () => false,
  };
}

export function createPaywallMock(email: string) {
  return {
    priorAttempt: async () => null,
    runPaid: (fn: (s: { deadlineAt?: number }) => Promise<Response>) => fn({ deadlineAt: Date.now() + 60_000 }),
    charge: async () => ({ left: null, refund: async () => {}, fulfil: async () => {} }),
    whoIsAsking: async () => ({ email }),
    timeoutResponse: () => new Response("timeout", { status: 503 }),
    timeoutAnswer: () => new Response("timeout", { status: 503 }),
    voiceBudget: (_: unknown, ms: number) => ms,
    paywallEnabled: () => false,
  };
}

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
