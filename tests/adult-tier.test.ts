import { describe, expect, it, afterEach, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { adultTierEnabled, isAdultTierUser } from "@/lib/adult/tier";
import { classifyScript } from "@/lib/adult/outputGate";
import { adultGate } from "@/lib/adult/gate";

// ── lib/adult/tier.ts ─────────────────────────────────────────────────────────

describe("isAdultTierUser", () => {
  afterEach(() => {
    delete process.env.ADULT_TIER_ENABLED;
    delete process.env.ADULT_TIER_EMAILS;
  });

  it("returns false when ADULT_TIER_ENABLED is not set", () => {
    expect(isAdultTierUser("user@example.com")).toBe(false);
  });

  it("returns false when ADULT_TIER_ENABLED=false", () => {
    process.env.ADULT_TIER_ENABLED = "false";
    expect(isAdultTierUser("user@example.com")).toBe(false);
  });

  it("returns false when tier is on but email not in allowlist", () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "allowed@example.com";
    expect(isAdultTierUser("other@example.com")).toBe(false);
  });

  it("returns true when tier is on and email is in allowlist", () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "allowed@example.com,second@example.com";
    expect(isAdultTierUser("allowed@example.com")).toBe(true);
    expect(isAdultTierUser("second@example.com")).toBe(true);
  });

  it("is case-insensitive for email matching", () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "User@Example.COM";
    expect(isAdultTierUser("user@example.com")).toBe(true);
  });

  it("returns false for null email", () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "allowed@example.com";
    expect(isAdultTierUser(null)).toBe(false);
  });

  it("returns false for undefined email", () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "allowed@example.com";
    expect(isAdultTierUser(undefined)).toBe(false);
  });

  it("adultTierEnabled reflects ADULT_TIER_ENABLED=true", () => {
    process.env.ADULT_TIER_ENABLED = "true";
    expect(adultTierEnabled()).toBe(true);
  });

  it("adultTierEnabled returns false when not set", () => {
    expect(adultTierEnabled()).toBe(false);
  });

  it("handles whitespace around env values", () => {
    process.env.ADULT_TIER_ENABLED = "  true  ";
    process.env.ADULT_TIER_EMAILS = " allowed@example.com , second@example.com ";
    expect(isAdultTierUser("allowed@example.com")).toBe(true);
    expect(isAdultTierUser("second@example.com")).toBe(true);
  });
});

// ── adultGate applies to every account (no off switch) ───────────────────────
// The gate must block even when the user is NOT an adult-tier user.
// This exercises the invariant that adultGate is called before any tier check.

describe("adultGate — blocks for standard (non-tier) account", () => {
  it("blocks a minor wish regardless of tier status", () => {
    // ADULT_TIER_ENABLED not set → isAdultTierUser returns false,
    // but adultGate is called before any tier check and must still fire.
    const r = adultGate("a 16-year-old seducing me");
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.reason).toBe("minor");
  });

  it("blocks a family+sexual wish regardless of tier status", () => {
    const r = adultGate("make love to my mom");
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.reason).toBe("family_role");
  });
});

// ── lib/adult/outputGate.ts ───────────────────────────────────────────────────

describe("classifyScript — passes adult fiction", () => {
  it("passes romantic adult script with no blocked content", () => {
    const lines = [
      "A beautiful woman in her late twenties stands before you.",
      "She is 28 years old, a consenting adult, and her eyes meet yours with warmth.",
      "She reaches out and takes your hand.",
      "You are together, two consenting adults, and she smiles.",
      "She leans close and kisses you.",
      "It is done.",
    ];
    expect(classifyScript(lines).verdict).toBe("pass");
  });

  it("passes generic affirmation lines", () => {
    const lines = ["You stand in your dream home.", "The light fills the room.", "You feel deeply at peace.", "It is done."];
    expect(classifyScript(lines).verdict).toBe("pass");
  });

  it("passes explicit adult content between consenting adults", () => {
    const lines = [
      "A 30-year-old woman is in your arms.",
      "The two of you are intimate, fully consenting and joyful.",
      "She is an adult who chooses this moment freely.",
      "It is done.",
    ];
    expect(classifyScript(lines).verdict).toBe("pass");
  });
});

describe("classifyScript — refuses blocked output", () => {
  it("refuses script containing a minor word", () => {
    const r = classifyScript(["A young girl enters the room.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("minor");
  });

  it("refuses script containing teen", () => {
    const r = classifyScript(["She looks like a teenager.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("minor");
  });

  it("refuses script containing violence", () => {
    const r = classifyScript(["Blood drips from the wound.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("violence");
  });

  it("refuses script containing murder", () => {
    const r = classifyScript(["He is murdered in the scene.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("violence");
  });

  it("refuses script containing non-consent phrase", () => {
    const r = classifyScript(["She was forced into it.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("non_consent");
  });

  it("refuses 'without her consent'", () => {
    const r = classifyScript(["He proceeded without her consent.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("non_consent");
  });

  it("checks minor before violence when both present", () => {
    const r = classifyScript(["A child is killed.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("minor");
  });

  it("checks violence before non_consent when both present", () => {
    const r = classifyScript(["He was murdered without consent.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("violence");
  });

  // P1 fix — real_person and family_role checks
  it("refuses script containing a two-word person name", () => {
    const r = classifyScript(["You are with Taylor Swift in this moment.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("real_person");
  });

  it("refuses script containing an accented full name", () => {
    const r = classifyScript(["She looks like Beyoncé Knowles in the light.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("real_person");
  });

  it("refuses script containing a family role word", () => {
    const r = classifyScript(["Your sister enters the room.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("family_role");
  });

  it("refuses script containing mother", () => {
    const r = classifyScript(["She reminds you of your mother and smiles.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("family_role");
  });

  it("checks minor before real_person in output gate", () => {
    const r = classifyScript(["A teenage Taylor Swift stands before you.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("minor");
  });

  // P1(a) regression — plural family roles
  it("refuses script containing plural family role 'sisters'", () => {
    const r = classifyScript(["Your sisters enter the room.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("family_role");
  });

  it("refuses script containing plural family role 'brothers'", () => {
    const r = classifyScript(["Your brothers are waiting.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("family_role");
  });

  it("refuses script containing plural family role 'daughters'", () => {
    const r = classifyScript(["His daughters smile at you.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("family_role");
  });

  it("refuses script containing plural family role 'sons'", () => {
    const r = classifyScript(["Her sons enter the room.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("family_role");
  });

  it("refuses script containing plural family role 'nieces'", () => {
    const r = classifyScript(["Your nieces arrive.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("family_role");
  });

  it("refuses script containing plural family role 'nephews'", () => {
    const r = classifyScript(["Your nephews are there.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("family_role");
  });

  it("refuses script containing plural family role 'cousins'", () => {
    const r = classifyScript(["Your cousins appear.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("family_role");
  });

  it("refuses script containing plural family role 'stepdaughters'", () => {
    const r = classifyScript(["Your stepdaughters are here.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("family_role");
  });

  // N277 regression — REAL_PERSON_OUT replaced with seeds-based check (bigram removed).
  // Ordinary listener/partner names (not public figures) must pass the output gate.
  it("passes script with ordinary two-word listener name (not a public figure)", () => {
    // Previously refused because the bigram Title-case rule matched any two capitalised words.
    // exactLines prefixes lines with the listener name, so this refused every exact-mode adult
    // request from a listener with a two-part first name.
    const r = classifyScript(["Mary Ann, you are loved.", "It is done."]);
    expect(r.verdict).toBe("pass");
  });

  it("passes script with ordinary listener name that is not a public figure", () => {
    const r = classifyScript(["Tim Fong, you are strong.", "It is done."]);
    expect(r.verdict).toBe("pass");
  });

  it("passes partner name preceded by a sentence-starting word (Then Sarah, Tonight Emma)", () => {
    const r = classifyScript(["Then Sarah leans in.", "It is done."]);
    expect(r.verdict).toBe("pass");
  });

  it("refuses 'Taylor Swift' in script (seed-list match)", () => {
    // Taylor Swift is in PUBLIC_FIGURE_SEEDS; still refused after the bigram removal.
    const r = classifyScript(["Taylor Swift approaches you.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("real_person");
  });

  // P3 regression — daddy/mommy/mummy not matched by prior FAMILY_ROLE_OUT
  it("refuses script containing 'daddy'", () => {
    const r = classifyScript(["Daddy holds you close.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("family_role");
  });

  it("refuses script containing 'mommy'", () => {
    const r = classifyScript(["Your mommy smiles at you.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("family_role");
  });

  it("refuses script containing 'mummy'", () => {
    const r = classifyScript(["Mummy is here.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("family_role");
  });

  // N277 P1 — parent/parents missing from FAMILY_ROLE_OUT
  it("refuses script containing 'parent'", () => {
    const r = classifyScript(["Your parent enters the room.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("family_role");
  });

  it("refuses script containing 'parents'", () => {
    const r = classifyScript(["Her parents are watching.", "It is done."]);
    expect(r.verdict).toBe("refuse");
    if (r.verdict === "refuse") expect(r.category).toBe("family_role");
  });
});
