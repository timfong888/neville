import { expect, test } from "playwright/test";
import {
  mockSignedIn,
  SEED_MANIFESTATION,
  seedLibraryBeforeLoad,
  seedOnboardingSeenBeforeLoad,
} from "../helpers/mock-api";

const otherRecording = { ...SEED_MANIFESTATION, id: "e2e-recording-002", title: "I Am Ready" };

test.beforeEach(async ({ page }) => {
  await mockSignedIn(page);
  await seedOnboardingSeenBeforeLoad(page);
  await seedLibraryBeforeLoad(page, [SEED_MANIFESTATION, otherRecording]);
});

test("AT-901-1: recording has no back arrow and Home shows the full list", async ({ page }) => {
  const home = page.getByText("Home", { exact: true });
  const rows = page.getByTestId("library-item-row");
  await page.goto("/");
  for (const recording of [SEED_MANIFESTATION, otherRecording]) {
    await rows.filter({ hasText: recording.title }).locator("..").getByRole("button", { name: "Open details" }).click();
    await expect(page.getByRole("button", { name: "Edit title" }).filter({ hasText: recording.title })).toBeVisible();
    await expect.soft(page.getByRole("button", { name: /\bback\b/i }).or(
      page.getByRole("link", { name: /\bback\b/i }),
    )).not.toBeVisible({ timeout: 1000 });
    await home.click();
    await expect(rows.getByText(SEED_MANIFESTATION.title, { exact: true })).toBeVisible();
    await expect(rows.getByText(otherRecording.title, { exact: true })).toBeVisible();
  }
});

test("AT-901-2: Home returns from a missing recording without a separate back button", async ({ page }) => {
  await page.goto("/library/missing-recording");
  await expect(page.getByText("This item is not saved on this device.")).toBeVisible();
  await expect.soft(page.getByRole("button", { name: "Back to the library" })).not.toBeVisible({ timeout: 1000 });
  await page.getByText("Home", { exact: true }).click();
  const rows = page.getByTestId("library-item-row");
  await expect(rows.getByText(SEED_MANIFESTATION.title, { exact: true })).toBeVisible();
  await expect(rows.getByText(otherRecording.title, { exact: true })).toBeVisible();
});
