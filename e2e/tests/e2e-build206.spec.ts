/**
 * Neville Build 206 — web E2E suite (Playwright).
 *
 * Runs against `npx expo export --platform web` served locally (port 3337).
 * API calls are intercepted with page.route() — no production data, no real money.
 *
 * Status per step:
 *   ✓ PASSES     — feature already ships; runs on every PR.
 *   ⊙ SKIPPED    — blocked on an open ticket; will un-skip when that PR merges.
 *
 * To add a screenshot artifact, CI collects e2e/screenshots/**.png (see e2e.yml).
 */

import { test, expect } from "playwright/test";
import {
  mockSignedIn,
  mockPurchaseHistory,
  mockFirstSignIn,
  seedLibrary,
  seedLibraryBeforeLoad,
  seedLibraryBeforeLoadWithAudio,
  SEED_MANIFESTATION,
} from "../helpers/mock-api";

// Canonical ticket URLs — update the skip reason below when a ticket merges.
const TICKET = {
  643: "https://github.com/timfong888/neville/issues/643",
  644: "https://github.com/timfong888/neville/issues/644",
  645: "https://github.com/timfong888/neville/issues/645",
  646: "https://github.com/timfong888/neville/issues/646",
};

const SCREENSHOTS = "e2e/screenshots";

// ─── 1. Shell ──────────────────────────────────────────────────────────────

test.describe("1 · app shell", () => {
  test("app renders navigation tabs", async ({ page }) => {
    await mockSignedIn(page);
    await page.goto("/");
    // The Expo web bundle loads and shows the bottom tab bar.
    await expect(page.getByText("Home")).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: `${SCREENSHOTS}/01-shell-tabs.png`, fullPage: false });
  });

  test("sign-in screen shows the app name or entry point", async ({ page }) => {
    // Without mocking auth the app shows the sign-in state — this tests the anonymous shell.
    await page.route("**/api/auth/get-session", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ session: null, user: null }) }),
    );
    await page.route("**/api/account", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ enabled: true, user: null, providers: ["apple"], relaxed: false }),
      }),
    );
    await page.route("**/api/credits", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ balance: 0, unlimited: false, paywallEnabled: false, signInRequired: true, packs: [] }),
      }),
    );
    await page.goto("/");
    // Navigate to the Profile tab where sign-in is offered on web.
    await page.getByText("Profile").click();
    // "Continue with Apple" only renders on web when the user is signed out and canSignIn
    // is true (account.enabled=true, providers includes "apple").
    // This fails if: (a) app JS never loaded, (b) user is signed in, or (c) the entry point moved.
    await expect(page.getByText("Continue with Apple")).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: `${SCREENSHOTS}/02-shell-signed-out.png`, fullPage: false });
  });
});

// ─── 2. Library navigation ─────────────────────────────────────────────────

test.describe("2 · library", () => {
  test("library tab is reachable and renders", async ({ page }) => {
    await mockSignedIn(page);
    await page.goto("/");
    // Seed the library after navigation so localStorage is accessible.
    await seedLibrary(page);
    // Navigate to Library tab.
    await page.getByText("Library").click();
    // The seeded item must be visible — proves the library hook read from localStorage.
    await expect(page.getByText(SEED_MANIFESTATION.title)).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: `${SCREENSHOTS}/03-library-tab.png`, fullPage: false });
  });
});

// ─── 3. N645: pre-built library plays at zero credits ─────────────────────
//    N645 merged via PR #650 (commit 0d084f1) — isLibraryPlayAllowed() always returns true.
//    The play path never checks credits for pre-built library items.

test.describe("3 · N645 · pre-built library plays free", () => {
  test("play button is enabled for a pre-built item when credits are zero", async ({ page }) => {
    await mockSignedIn(page, { balance: 0 });
    // Seed manifest + WAV blob before navigation so voice.current resolves.
    await seedLibraryBeforeLoadWithAudio(page);
    await page.goto(`/library/${SEED_MANIFESTATION.id}`);
    // Confirm we're on the detail screen.
    await expect(page.getByText(SEED_MANIFESTATION.title)).toBeVisible({ timeout: 15_000 });
    // After N645: the Play button in the library transport is enabled at zero credits.
    // Scoped to data-testid="library-play-transport" to avoid the home-tab hero button.
    const transport = page.getByTestId("library-play-transport");
    const playBtn = transport.getByRole("button", { name: /play/i });
    await expect(playBtn).toBeEnabled({ timeout: 15_000 });
    await playBtn.click();
    await page.screenshot({ path: `${SCREENSHOTS}/04-library-plays-free.png`, fullPage: false });
    // The app should start playback (not show a paywall).
    await expect(page.getByText(/paywall|upgrade|purchase/i)).not.toBeVisible();
  });
});

// ─── 4. N644: Upgrade to Record ────────────────────────────────────────────
//    Blocked: https://github.com/timfong888/neville/issues/644
//    Done when: at zero credits the button in library/[id] reads "Upgrade to Record"
//    and tapping it opens the purchase sheet.

test.describe("4 · N644 · Upgrade to Record", () => {
  test('record button reads "Upgrade to Record" at zero credits', async ({ page }) => {
    test.skip(true, `N644 not yet merged — ${TICKET[644]}`);

    await mockSignedIn(page, { balance: 0 });
    // addInitScript seeds localStorage before the app mounts on the detail route.
    await seedLibraryBeforeLoad(page);
    await page.goto(`/library/${SEED_MANIFESTATION.id}`);
    await page.screenshot({
      path: `${SCREENSHOTS}/05-upgrade-to-record-button.png`,
      fullPage: false,
    });
    // After N644: the record button label changes to "Upgrade to Record" when balance is 0.
    await expect(page.getByRole("button", { name: "Upgrade to Record" })).toBeVisible();
    // With credits it still reads the normal label (regression guard).
    // (Tested separately below.)
  });

  test("record button reads normal label when credits are available", async ({ page }) => {
    test.skip(true, `N644 not yet merged — ${TICKET[644]}`);

    await mockSignedIn(page, { balance: 3 });
    await seedLibraryBeforeLoad(page);
    await page.goto(`/library/${SEED_MANIFESTATION.id}`);
    await page.screenshot({
      path: `${SCREENSHOTS}/06-record-with-credits.png`,
      fullPage: false,
    });
    // Label is NOT "Upgrade to Record" when the user has credits.
    await expect(page.getByRole("button", { name: "Upgrade to Record" })).not.toBeVisible();
    await expect(page.getByRole("button", { name: /record/i })).toBeVisible();
  });

  test('tapping "Upgrade to Record" opens the purchase sheet', async ({ page }) => {
    test.skip(true, `N644 not yet merged — ${TICKET[644]}`);

    await mockSignedIn(page, { balance: 0 });
    await seedLibraryBeforeLoad(page);
    await page.goto(`/library/${SEED_MANIFESTATION.id}`);
    await page.getByRole("button", { name: "Upgrade to Record" }).click();
    await page.screenshot({
      path: `${SCREENSHOTS}/07-purchase-sheet-open.png`,
      fullPage: false,
    });
    // Web paywall sheet shows "Get recordings in the iOS app".
    await expect(page.getByText(/Get recordings in the iOS app/i)).toBeVisible();
  });
});

// ─── 5. N643: purchase history ─────────────────────────────────────────────
//    Blocked: https://github.com/timfong888/neville/issues/643
//    Done when: Profile shows each purchase with product name, date and price.
//    A seeded account with two purchases sees two rows.

test.describe("5 · N643 · purchase history", () => {
  test("Profile shows purchase history with two rows", async ({ page }) => {
    test.skip(true, `N643 not yet merged — ${TICKET[643]}`);

    await mockPurchaseHistory(page);
    await page.goto("/");
    await page.getByText("Profile").click();
    await page.screenshot({
      path: `${SCREENSHOTS}/08-purchase-history.png`,
      fullPage: false,
    });
    // After N643: a "Purchases" section is visible.
    await expect(page.getByText(/purchases/i)).toBeVisible();
    // Both purchase rows appear (by product name).
    await expect(page.getByText(/First Recording/i)).toBeVisible();
    await expect(page.getByText(/Pack of 5/i)).toBeVisible();
  });
});

// ─── 6. N646: onboarding ───────────────────────────────────────────────────
//    Blocked: https://github.com/timfong888/neville/issues/646
//    Done when:
//      - first sign-in shows the onboarding screen
//      - returning user does NOT see it again
//      - Profile button always opens it

test.describe("6 · N646 · onboarding", () => {
  test("onboarding screen appears at first sign-in", async ({ page }) => {
    test.skip(true, `N646 not yet merged — ${TICKET[646]}`);

    await mockFirstSignIn(page);
    await page.goto("/");
    await page.screenshot({
      path: `${SCREENSHOTS}/09-onboarding-first-signin.png`,
      fullPage: false,
    });
    // After N646: an onboarding screen is shown — look for welcome copy or a "Get started" CTA.
    await expect(page.getByText(/welcome|get started|how it works/i)).toBeVisible();
  });

  test("returning user does NOT see onboarding again unprompted", async ({ page }) => {
    test.skip(true, `N646 not yet merged — ${TICKET[646]}`);

    await mockSignedIn(page);
    // Mark onboarding as already seen (storage key TBD — update when N646 defines it).
    await page.goto("/");
    await page.evaluate(() => {
      localStorage.setItem("nv_onboarding_seen", "1");
    });
    await page.reload();
    await page.screenshot({
      path: `${SCREENSHOTS}/10-no-onboarding-returning.png`,
      fullPage: false,
    });
    // The onboarding welcome copy should NOT appear.
    await expect(page.getByText(/welcome|get started|how it works/i)).not.toBeVisible();
  });

  test('Profile "Show Onboarding" button reopens onboarding', async ({ page }) => {
    test.skip(true, `N646 not yet merged — ${TICKET[646]}`);

    await mockSignedIn(page);
    await page.goto("/");
    await page.evaluate(() => {
      localStorage.setItem("nv_onboarding_seen", "1");
    });
    await page.getByText("Profile").click();
    await page.screenshot({
      path: `${SCREENSHOTS}/11-profile-onboarding-button.png`,
      fullPage: false,
    });
    // After N646: Profile shows an "Onboarding" or "How it works" button.
    const btn = page.getByRole("button", { name: /onboarding|how it works/i });
    await expect(btn).toBeVisible();
    await btn.click();
    await page.screenshot({
      path: `${SCREENSHOTS}/12-onboarding-reopened.png`,
      fullPage: false,
    });
    await expect(page.getByText(/welcome|get started|how it works/i)).toBeVisible();
  });
});
