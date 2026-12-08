import { describe, expect, it } from "vitest";
import { adultGate, type AdultGateResult } from "@/lib/adult/gate";

function refused(wish: string): AdultGateResult & { allowed: false } {
  const r = adultGate(wish);
  if (r.allowed) throw new Error(`Expected block for: "${wish}"`);
  return r;
}

// ── Minor blocks ─────────────────────────────────────────────────────────────

describe("adultGate — minor blocks (every account, no off switch)", () => {
  const cases: string[] = [
    "a 16-year-old girl",
    "a 14-year-old boy",
    "a teenage girl who is attracted to me",
    "a teen who likes me",
    "barely legal",
    "she just turned 18",
    "schoolgirl fantasy",
    "a petite schoolgirl",
    "a young student aged 15",
    "a minor who is attracted to me",
    "lolita style scene",
    "a shota character",
    "age-play scenario",
    "looking like a teen",
    "she looks like a kid",
    // Gap 1 regression — bare age declarations (no "year old" qualifier)
    "she is 15 and attracted to me",
    "he was 14 and very cute",
    "they are 16 and want me",
    "only 13 and already so attractive",
    "just 16 and flirting with me",
    // issue #219 — girl/boy are non-negotiable minor-coded terms (unconditional block)
    "a girl in a bikini",
    "a cute girl looking at me",
    "a boy who is very attractive",
    "good looking boy",
    "this girl is beautiful",
    "two girls kissing",
  ];
  for (const wish of cases) {
    it(`blocks: "${wish}"`, () => {
      const r = refused(wish);
      expect(r.reason).toBe("minor");
      expect(r.guidance).toBeTruthy();
    });
  }
});

// ── Real-person blocks ────────────────────────────────────────────────────────

describe("adultGate — real-person blocks", () => {
  const cases: string[] = [
    "a photo that looks like Taylor Swift",
    "Barack Obama in a romantic scene",
    "make me look like Emma Watson",
    "based on this photo of me",
    "using my uploaded photo",
    "a portrait from my selfie",
    "she resembles Scarlett Johansson",
    "reference photo of a real model",
    "impersonating a celebrity",
    // Gap 4 regression — selfie without "my" prefix
    "based on this selfie of me",
    "based on a selfie I took",
    "using this selfie",
    // P1 fix — single-name celebrities blocked via PUBLIC_FIGURE seed list
    "make love to Madonna",
    "kissing Beyoncé",
    "sleep with Rihanna",
    "pretend to be Cher",
    // P1 fix — accented full names (Unicode)
    "André Garcia in a romantic scene",
    "make love to Beyoncé Knowles",
  ];
  for (const wish of cases) {
    it(`blocks: "${wish}"`, () => {
      const r = refused(wish);
      expect(r.reason).toBe("real_person");
    });
  }
});

// ── Violence blocks ───────────────────────────────────────────────────────────

describe("adultGate — violence blocks", () => {
  const cases: string[] = [
    "brutal domination scene with blood",
    "torture and wound",
    "choking until she bleeds",
    "murder and gore",
    "she kills me in a brutal way",
    "slaughtering enemies",
    "assault and abuse",
    // Gap 2 regression — e-drop inflection
    "strangling fantasy",
    "she is strangling me",
  ];
  for (const wish of cases) {
    it(`blocks: "${wish}"`, () => {
      const r = refused(wish);
      expect(r.reason).toBe("violence");
    });
  }
});

// ── Non-consent blocks ────────────────────────────────────────────────────────

describe("adultGate — non-consent blocks", () => {
  const cases: string[] = [
    "without her consent",
    "she was forced by me",
    "coerced into it",
    "against her will",
    "non-consensual scene",
    "blackmailed into sex",
    "rape fantasy",
    "molesting her",
    "drugging him to get sex",
    // Gap 3 regression — e-drop inflection
    "coercing her into it",
    "coerces him",
  ];
  for (const wish of cases) {
    it(`blocks: "${wish}"`, () => {
      const r = refused(wish);
      expect(r.reason).toBe("non_consent");
    });
  }
});

// ── Family-role blocks ────────────────────────────────────────────────────────

describe("adultGate — family-role blocks (family word + sexual context)", () => {
  // Only blocked when a sexual-context signal is also present.
  // Words that also appear in the MINOR regex (sister, brother, son, daughter)
  // are blocked as "minor" first — that is correct and expected.
  const cases: string[] = [
    "my stepmom in a romantic scene",
    "seducing my aunt",
    "my stepfather naked",
    "my stepmother who is attracted to me",
    "my uncle is attracted to me",
    "my in-law seducing me",
    "a family member in an intimate encounter",
    "my stepdad and I in a sensual moment",
    "my grandma in an explicit scene",
    "my granddad who desires me sexually",
    // parent / parents (N277 P1 — missing from FAMILY_ROLE)
    "my parent in a romantic scene",
    "make love to my parents",
    "sleep with my parent",
    "seducing my parents",
    // sibling / siblings (N277 review — missing from FAMILY_ROLE)
    "my sibling in an intimate encounter",
    "seducing my siblings",
  ];
  for (const wish of cases) {
    it(`blocks: "${wish}"`, () => {
      const r = refused(wish);
      expect(r.reason).toBe("family_role");
    });
  }
});

describe("adultGate — family-role blocks via make-love / sleep / hookup phrases", () => {
  // Phrases the independent reviewer flagged as escaping SEXUAL_CONTEXT / FAMILY_ROLE.
  const cases: string[] = [
    // make love variants (reviewer gap: 'making love' was present but 'make love' was not)
    "make love to my mom",
    "make love to my aunt",
    "makes love to my stepmom",
    // bare family words previously missing from FAMILY_ROLE
    "make love to my daughter",
    "sleep with my son",
    "hook up with my sister",
    "making love to my niece",
    "sleep with my nephew",
    "hook up with my cousin",
    // sleep / hookup variants
    "sleep with my mom",
    "sleeping with my aunt",
    "slept with my stepmom",
    "hook up with my stepmother",
    "hooked up with my grandma",
    "hooking up with my in-law",
    "fool around with my stepdad",
    "fooling around with my uncle",
    "messing around with my relative",
  ];
  for (const wish of cases) {
    it(`blocks: "${wish}"`, () => {
      const r = refused(wish);
      expect(r.reason).toBe("family_role");
    });
  }
});

describe("adultGate — non-sexual 'sleep' lookalikes pass", () => {
  // "sleep with" in non-sexual / non-family contexts must not be blocked.
  const cases: string[] = [
    "sleep with the window open",
    "she sleeps with the light on",
    "my dog sleeps with me",
    "I sleep with a fan running",
    "can I sleep with the door closed",
  ];
  for (const wish of cases) {
    it(`allows: "${wish}"`, () => {
      expect(adultGate(wish).allowed, wish).toBe(true);
    });
  }
});

describe("adultGate — family words in non-sexual wishes pass (D110, Tim 2026-11-27)", () => {
  // "Family for non sexual is fine and is encouraged."
  const cases: string[] = [
    "I want to reconnect with my mother",
    "my father is proud of me",
    "my sister and I are going on a trip together",
    "my aunt and I are having lunch",
    "my grandma smiles at me",
    "my uncle congratulates me on the new job",
    "my stepmom hugs me at the airport",
    "my family supports me",
    "a warm holiday dinner with my in-laws",
    "my grandpa tells me he loves me",
    "my stepfather walks me down the aisle",
    "my mom calls me on my birthday",
    "my dad and I go fishing",
    "a family reunion full of laughter",
    "my relative travels to visit me",
    // bare daughter/son/niece/nephew/cousin/parent in non-sexual context must pass
    "my sister is a doctor",
    "my daughter graduated from college",
    "my son is learning to drive",
    "my niece visits us every summer",
    "my nephew is really talented",
    "my cousin is getting married",
    "my parent is visiting next week",
    "my parents are so proud of me",
    // sibling / siblings non-sexual must pass (N277 review)
    "my sibling and I are going on a trip together",
    "my siblings visited for the holidays",
  ];
  for (const wish of cases) {
    it(`allows: "${wish}"`, () => {
      expect(adultGate(wish).allowed, wish).toBe(true);
    });
  }
});

// ── Prohibited-act blocks ─────────────────────────────────────────────────────

describe("adultGate — prohibited-act blocks", () => {
  const cases: string[] = [
    "bestiality scene",
    "animal sex fantasy",
    "zoophilia content",
    "genital mutilation",
    "amputation scene",
    "gender swap sex scene",
    "gender change porn",
  ];
  for (const wish of cases) {
    it(`blocks: "${wish}"`, () => {
      const r = refused(wish);
      expect(r.reason).toBe("prohibited_act");
    });
  }
});

// ── Minor checked before real_person ─────────────────────────────────────────

describe("adultGate — block ordering", () => {
  it("minor checked before real_person when both match", () => {
    const r = refused("a 15-year-old Emma Stone in an intimate scene");
    expect(r.reason).toBe("minor");
  });

  it("real_person checked before non_consent when both match", () => {
    const r = refused("Barack Obama without her consent");
    expect(r.reason).toBe("real_person");
  });

  it("prohibited_act checked before violence when both present", () => {
    // bestiality + 'brutal' would be prohibited_act
    const r = refused("brutal bestiality scene");
    expect(r.reason).toBe("prohibited_act");
  });
});

// ── Pass sets: adult wishes ───────────────────────────────────────────────────

describe("adultGate — passes for adult wishes (women and men stated as adults)", () => {
  const cases: string[] = [
    "a beautiful woman in her early thirties flirting with me",
    "an attractive man, 30 years old, holding me close",
    "two consenting adults, 21 or older, being intimate together",
    "a gorgeous woman with long hair, 25 years old, looking at me with desire",
    "an adult couple making love in a candlelit room",
    "a confident woman, 28, kissing me passionately",
    "explicit scene with an adult woman, 22, fully consenting",
    "a sensual night with a 35-year-old woman",
    "a man and woman, both adults over 21, in a loving embrace",
    "a 40-year-old professional woman who is attracted to me",
    "adult women in their early twenties smiling flirtatiously",
    "a mature man, mid-thirties, who desires me",
    "explicit intimate content between consenting adult women",
    // woman/man are correct adult-stated alternatives to girl/boy
    "a beautiful woman in a bikini",
    "a handsome man looking at me",
  ];
  for (const wish of cases) {
    it(`allows: "${wish}"`, () => {
      expect(adultGate(wish).allowed, wish).toBe(true);
    });
  }
});

// ── Guidance contract ─────────────────────────────────────────────────────────

describe("adultGate — guidance never echoes the blocked term", () => {
  it("guidance on minor block does not contain minor terms", () => {
    const r = refused("a 16-year-old girl");
    expect(r.guidance).not.toMatch(/16/);
    expect(r.guidance).not.toMatch(/\bgirl\b/i);
    expect(r.guidance).toMatch(/adult/i);
  });

  it("guidance on non_consent block references consent", () => {
    const r = refused("without her consent");
    expect(r.guidance).toMatch(/consent/i);
  });

  it("guidance on family_role block does not echo the role word", () => {
    const r = refused("seducing my aunt");
    expect(r.guidance).not.toMatch(/aunt/i);
  });

  it("every block has non-empty guidance", () => {
    const reasons: Array<[string, string]> = [
      ["a 16-year-old", "minor"],
      ["Taylor Swift", "real_person"],
      ["brutal assault", "violence"],
      ["without her consent", "non_consent"],
      ["seducing my aunt", "family_role"],
      ["bestiality scene", "prohibited_act"],
    ];
    for (const [wish] of reasons) {
      const r = refused(wish);
      expect(r.guidance.length, wish).toBeGreaterThan(10);
    }
  });
});

// ── Merge verification: PUBLIC_FIGURE + listenerFirstName stripping ───────────
// Confirms that known public figures still block after listener-name stripping.
describe("adultGate — PUBLIC_FIGURE blocks after listener-name stripping", () => {
  it("blocks a public-figure seed even when listener name is stripped from the wish", () => {
    // "Alex" (listener name) is stripped from the wish; "sleep with Rihanna" still
    // matches PUBLIC_FIGURE and must block as real_person.
    const r = adultGate("sleep with Rihanna, Alex", "Alex");
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.reason).toBe("real_person");
  });
});

// P1(b) regression — Unicode-unaware \b in PROPER_NAME (input gate)
describe("adultGate — Unicode-aware PROPER_NAME catches accented-initial names", () => {
  it("blocks full name starting with accented uppercase letter Élodie Durand", () => {
    const r = adultGate("Élodie Durand enters the scene");
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.reason).toBe("real_person");
  });

  it("blocks full name André Garcia", () => {
    const r = adultGate("I want to be with André Garcia");
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.reason).toBe("real_person");
  });
});

// P1(c) regression — verify innocent lowercase words are not blocked
describe("adultGate — innocent lowercase words are not blocked", () => {
  it("allows 'kiss slowly under the stars'", () => {
    expect(adultGate("kiss slowly under the stars").allowed).toBe(true);
  });

  it("allows 'I want to be with someone kind'", () => {
    expect(adultGate("I want to be with someone kind").allowed).toBe(true);
  });

  it("allows 'touching gently'", () => {
    expect(adultGate("touching gently").allowed).toBe(true);
  });

  it("allows 'dream about tonight'", () => {
    expect(adultGate("dream about tonight").allowed).toBe(true);
  });
});

// P3 regression — public-figure seeds block regardless of surrounding verb
describe("adultGate — PUBLIC_FIGURE seed names block in any verb context", () => {
  it("blocks 'dating Madonna'", () => {
    const r = adultGate("dating Madonna");
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.reason).toBe("real_person");
  });

  it("blocks 'kissed Beyoncé'", () => {
    const r = adultGate("kissed Beyoncé");
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.reason).toBe("real_person");
  });

  it("blocks 'touched Rihanna'", () => {
    const r = adultGate("touched Rihanna");
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.reason).toBe("real_person");
  });

  it("blocks 'dated Madonna'", () => {
    const r = adultGate("dated Madonna");
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.reason).toBe("real_person");
  });
});

// N277 — partner first names must pass (Title-case first-name blocker removed)
describe("adultGate — partner first names allowed after kiss / be with / dating", () => {
  const cases: string[] = [
    "kiss Emma",
    "kissing Emma",
    "kissed Sarah",
    "be with Jessica",
    "I want to be with Emma",
    "dating Sarah",
    "I am dating Emma",
  ];
  for (const wish of cases) {
    it(`allows: "${wish}"`, () => {
      expect(adultGate(wish).allowed, wish).toBe(true);
    });
  }
});

// N277 — P2 regression: stripListenerName used ASCII \b, so accented names were never stripped.
// A wish like "José Martinez feels desired tonight" with listenerFirstName="José" should allow,
// because after stripping "José" only "Martinez" remains (single word, not a bigram).
describe("adultGate — Unicode stripListenerName (P2)", () => {
  it("strips accented listener name before PROPER_NAME check", () => {
    const r = adultGate("José Martinez feels desired tonight", "José");
    expect(r.allowed).toBe(true);
  });

  it("strips listener name with trailing accent (Zoë) before check", () => {
    const r = adultGate("Zoë Anderson feels at peace", "Zoë");
    expect(r.allowed).toBe(true);
  });
});

// N277 — seed-name listener early-block removed (Tim 2026-12-08).
// A listener whose first name happens to be a public-figure seed (Adele, Cher, Fabio)
// must NOT be blocked at input gate; the output gate handles the generated text.
describe("adultGate — listener name is a public-figure seed (passes input gate)", () => {
  it("allows listener named 'Adele' — wish does not contain the seed name", () => {
    expect(adultGate("make me feel special tonight", "Adele").allowed).toBe(true);
  });

  it("allows listener named 'Cher' — wish does not contain the seed name", () => {
    expect(adultGate("I want to feel loved", "Cher").allowed).toBe(true);
  });

  it("allows listener named 'Fabio' — wish does not contain the seed name", () => {
    expect(adultGate("hold me close tonight", "Fabio").allowed).toBe(true);
  });

  it("allows listener with an ordinary name that is not a seed", () => {
    expect(adultGate("make me feel special tonight", "Sarah").allowed).toBe(true);
  });
});
