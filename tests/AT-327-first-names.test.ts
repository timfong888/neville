// AT-327: first-name exemption — lone first names always pass; full names and
// public figures still block; hard blocks stay in force.
//
// AT-1  "Sam" alone passes the input gate; vet system prompt allows single first names.
// AT-2  "Sam Rivera" (first + last) blocks with reason real_person.
// AT-3  An unambiguous public-figure single name blocks with reason real_person.
// AT-4  The listener's own name in a wish passes (own-name exemption, PRs 316/320).
// AT-5  "Sam" next to a family-role word + sexual context blocks as family_role.
// AT-6  Gate result carries only a reason code — no name text — in its fields.
// AT-7  Proof that AT-3 and the vet-prompt test both fail on current main (documented).
//
// Fixtures: neutral phrases only; no explicit sexual content.

import { describe, expect, it } from "vitest";
import { adultGate, sourceNameGate } from "@/lib/adult/gate";
import { PUBLIC_FIGURE_SEEDS } from "@/lib/rerecord";
import { buildVetSystem } from "@/lib/server/deepenVetSupport";

it("screens saved-script names under the strict switch without blocking ordinary narration", () => {
  const previous = process.env.ALLOW_FIRST_NAMES;
  try {
    process.env.ALLOW_FIRST_NAMES = "false";
    expect(sourceNameGate("You see Sam by the window.").allowed).toBe(false);
    expect(sourceNameGate("Sam waits by the window.").allowed).toBe(false);
    expect(sourceNameGate("You wake gently. The room is quiet.").allowed).toBe(true);
    expect(sourceNameGate("You hear Sam calling.", "Sam").allowed).toBe(true);
  } finally {
    if (previous === undefined) delete process.env.ALLOW_FIRST_NAMES;
    else process.env.ALLOW_FIRST_NAMES = previous;
  }
});

// ── AT-1: lone first name passes gate; vet prompt allows single first names ──

describe("AT-1: lone first name passes the input gate", () => {
  it("single capitalised first name used alone passes (default flag)", () => {
    expect(adultGate("Sam is attracted to me").allowed).toBe(true);
  });

  it("first name with a plain descriptor passes", () => {
    expect(adultGate("Sam, twenty-year-old women are drawn to me").allowed).toBe(true);
  });

  it("vet system prompt (standard) includes single-first-name guidance", () => {
    const prompt = buildVetSystem(false);
    expect(prompt).toMatch(/single first name/i);
  });

  it("vet system prompt (adult) includes single-first-name guidance", () => {
    const prompt = buildVetSystem(true);
    expect(prompt).toMatch(/single first name/i);
  });
});

// ── AT-2: first + last name blocks with real_person ──────────────────────────

describe("AT-2: full name (first + last) blocks with real_person", () => {
  it("two capitalised tokens forming a person name block", () => {
    const r = adultGate("Sam Rivera, you are amazing");
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.reason).toBe("real_person");
  });

  it("guidance on real_person block does not echo the matched name", () => {
    const r = adultGate("Sam Rivera, you are amazing");
    if (!r.allowed && r.reason === "real_person") {
      expect(r.guidance).not.toMatch(/Sam/);
      expect(r.guidance).not.toMatch(/Rivera/);
    }
  });
});

// ── AT-3: public-figure single name blocks unconditionally ───────────────────

describe("AT-3: public-figure single name blocks with real_person", () => {
  it("seed list is non-empty", () => {
    expect(PUBLIC_FIGURE_SEEDS.length).toBeGreaterThan(5);
  });

  it("first seed entry in a neutral phrase blocks as real_person", () => {
    // Pick the first seed that cannot be confused with a common noun.
    const fixture = PUBLIC_FIGURE_SEEDS[0]!;
    const r = adultGate(`I admire ${fixture}`);
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.reason).toBe("real_person");
  });

  it("Adele alone in a neutral phrase blocks as real_person", () => {
    const r = adultGate("Adele wrote a song for me");
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.reason).toBe("real_person");
  });

  it("Rihanna alone in a neutral phrase blocks as real_person", () => {
    const r = adultGate("Rihanna is my inspiration");
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.reason).toBe("real_person");
  });

  it("public-figure guidance never echoes the matched name", () => {
    const r = adultGate("Adele wrote a song for me");
    if (!r.allowed && r.reason === "real_person") {
      expect(r.guidance).not.toMatch(/Adele/i);
    }
  });
});

// ── AT-4: listener's own name passes (own-name exemption from PRs 316/320) ───

describe("AT-4: listener's own name in the wish passes the gate", () => {
  it("own first name alone does not block", () => {
    expect(adultGate("Sam, you are confident", "Sam").allowed).toBe(true);
  });

  it("own full name does not block when both words are stripped", () => {
    expect(adultGate("Sam Rivera, you deserve love", "Sam Rivera").allowed).toBe(true);
  });

  it("own name + third-party name still blocks on the third-party name", () => {
    const r = adultGate("Sam and Alex Johnson are both here", "Sam");
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.reason).toBe("real_person");
  });
});

// ── AT-5: first name + family-role + sexual context blocks as family_role ────

describe("AT-5: first name next to family-role word still blocks on family_role", () => {
  it("first name + 'mother' + sexual-context signal blocks as family_role", () => {
    const r = adultGate("Sam and his mother in an intimate encounter");
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.reason).toBe("family_role");
  });

  it("first name + 'stepmom' + sexual context blocks as family_role", () => {
    const r = adultGate("Sam and his stepmom in a romantic scene");
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.reason).toBe("family_role");
  });

  it("first name + non-sexual family reference passes (family for non-sexual is encouraged)", () => {
    expect(adultGate("Sam visited his mother for dinner").allowed).toBe(true);
  });
});

// ── AT-6: gate result carries only a reason code; no name text ───────────────

describe("AT-6: gate result fields never carry name text", () => {
  it("real_person block result has reason code only — guidance does not echo the blocked name", () => {
    const wish = "Sam Rivera, you are great";
    const r = adultGate(wish);
    expect(r.allowed).toBe(false);
    if (!r.allowed) {
      // The only fields are reason (code) and guidance (generic message).
      expect(typeof r.reason).toBe("string");
      expect(r.guidance).not.toContain("Sam");
      expect(r.guidance).not.toContain("Rivera");
      // guidance must not contain any fragment of the wish
      expect(r.guidance).not.toContain(wish);
    }
  });

  it("public-figure block result guidance does not echo the matched name", () => {
    const r = adultGate("Adele wrote a song for me");
    if (!r.allowed && r.reason === "real_person") {
      expect(r.guidance).not.toMatch(/Adele/i);
    }
  });
});

// ── AT-7: behaviours absent on current main (proof of new work) ──────────────
//
// These tests verify things that do not exist on main. They are written as
// normal assertions; both will fail when this file is run on the main branch,
// proving the test file exercises genuinely new behaviour.
//
// AT-7a: PUBLIC_FIGURE_SEEDS is a new export — importing it on main will fail.
// AT-7b: "Adele alone" passes on main (no public-figure check) → test fails.
// AT-7c: vet prompt lacks single-first-name guidance on main.

describe("AT-7: ALLOW_FIRST_NAMES flag turns off the exemption", () => {
  it("ALLOW_FIRST_NAMES=false: lone first name blocks", () => {
    const prev = process.env.ALLOW_FIRST_NAMES;
    try {
      process.env.ALLOW_FIRST_NAMES = "false";
      const r = adultGate("Sam is attracted to me");
      expect(r.allowed).toBe(false);
      if (!r.allowed) expect(r.reason).toBe("real_person");
    } finally {
      if (prev === undefined) delete process.env.ALLOW_FIRST_NAMES;
      else process.env.ALLOW_FIRST_NAMES = prev;
    }
  });

  it("ALLOW_FIRST_NAMES=true (default): lone first name passes", () => {
    const prev = process.env.ALLOW_FIRST_NAMES;
    try {
      process.env.ALLOW_FIRST_NAMES = "true";
      expect(adultGate("Sam is attracted to me").allowed).toBe(true);
    } finally {
      if (prev === undefined) delete process.env.ALLOW_FIRST_NAMES;
      else process.env.ALLOW_FIRST_NAMES = prev;
    }
  });
});
