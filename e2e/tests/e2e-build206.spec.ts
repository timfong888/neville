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
import { wavFromPcm } from "../../lib/refrain";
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
  test("Home playlist arrow opens the Recording editor", async ({ page }) => {
    await mockSignedIn(page, { balance: 1 });
    await seedOnboardingSeenBeforeLoad(page);
    await page.goto("/");
    // Seed the library after navigation so localStorage is accessible.
    await seedLibrary(page);
    // The Library tab was merged into Home (#763) — the playlist row is now on the Home screen.
    await expect(page.getByTestId("library-item-row").getByText(SEED_MANIFESTATION.title)).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: `${SCREENSHOTS}/03-library-on-home.png`, fullPage: false });
    await page.getByRole("button", { name: "Open details" }).click();
    await expect(page).toHaveURL(new RegExp(`/library/${SEED_MANIFESTATION.id}$`));
    await expect(page.getByRole("tab", { name: "Voice" })).toBeVisible();
    // The stack can keep Home mounted under Recording on web.
    const detailPlay = page.getByRole("button", { name: "Play", exact: true })
      .and(page.locator(':not([data-testid="pinned-player"] *)'));
    await expect(detailPlay).toHaveCount(0);
    await expect(page.getByRole("tab", { name: /^(Session|Music)$/ })).toHaveCount(0);
    await page.getByRole("tab", { name: "Edit" }).click();
    await page.getByRole("button", { name: "Edit full script" }).click();
    await expect(page.getByLabel("Script", { exact: true })).toHaveValue(SEED_MANIFESTATION.lines.join("\n"));
    await expect(page).toHaveURL(new RegExp(`/library/${SEED_MANIFESTATION.id}$`));
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.getByRole("tab", { name: "Edit" })).toBeVisible();
  });
});

// ─── 3. N645: pre-built library plays at zero credits ─────────────────────
//    N645 merged via PR #650 (commit 0d084f1) — isLibraryPlayAllowed() always returns true.
//    The play path never checks credits for pre-built library items.

test.describe("3 · N645 · pre-built library plays free", () => {
  test("play button is enabled for a pre-built item when credits are zero", async ({ page }) => {
    await mockSignedIn(page, { balance: 0 });
    // Seed manifest + WAV blob before navigation so Home can preload playback.
    await seedLibraryBeforeLoadWithAudio(page);
    await seedOnboardingSeenBeforeLoad(page);
    await page.goto("/");
    const player = page.getByTestId("pinned-player");
    const playBtn = player.getByRole("button", { name: "Play", exact: true });
    await expect(playBtn).toBeEnabled({ timeout: 15_000 });
    await playBtn.click();
    await expect(player.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
    await page.screenshot({ path: `${SCREENSHOTS}/04-library-plays-free.png`, fullPage: false });
    // The app should start playback (not show a paywall).
    await expect(page.getByText(/paywall|upgrade|purchase/i)).not.toBeVisible();
  });
});

test("Now playing on Settings returns paused Repeat One playback to Home", async ({ page }) => {
  await mockSignedIn(page);
  await seedLibraryBeforeLoadWithAudio(page);
  await seedOnboardingSeenBeforeLoad(page);
  await page.addInitScript(() => localStorage.setItem("nvn_loop", "one"));
  await page.goto("/");
  const player = page.getByTestId("pinned-player");
  await expect(player.getByRole("button", { name: "Repeat: one" })).toBeVisible();
  await player.getByRole("button", { name: "Play", exact: true }).click();
  await player.getByRole("button", { name: "Pause", exact: true }).click();

  await page.getByRole("tab", { name: /Settings/ }).click();
  await page.getByRole("link", { name: `Now playing: ${SEED_MANIFESTATION.title}` }).click();
  await expect(page).toHaveURL("/");
  await player.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(player.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
});

test("Home playback uses the replacement audio after a Sleep re-record", async ({ page }) => {
  await mockSignedIn(page, { balance: 2 });
  await seedLibraryBeforeLoadWithAudio(page);
  await seedOnboardingSeenBeforeLoad(page);
  // See what the real audio element starts, including browser blob copies.
  const played: number[] = [];
  await page.exposeFunction("reportPlayedDuration", (duration: number) => { played.push(duration); });
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = async function () {
      const src = this.src;
      await play.call(this);
      if (this.src === src && Number.isFinite(this.duration)) {
        void (window as Window & { reportPlayedDuration?(duration: number): Promise<void> }).reportPlayedDuration?.(this.duration);
      }
    };
  });
  const rate = 22050;
  const replacementSeconds = 4;
  await page.route("**/api/rerecord", async (route) => {
    const { tone, voiceId } = route.request().postDataJSON();
    expect(tone).toBe("sleep");
    await route.fulfill({
      contentType: "audio/wav",
      headers: { "X-Voice-Id": voiceId, "X-Credits-Balance": "1" },
      body: Buffer.from(wavFromPcm(new Int16Array(rate * replacementSeconds), rate)),
    });
  });
  await page.goto("/");
  const player = page.getByTestId("pinned-player");
  const play = player.getByRole("button", { name: "Play", exact: true });
  await play.click();
  // The original fixture is one sample long. Warm Home's cached playback before replacing it.
  await expect.poll(() => played.some(duration => duration > 0 && duration < 0.001)).toBe(true);
  await page.getByRole("button", { name: "Open details" }).click();
  const voice = page.getByRole("button", { name: /^Voice: / });
  for (const header of [voice, page.getByRole("button", { name: /^Speed: / }), page.getByRole("button", { name: /^Pauses: / })]) {
    await expect(header).toHaveAttribute("aria-expanded", "false");
  }
  await voice.click();
  await expect(page.getByRole("radiogroup", { name: "Gender filter" })).toBeVisible();
  await expect(page.getByRole("radiogroup", { name: "Pitch filter" })).toBeVisible();
  await expect(page.getByText(/Choose a voice/i)).toHaveCount(0);
  await page.getByRole("radio", { name: /Sleep/ }).click();
  await page.getByRole("button", { name: /^Re-Record(?: · 1 recording)?$/ }).click();
  await expect.poll(() => played.includes(replacementSeconds)).toBe(true);

  await page.getByRole("tab", { name: /Profile/ }).click();
  await page.getByRole("link", { name: `Now playing: ${SEED_MANIFESTATION.title}` }).click();
  await expect(page).toHaveURL("/");
  // Wait for re-record autoplay to finish, then start a fresh job on Home.
  await expect(play).toBeEnabled();
  const before = played.length;
  await play.click();
  await expect.poll(() => played.slice(before).find(duration => duration !== 0.1)).toBe(replacementSeconds);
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
