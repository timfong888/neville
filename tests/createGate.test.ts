import { describe, expect, it } from "vitest";
import type { AccountState } from "@/lib/api/client";
import { canCreate, createAccess, createButtonProps, createDisabledWhileCreditsLoading, freeNote, freeNoteFor, gateCard, isSignedIn, showResetDemo } from "@/lib/createGate";

const user = { id: "u1", name: "Tim", email: "t@example.com", image: null };
const on = (u: AccountState["user"]): AccountState => ({ enabled: true, user: u });

describe("who is signed in (#164)", () => {
  it("is signed in only with accounts on and a user", () => {
    expect(isSignedIn(on(user))).toBe(true);
  });
  it("is signed out with no user, accounts off, or nothing known yet", () => {
    expect(isSignedIn(on(null))).toBe(false);
    expect(isSignedIn({ enabled: false, user })).toBe(false);
    expect(isSignedIn(null)).toBe(false);
  });
});

describe("the card shown when the free creations are used up (#164)", () => {
  it("signed out: the sign-up card with its link, as before", () => {
    expect(gateCard(false)).toEqual({
      title: "Keep this, in a voice you choose",
      body: "A free account saves your manifestations and plays them back to back, on any device.",
      link: { label: "Create a free account", href: "/account" },
    });
  });
  it("signed in: no card at all, so no sign-up link", () => {
    expect(gateCard(true)).toBeNull();
  });
});

describe("who may create (#164)", () => {
  it("signed out: two free creations on this device, then refused", () => {
    expect(canCreate(false, 0)).toBe(true);
    expect(canCreate(false, 1)).toBe(true);
    expect(canCreate(false, 2)).toBe(false);
    expect(canCreate(false, 9)).toBe(false);
  });
  it("signed in: the device count never refuses", () => {
    expect(canCreate(true, 0)).toBe(true);
    expect(canCreate(true, 2)).toBe(true);
    expect(canCreate(true, 50)).toBe(true);
  });
});

describe("the free-creations line (#164)", () => {
  it("signed out: the count, or that they are used", () => {
    expect(freeNote(false, 1)).toBe("1 free creation left without an account.");
    expect(freeNote(false, 2)).toBe("You have used your free creations. Create a free account to keep going.");
  });
  it("signed in: no line about free creations", () => {
    expect(freeNote(true, 5)).toBe("");
  });
});

describe("Reset demo (#164)", () => {
  it("shows in development builds once something was used", () => {
    expect(showResetDemo(true, 1)).toBe(true);
  });
  it("is hidden in any other build", () => {
    expect(showResetDemo(false, 1)).toBe(false);
  });
  it("is hidden when nothing was used", () => {
    expect(showResetDemo(true, 0)).toBe(false);
  });
});

describe("Create before the account lookup returns (#164)", () => {
  it("waits: it is neither allowed nor blocked while the lookup is pending", () => {
    expect(createAccess(null, false, 0)).toBe("checking");
    expect(createAccess(null, false, 9)).toBe("checking");
  });
  it("signed in: allowed whatever the device count", () => {
    expect(createAccess(on(user), true, 9)).toBe("allowed");
  });
  it("signed out: the device count decides, with the exact limit", () => {
    expect(createAccess(on(null), true, 1)).toBe("allowed");
    expect(createAccess(on(null), true, 2)).toBe("blocked");
  });
  it("a lookup that failed falls back to the device count, not to waiting forever", () => {
    expect(createAccess(null, true, 0)).toBe("allowed");
    expect(createAccess(null, true, 2)).toBe("blocked");
  });
  it("a known answer is kept while a newer lookup is pending", () => {
    expect(createAccess(on(user), false, 9)).toBe("allowed");
  });
});

describe("the free-creations line while the account is unknown (#164)", () => {
  it("shows nothing while checking, so a signed-in user never sees the sign-up line", () => {
    expect(freeNoteFor("checking", false, 2)).toBe("");
    expect(freeNoteFor("checking", false, 0)).toBe("");
  });
  it("otherwise says what freeNote says", () => {
    expect(freeNoteFor("allowed", false, 1)).toBe(freeNote(false, 1));
    expect(freeNoteFor("blocked", false, 2)).toBe(freeNote(false, 2));
    expect(freeNoteFor("allowed", true, 5)).toBe("");
  });
});

describe("createDisabledWhileCreditsLoading — fetch failure must never permanently lock (P1 fix)", () => {
  it("returns false when fetch failed so user is never stuck with no way out", () => {
    // fetchFailed=true means the credits API returned 503 or a network error; fall through
    // to server-side charge() enforcement rather than leaving the button permanently disabled.
    expect(createDisabledWhileCreditsLoading(null, true, true, true)).toBe(false);
  });

  it("returns true while still loading (fetch has not failed or resolved)", () => {
    expect(createDisabledWhileCreditsLoading(null, true, true, false)).toBe(true);
    expect(createDisabledWhileCreditsLoading(null, true, true)).toBe(true);
  });

  it("returns false once credits load successfully", () => {
    const credits = { balance: 2, unlimited: false, paywallEnabled: true, signInRequired: false, packs: [] };
    expect(createDisabledWhileCreditsLoading(credits, true, true)).toBe(false);
  });

  it("never blocks a signed-out user regardless of fetch status", () => {
    expect(createDisabledWhileCreditsLoading(null, false, true, false)).toBe(false);
    expect(createDisabledWhileCreditsLoading(null, false, true, true)).toBe(false);
  });
});

describe("createButtonProps — Upgrade to Record (#644)", () => {
  it("shows 'Upgrade to Record' and is enabled when needsUpgrade is true (zero credits)", () => {
    // Regression: without the needsUpgrade branch this returns "Create my manifestation" disabled:true
    expect(createButtonProps("", false, false, true)).toEqual({ label: "Upgrade to Record", disabled: false });
  });

  it("'Upgrade to Record' is enabled regardless of want content", () => {
    expect(createButtonProps("my wish", false, false, true)).toEqual({ label: "Upgrade to Record", disabled: false });
  });

  it("shows the normal label when needsUpgrade is false (credits available)", () => {
    expect(createButtonProps("my wish", false, false, false)).toEqual({ label: "Create my manifestation", disabled: false });
  });

  it("is disabled when want is empty and not upgrading", () => {
    expect(createButtonProps("", false, false, false)).toEqual({ label: "Create my manifestation", disabled: true });
    expect(createButtonProps("", false, false)).toEqual({ label: "Create my manifestation", disabled: true });
  });

  it("shows Creating… and disables when making=true (not affected by upgrade flag)", () => {
    expect(createButtonProps("my wish", false, true, false)).toEqual({ label: "Creating…", disabled: true });
  });
});
