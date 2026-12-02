// AT-429: Create button does nothing when pressed.
//
// Root cause: when PAYWALL_ENABLED=true, go() calls create() but never navigates
// synchronously (the navigation is deferred to a useEffect). Meanwhile the button's
// disabled check ignores c.making, so the button stays active and the screen shows
// zero feedback for the full duration of the API call.
//
// Fix: add making to the disabled condition and change the label to "Creating…" while
// in flight. The derived state lives in createButtonProps() so it is testable here.
//
// AT-1..3 fail before createButtonProps is exported from lib/createGate.
import { describe, it, expect } from "vitest";
import { createButtonProps } from "@/lib/createGate";

describe("AT-429: Create button shows feedback while making (#429)", () => {
  it("AT-1: button is enabled and shows the normal label when the form is ready", () => {
    const p = createButtonProps("I am calm and confident", false, false);
    expect(p.disabled).toBe(false);
    expect(p.label).toBe("Create my manifestation");
  });

  it("AT-2: button is disabled while a request is in flight (making=true)", () => {
    // Before fix: making was not checked; button stayed enabled → double-taps spent
    // extra free creations and started duplicate API calls.
    const p = createButtonProps("I am calm and confident", false, true);
    expect(p.disabled).toBe(true);
  });

  it("AT-3: button shows 'Creating…' while making — feedback replaces silence", () => {
    // Before fix: label stayed "Create my manifestation" with no visible change;
    // the user saw no sign that their tap was received.
    const p = createButtonProps("I am calm and confident", false, true);
    expect(p.label).toBe("Creating…");
  });

  it("AT-4: button is disabled while the account is still being checked", () => {
    expect(createButtonProps("I am calm and confident", true, false).disabled).toBe(true);
  });

  it("AT-5: button is disabled when the want text is empty or whitespace-only", () => {
    expect(createButtonProps("", false, false).disabled).toBe(true);
    expect(createButtonProps("   ", false, false).disabled).toBe(true);
  });

  it("AT-6: making=true disables the button even when other fields allow creation", () => {
    // This is the regression guard: a signed-in user with text typed and no checking
    // should still see the button disabled during the API call.
    expect(createButtonProps("I deserve love", false, true).disabled).toBe(true);
    expect(createButtonProps("I deserve love", false, true).label).toBe("Creating…");
  });
});
