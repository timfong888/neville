// NEV-93 (#988): Home reserves the script viewer's height, so Play moves nothing.
import { expect, test, type Page } from "playwright/test";
import { mockSignedIn, seedOnboardingSeenBeforeLoad, SEED_MANIFESTATION } from "../helpers/mock-api";

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });

const LINE = "I am confident and clear, and every morning I walk forward knowing that what I asked for is already mine.";

/** Home with two recordings, each `seconds` of silence, so playback lasts long enough to measure. */
async function openHome(page: Page, seconds = 30) {
  await mockSignedIn(page, { balance: 3 });
  await seedOnboardingSeenBeforeLoad(page);
  const items = [
    { ...SEED_MANIFESTATION, lines: [LINE], updatedAt: SEED_MANIFESTATION.updatedAt + 1 },
    { ...SEED_MANIFESTATION, id: "e2e-second", title: "I Am Calm", lines: ["I am calm."] },
  ];
  // Repeat off, so a recording can reach its end.
  await page.addInitScript(() => localStorage.setItem("nvn_loop", "off"));
  await page.goto("/settings");
  await page.evaluate(async ({ items, seconds }) => {
    localStorage.setItem("nv_library_v1", JSON.stringify({ manifestations: items, playlists: [] }));
    const rate = 8000;
    const wav = new Uint8Array(44 + seconds * rate).fill(128, 44);
    const dv = new DataView(wav.buffer);
    wav.set(new TextEncoder().encode("RIFF"), 0);
    dv.setUint32(4, wav.length - 8, true);
    wav.set(new TextEncoder().encode("WAVEfmt "), 8);
    dv.setUint32(16, 16, true);
    dv.setUint16(20, 1, true);
    dv.setUint16(22, 1, true);
    dv.setUint32(24, rate, true);
    dv.setUint32(28, rate, true);
    dv.setUint16(32, 1, true);
    dv.setUint16(34, 8, true);
    wav.set(new TextEncoder().encode("data"), 36);
    dv.setUint32(40, seconds * rate, true);
    const done = <T>(req: IDBRequest<T>) => new Promise<T>((ok, no) => { req.onsuccess = () => ok(req.result); req.onerror = () => no(req.error); });
    const open = indexedDB.open("neville", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("audio");
    const db = await done(open);
    const tx = db.transaction("audio", "readwrite");
    for (const m of items) tx.objectStore("audio").put(new Blob([wav], { type: "audio/wav" }), m.id);
    await new Promise<void>((ok, no) => { tx.oncomplete = () => ok(); tx.onerror = () => no(tx.error); });
    db.close();
  }, { items, seconds });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeEnabled();
}

const viewer = (page: Page) => page.getByTestId("script-viewer");
const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const height = async (page: Page) => (await viewer(page).boundingBox({ timeout: 2000 }))?.height;

/** Where every Player control, Playlist row and the Create button sit. */
async function layout(page: Page) {
  const controls = [
    page.getByRole("button", { name: "Playback options" }),
    page.getByRole("button", { name: /^Repeat:/ }),
    page.getByRole("button", { name: "Previous" }),
    page.getByRole("button", { name: /^(Play|Pause|Resume)$/ }),
    page.getByRole("button", { name: "Next" }),
    page.getByTestId("library-item-row").nth(0),
    page.getByTestId("library-item-row").nth(1),
    page.getByRole("button", { name: "Create a new manifestation" }),
  ];
  return Promise.all(controls.map((c) => c.boundingBox()));
}

test("AT-988-1: the idle script viewer has the same height as during playback", async ({ page }) => {
  await openHome(page);
  const idle = await height(page);
  await press(page, "Play");
  await expect(viewer(page)).toContainText(LINE);
  expect(idle).toBe(await height(page));
});

test("AT-988-2: Play moves no Player control and no Playlist row", async ({ page }) => {
  await openHome(page);
  const idle = await layout(page);
  await press(page, "Play");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await expect(page.getByTestId("library-item-row").first()).toHaveAttribute("aria-label", /Playing/);
  expect(await layout(page)).toEqual(idle);
});

test("AT-988-3: the idle viewer shows a placeholder", async ({ page }) => {
  await openHome(page);
  await expect(viewer(page)).toHaveText("Press Play to read along", { timeout: 2000 });
});

test("AT-988-4: pause and end of recording keep the height", async ({ page }) => {
  await openHome(page, 3);
  await press(page, "Play");
  await expect(viewer(page)).toContainText(LINE);
  const playing = await height(page);
  await press(page, "Pause");
  await expect(page.getByRole("button", { name: "Resume", exact: true })).toBeVisible();
  expect(await height(page)).toBe(playing);
  await press(page, "Resume");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible({ timeout: 20_000 });
  expect(await height(page)).toBe(playing);
});
