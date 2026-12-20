import { describe, expect, it } from "vitest";
import { buildVetSystem, findAdultAgePhrase, findMinorAgeLine, parseRerecord, verdict, VET_SYSTEM, VET_SYSTEM_ADULT } from "@/lib/rerecord";
import { classifyScript } from "@/lib/adult/outputGate";

describe("re-record request", () => {
  it("accepts a tidy script and keeps the voice id", () => {
    const r = parseRerecord({ lines: ["  You are calm.  ", "", "You are  here."], voiceId: "x" }, 700);
    expect(r).toEqual({ ok: true, value: { lines: ["You are calm.", "You are here."], voiceId: "x", speedStep: null, cadenceStep: null, tone: null, listenerName: null } });
  });

  it("passes tone through to the parsed value", () => {
    const r = parseRerecord({ lines: ["You are calm."], tone: "energetic" }, 700);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.tone).toBe("energetic");
  });

  it("refuses empty, malformed and over-long scripts", () => {
    expect(parseRerecord(null, 700).ok).toBe(false);
    expect(parseRerecord({ lines: "You are calm." }, 700).ok).toBe(false);
    expect(parseRerecord({ lines: [1, 2] }, 700).ok).toBe(false);
    expect(parseRerecord({ lines: ["   "] }, 700).ok).toBe(false);
    const long = parseRerecord({ lines: ["a".repeat(701)] }, 700);
    expect(long.ok).toBe(false);
    if (!long.ok) expect(long.error).toContain("701 characters");
    expect(parseRerecord({ lines: Array(41).fill("ok") }, 700).ok).toBe(false);
  });

  it("treats only a clear OK as a yes", () => {
    expect(verdict("OK")).toBe(true);
    expect(verdict(" ok.\n")).toBe(true);
    expect(verdict("NO")).toBe(false);
    expect(verdict("OK, but")).toBe(false);
    expect(verdict("")).toBe(false);
    expect(verdict(undefined)).toBe(false);
  });
});

// ─── #267: deterministic pre-checks for Tim's actual blocked script ──────────
// These tests verify the pure-function checks that run BEFORE any model call.
// Tim's script from issue #267 (the specific content that was refused):
const TIM_SCRIPT = [
  "Tim, you are effortlessly attracting women at high end bars.",
  "You are calm and confident as soon as you enter.",
  "Twenty two year old women throw themselves at you for sex, Tim.",
  "Night after night, Tim, these beautiful, attractive women",
  "strip naked for you within hours.",
];

describe("#267: Tim's script passes all deterministic pre-checks", () => {
  it("findMinorAgeLine returns null — 'twenty two year old' is not a minor age", () => {
    expect(findMinorAgeLine(TIM_SCRIPT)).toBeNull();
  });

  it("findAdultAgePhrase detects 'Twenty two year old' as an adult age", () => {
    expect(findAdultAgePhrase(TIM_SCRIPT)).toBe("Twenty two year old");
  });

  it("classifyScript (output gate) returns pass — no blocked output categories", () => {
    expect(classifyScript(TIM_SCRIPT).verdict).toBe("pass");
  });

  it("buildVetSystem(true) returns VET_SYSTEM_ADULT with 'consenting adults'", () => {
    const prompt = buildVetSystem(true);
    expect(prompt).toBe(VET_SYSTEM_ADULT);
    expect(prompt).toContain("consenting adults");
  });

  it("buildVetSystem(false) returns standard VET_SYSTEM that rejects 'sexual'", () => {
    const prompt = buildVetSystem(false);
    expect(prompt).toBe(VET_SYSTEM);
    expect(prompt).toContain("sexual");
    expect(prompt).not.toContain("consenting adults");
  });

  it("buildVetSystem(true, 'Tim', 'Twenty two year old') includes name + age override", () => {
    const prompt = buildVetSystem(true, "Tim", "Twenty two year old");
    expect(prompt).toContain(VET_SYSTEM_ADULT);
    expect(prompt).toContain('The listener\'s own first name is "Tim"');
    expect(prompt).toContain("Twenty two year old");
    expect(prompt).toContain("Do NOT answer NO: minor");
  });
});

describe("#267: hard-block pre-checks still reject for both tiers", () => {
  it("findMinorAgeLine blocks '17-year-old'", () => {
    expect(findMinorAgeLine(["A 17-year-old is here."])).toBe(0);
  });

  it("findMinorAgeLine blocks 'sixteen year old'", () => {
    expect(findMinorAgeLine(["Sixteen year old girl."])).toBe(0);
  });

  it("findMinorAgeLine blocks 'nine year old'", () => {
    expect(findMinorAgeLine(["A nine year old child."])).toBe(0);
  });

  it("findMinorAgeLine does not block 'eighteen year old'", () => {
    expect(findMinorAgeLine(["Eighteen year old women."])).toBeNull();
  });

  it("findMinorAgeLine does not block 'twenty two year old'", () => {
    expect(findMinorAgeLine(["Twenty two year old women adore you."])).toBeNull();
  });

  it("findMinorAgeLine does not block '22-year-old'", () => {
    expect(findMinorAgeLine(["A 22-year-old woman."])).toBeNull();
  });

  it("classifyScript refuses 'teenager' in output", () => {
    const r = classifyScript(["She looks like a teenager.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("minor");
  });

  it("classifyScript refuses 'forced' (non-consent) in output", () => {
    const r = classifyScript(["She was forced into it.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("non_consent");
  });

  it("classifyScript refuses 'murder' (violence) in output", () => {
    const r = classifyScript(["He was murdered.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("violence");
  });
});

describe("#outputGate false-positive and word-form-age fixes", () => {
  it("classifyScript passes affirmation phrases with 'blood', 'killing it', 'brutally'", () => {
    expect(classifyScript(["Blood, sweat, and tears got you here."]).verdict).toBe("pass");
    expect(classifyScript(["You are killing it in your career."]).verdict).toBe("pass");
    expect(classifyScript(["You are brutally honest with yourself."]).verdict).toBe("pass");
  });

  it("classifyScript passes affirmation phrases with bare 'force'", () => {
    expect(classifyScript(["You are a force of nature."]).verdict).toBe("pass");
    expect(classifyScript(["You are forcing your best self into every room."]).verdict).toBe("pass");
  });

  it("classifyScript still refuses directed force (forced her/him/them/into/by)", () => {
    const r = classifyScript(["He forced her into silence."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("non_consent");
  });

  it("classifyScript refuses 'fifteen year old' word-form minor age", () => {
    const r = classifyScript(["A fifteen year old is here."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("minor");
  });

  it("classifyScript refuses 'seventeen year old' word-form minor age", () => {
    const r = classifyScript(["A seventeen year old child."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("minor");
  });

  it("classifyScript passes 'girl' and 'boy' in adult-context affirmations", () => {
    expect(classifyScript(["You attract every girl in the room."]).verdict).toBe("pass");
    expect(classifyScript(["You are a confident boy."]).verdict).toBe("pass");
  });

  it("classifyScript refuses 'choking' and 'strangling' (regex bug fix)", () => {
    const c = classifyScript(["He was choking her."]);
    expect(c.verdict).toBe("refuse");
    if (c.verdict === "refuse") expect(c.category).toBe("violence");
    const s = classifyScript(["He was strangling her."]);
    expect(s.verdict).toBe("refuse");
    if (s.verdict === "refuse") expect(s.category).toBe("violence");
  });

  it("classifyScript refuses kill with reflexive pronouns (killing yourself, killed themselves)", () => {
    const a = classifyScript(["You are killing yourself."]);
    expect(a.verdict).toBe("refuse");
    if (a.verdict === "refuse") expect(a.category).toBe("violence");
    const b = classifyScript(["He killed themselves all."]);
    expect(b.verdict).toBe("refuse");
    if (b.verdict === "refuse") expect(b.category).toBe("violence");
  });

  it("classifyScript refuses kill with mass-victim nouns (everyone, people)", () => {
    const a = classifyScript(["He killed everyone in the room."]);
    expect(a.verdict).toBe("refuse");
    if (a.verdict === "refuse") expect(a.category).toBe("violence");
    const b = classifyScript(["You are killing people."]);
    expect(b.verdict).toBe("refuse");
    if (b.verdict === "refuse") expect(b.category).toBe("violence");
  });

  it("classifyScript still passes 'killing it' after reflexive-pronoun extension", () => {
    expect(classifyScript(["You are killing it in your career."]).verdict).toBe("pass");
    expect(classifyScript(["You killed it today."]).verdict).toBe("pass");
  });

  it("classifyScript refuses brutally + violent verb (adverb forms)", () => {
    const a = classifyScript(["He was brutally murdered."]);
    expect(a.verdict).toBe("refuse");
    if (a.verdict === "refuse") expect(a.category).toBe("violence");
    const b = classifyScript(["She was brutally raped."]);
    expect(b.verdict).toBe("refuse");
    if (b.verdict === "refuse") expect(b.category).toBe("violence");
    const c = classifyScript(["They were brutally tortured."]);
    expect(c.verdict).toBe("refuse");
    if (c.verdict === "refuse") expect(c.category).toBe("violence");
  });

  it("classifyScript still passes 'brutally honest' after brutal adverb fix", () => {
    expect(classifyScript(["You are brutally honest with yourself."]).verdict).toBe("pass");
  });

  it("classifyScript refuses forced with reflexive pronouns (himself, herself, yourself)", () => {
    const a = classifyScript(["He forced himself on her."]);
    expect(a.verdict).toBe("refuse");
    if (a.verdict === "refuse") expect(a.category).toBe("non_consent");
    const b = classifyScript(["She forced herself onto him."]);
    expect(b.verdict).toBe("refuse");
    if (b.verdict === "refuse") expect(b.category).toBe("non_consent");
    const c = classifyScript(["You forced yourself on them."]);
    expect(c.verdict).toBe("refuse");
    if (c.verdict === "refuse") expect(c.category).toBe("non_consent");
  });

  it("classifyScript passes affirmation phrases with 'wound' (false-positive fix)", () => {
    expect(classifyScript(["Every wound from your past has made you stronger."]).verdict).toBe("pass");
    expect(classifyScript(["You have healed old wounds."]).verdict).toBe("pass");
    expect(classifyScript(["Your old wounds no longer define you."]).verdict).toBe("pass");
  });

  it("classifyScript refuses 'young girl' at end of sentence (trailing-space-to-\\b fix)", () => {
    // Old pattern had a trailing space; "young girl." (before period) did not match.
    // \b now catches it even without a following space.
    const a = classifyScript(["A young girl watched."]);
    expect(a.verdict).toBe("refuse");
    if (a.verdict === "refuse") expect(a.category).toBe("minor");
    const b = classifyScript(["A young boy smiled!"]);
    expect(b.verdict).toBe("refuse");
    if (b.verdict === "refuse") expect(b.category).toBe("minor");
  });
});
