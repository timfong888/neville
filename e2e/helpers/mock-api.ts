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
  token: "e2e-test-token", // NOSONAR — not a real credential; mock value for Playwright tests only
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
export async function seedLibraryBeforeLoad(page: Page, items = [SEED_MANIFESTATION]): Promise<void> {
  await page.addInitScript((manifestations) => {
    const lib = { manifestations, playlists: [] };
    localStorage.setItem("nv_library_v1", JSON.stringify(lib));
  }, items);
}

/**
 * Seed localStorage AND IndexedDB via addInitScript, before the first page.goto().
 * Use in tests that navigate directly to a detail route (/library/<id>) and need
 * voice.current to load so the Play button is enabled.
 *
 * The minimal WAV blob seeds the "neville" IndexedDB (see lib/library/store.ts) so
 * library.audioUri() resolves and audio.duration() can measure it.
 */
export async function seedLibraryBeforeLoadWithAudio(page: Page): Promise<void> {
  await page.addInitScript((m) => {
    // Seed manifest in localStorage (synchronous).
    const lib = { manifestations: [m], playlists: [] };
    localStorage.setItem("nv_library_v1", JSON.stringify(lib));

    // Seed a minimal WAV blob into IndexedDB so audioUri() resolves.
    // Schema mirrors lib/library/store.ts: DB="neville", store="audio", key=id.
    const wav = new Uint8Array(46);
    const dv = new DataView(wav.buffer);
    wav.set([0x52, 0x49, 0x46, 0x46], 0);  // "RIFF"
    dv.setUint32(4, 38, true);               // file size - 8
    wav.set([0x57, 0x41, 0x56, 0x45], 8);   // "WAVE"
    wav.set([0x66, 0x6D, 0x74, 0x20], 12);  // "fmt "
    dv.setUint32(16, 16, true);              // fmt chunk size
    dv.setUint16(20, 1, true);               // PCM
    dv.setUint16(22, 1, true);               // mono
    dv.setUint32(24, 22050, true);           // sample rate
    dv.setUint32(28, 44100, true);           // byte rate
    dv.setUint16(32, 2, true);               // block align
    dv.setUint16(34, 16, true);              // bits per sample
    wav.set([0x64, 0x61, 0x74, 0x61], 36);  // "data"
    dv.setUint32(40, 2, true);               // data chunk size (1 silent sample)
    const blob = new Blob([wav], { type: "audio/wav" });
    void (async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open("neville", 1);
        req.onupgradeneeded = () => req.result.createObjectStore("audio");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const tx = db.transaction("audio", "readwrite");
      tx.objectStore("audio").put(blob, m.id);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    })();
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
 * Seed the onboarding-seen flag in localStorage BEFORE the page loads (addInitScript).
 * Call after mockSignedIn / route setup but before page.goto().
 *
 * Use this in every test that starts at "/" and must NOT see the onboarding overlay.
 * The key matches ONBOARDED_KEY in lib/onboarding.ts.
 */
export async function seedOnboardingSeenBeforeLoad(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem("nv_onboarded_v1", JSON.stringify({ how: "done", at: 1 }));
  });
}

/**
 * Mock the state for a fresh device (onboarding not yet seen).
 * Sets up signed-in API mocks but does NOT seed the onboarding flag —
 * the app will show onboarding on first load.
 */
export async function mockFirstSignIn(page: Page): Promise<void> {
  await mockSignedIn(page, { balance: 3 });
  // Do NOT call seedOnboardingSeenBeforeLoad — fresh device has no flag in storage.
}
