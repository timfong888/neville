import type { Page } from "playwright/test";

// ─── Shared test data ────────────────────────────────────────────────────────

export const TEST_USER = {
  id: "e2e-test-user-id",
  name: "E2E Tester",
  email: "e2e-test@neville.test",
  image: null,
};

export const TEST_SESSION = {
  id: "e2e-test-session-id",
  token: "e2e-test-token",
  userId: TEST_USER.id,
  expiresAt: "2027-12-31T00:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

/** A minimal pre-built library item with audio so play/record tests have a target. */
export const SEED_MANIFESTATION = {
  id: "e2e-prebuilt-001",
  title: "I Am Confident",
  want: "confidence and clarity",
  firstName: "Tester",
  lines: ["I am confident.", "I am clear.", "I am ready."],
  voiceId: "v-test",
  voiceName: "Test Voice",
  hasAudio: true,
  createdAt: 1700000000000,
  updatedAt: 1700000000000,
};

// ─── API mocks ───────────────────────────────────────────────────────────────

/**
 * Mock a signed-in user: account, session, and credits with the given balance.
 * Call before `page.goto()` so the interceptors are active from the first request.
 */
export async function mockSignedIn(
  page: Page,
  opts: { balance?: number; unlimited?: boolean } = {},
): Promise<void> {
  const { balance = 0, unlimited = false } = opts;

  // better-auth session check
  await page.route("**/api/auth/get-session", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ session: TEST_SESSION, user: TEST_USER }),
    }),
  );

  // /api/account
  await page.route("**/api/account", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        enabled: true,
        user: TEST_USER,
        providers: ["apple"],
        relaxed: false,
      }),
    }),
  );

  // /api/credits
  await page.route("**/api/credits", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        balance,
        unlimited,
        paywallEnabled: true,
        signInRequired: false,
        packs: [
          { id: "first_recording", credits: 1, price: "$2.99" },
          { id: "pack5", credits: 5, price: "$9.99" },
        ],
        madeCount: 0,
        hasPurchased: false,
      }),
    }),
  );

  // /api/voices — empty list; not needed for e2e scenarios
  await page.route("**/api/voices", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ voices: [], default: "" }),
    }),
  );
}

/**
 * Seed localStorage after page.goto() — use in tests that navigate via the tab bar.
 * Do NOT call before page.goto(): localStorage is inaccessible on about:blank.
 */
export async function seedLibrary(page: Page): Promise<void> {
  await page.evaluate((m) => {
    const lib = { manifestations: [m], playlists: [] };
    localStorage.setItem("nv_library_v1", JSON.stringify(lib));
  }, SEED_MANIFESTATION);
}

/**
 * Seed localStorage via addInitScript, before the first page.goto().
 * Use in tests that navigate directly to a detail route (/library/<id>) and need the
 * library data to be present when the app mounts on that URL.
 */
export async function seedLibraryBeforeLoad(page: Page): Promise<void> {
  await page.addInitScript((m) => {
    const lib = { manifestations: [m], playlists: [] };
    localStorage.setItem("nv_library_v1", JSON.stringify(lib));
  }, SEED_MANIFESTATION);
}

/**
 * Mock two completed purchases in /api/credits so the purchase-history row appears.
 * Used by the N643 test; the backend format is TBD — update when N643 defines the shape.
 */
export async function mockPurchaseHistory(page: Page): Promise<void> {
  await mockSignedIn(page, { balance: 10 });
  // Override /api/credits to include a purchases array once N643 defines the field.
  await page.route("**/api/credits", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        balance: 10,
        unlimited: false,
        paywallEnabled: true,
        signInRequired: false,
        packs: [
          { id: "first_recording", credits: 1, price: "$2.99" },
          { id: "pack5", credits: 5, price: "$9.99" },
        ],
        madeCount: 2,
        hasPurchased: true,
        // purchases field: N643 will define the exact shape
        purchases: [
          { id: "txn-001", productId: "first_recording", credits: 1, price: "$2.99", purchasedAt: "2026-12-01T10:00:00Z" },
          { id: "txn-002", productId: "pack5", credits: 5, price: "$9.99", purchasedAt: "2026-12-05T14:30:00Z" },
        ],
      }),
    }),
  );
}

/**
 * Mock the state for a first-time sign-in: account exists, onboarding not yet seen.
 * Used by the N646 test; the onboarding-seen flag storage location is TBD — update when
 * N646 defines it.
 */
export async function mockFirstSignIn(page: Page): Promise<void> {
  // Sets up API route mocks only. A fresh page context starts with empty localStorage,
  // so there is no onboarding-seen key to clear before the first goto. Any test that
  // needs to manipulate localStorage should do so after page.goto().
  await mockSignedIn(page, { balance: 3 });
}
