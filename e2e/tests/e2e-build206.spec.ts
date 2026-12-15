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
  seedLibraryBeforeLoadWithAudio,
  seedOnboardingSeenBeforeLoad,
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
    await seedOnboardingSeenBeforeLoad(page);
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
    await seedOnboardingSeenBeforeLoad(page);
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
    await seedOnboardingSeenBeforeLoad(page);
    await page.goto("/");
    // Seed the library after navigation so localStorage is accessible.
    await seedLibrary(page);
    // Navigate to Library tab.
    await page.getByText("Library").click();
    // Scoped to library-item-row to avoid matching the home-tab playlist row with the same title.
    await expect(page.getByTestId("library-item-row").getByText(SEED_MANIFESTATION.title)).toBeVisible({ timeout: 15_000 });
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
    await seedOnboardingSeenBeforeLoad(page);
    await page.goto(`/library/${SEED_MANIFESTATION.id}`);
    // Confirm we're on the detail screen: the transport container is unique to this route.
    await expect(page.getByTestId("library-play-transport")).toBeVisible({ timeout: 15_000 });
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
//    Merged via PR #654 (commit 57586d5) — createButtonProps returns "Upgrade to Record"
//    when PAYWALL_ENABLED && signedIn && needsRecordingFirst(credits).
//    The CTA lives on the Create screen (create/index.tsx), not library/[id].

test.describe("4 · N644 · Upgrade to Record", () => {
  test('create button reads "Upgrade to Record" at zero credits', async ({ page }) => {
    await mockSignedIn(page, { balance: 0 });
    await page.goto("/create");
    await page.screenshot({
      path: `${SCREENSHOTS}/05-upgrade-to-record-button.png`,
      fullPage: false,
    });
    // After N644: createButtonProps returns "Upgrade to Record" when balance ≤ 0.
    await expect(page.getByRole("button", { name: "Upgrade to Record" })).toBeVisible({ timeout: 15_000 });
  });

  test("create button reads normal label when credits are available", async ({ page }) => {
    await mockSignedIn(page, { balance: 3 });
    await page.goto("/create");
    await page.screenshot({
      path: `${SCREENSHOTS}/06-record-with-credits.png`,
      fullPage: false,
    });
    // Label is NOT "Upgrade to Record" when the user has credits.
    await expect(page.getByRole("button", { name: "Upgrade to Record" })).not.toBeVisible({ timeout: 15_000 });
    // Normal CTA is present (may be disabled while want is empty — visual check only).
    await expect(page.getByRole("button", { name: "Create my manifestation" })).toBeVisible({ timeout: 15_000 });
  });

  test('tapping "Upgrade to Record" opens the purchase sheet', async ({ page }) => {
    await mockSignedIn(page, { balance: 0 });
    await seedOnboardingSeenBeforeLoad(page);
    await page.goto("/create");
    const upgradeBtn = page.getByRole("button", { name: "Upgrade to Record" });
    await expect(upgradeBtn).toBeVisible({ timeout: 15_000 });
    await upgradeBtn.click();
    await page.screenshot({
      path: `${SCREENSHOTS}/07-purchase-sheet-open.png`,
      fullPage: false,
    });
    // Web paywall sheet shows "Get recordings in the iOS app".
    await expect(page.getByText(/Get recordings in the iOS app/i)).toBeVisible({ timeout: 15_000 });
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
//    Merged: N646 retargeted onboarding to first device open (not first sign-in).
//    - Fresh device sees onboarding on first visit regardless of sign-in state.
//    - Returning device does NOT see it again.
//    - Profile "Onboarding" button always reopens it.

test.describe("6 · N646 · onboarding", () => {
  test("fresh device sees onboarding on first visit", async ({ page }) => {
    // Fresh device: no nv_onboarded_v1 key — mockFirstSignIn does NOT seed the flag.
    await mockFirstSignIn(page);
    await page.goto("/");
    await page.screenshot({
      path: `${SCREENSHOTS}/09-onboarding-first-visit.png`,
      fullPage: false,
    });
    // The onboarding sheet shows on first visit — step counter is visible.
    await expect(page.getByText("Step 1 of 4")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Say what you want")).toBeVisible({ timeout: 15_000 });
  });

  test("returning device does NOT see onboarding again unprompted", async ({ page }) => {
    await mockSignedIn(page);
    // Seed the seen flag before load — simulates a device that already finished onboarding.
    await seedOnboardingSeenBeforeLoad(page);
    await page.goto("/");
    await page.screenshot({
      path: `${SCREENSHOTS}/10-no-onboarding-returning.png`,
      fullPage: false,
    });
    // Onboarding step counter must NOT appear.
    await expect(page.getByText("Step 1 of 4")).not.toBeVisible({ timeout: 10_000 });
  });

  test('Profile "Onboarding" button reopens onboarding', async ({ page }) => {
    await mockSignedIn(page);
    // Already seen on this device — the overlay is suppressed.
    await seedOnboardingSeenBeforeLoad(page);
    await page.goto("/");
    await page.getByText("Profile").click();
    await page.screenshot({
      path: `${SCREENSHOTS}/11-profile-onboarding-button.png`,
      fullPage: false,
    });
    // Profile shows an "Onboarding" button (label set in account/page.tsx).
    const btn = page.getByRole("button", { name: /^onboarding$/i });
    await expect(btn).toBeVisible({ timeout: 15_000 });
    await btn.click();
    await page.screenshot({
      path: `${SCREENSHOTS}/12-onboarding-reopened.png`,
      fullPage: false,
    });
    // Onboarding sheet re-opens from the button press.
    await expect(page.getByText("Step 1 of 4")).toBeVisible({ timeout: 15_000 });
  });
});
