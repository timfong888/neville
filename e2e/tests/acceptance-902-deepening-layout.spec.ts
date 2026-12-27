import { expect, test } from "playwright/test";
import { QUOTES } from "../../lib/waitingQuotes";
import {
  mockSignedIn,
  seedLibraryBeforeLoadWithAudio,
  seedOnboardingSeenBeforeLoad,
  SEED_MANIFESTATION,
} from "../helpers/mock-api";

test.use({ viewport: { width: 360, height: 844 }, reducedMotion: "reduce" });

test("AT-902-1: one- and two-line quotes leave the Deepening layout in place", async ({ page }) => {
  await mockSignedIn(page, { balance: 10 });
  await seedLibraryBeforeLoadWithAudio(page);
  await seedOnboardingSeenBeforeLoad(page);
  const script = SEED_MANIFESTATION.lines.join(" ");
  let sent: { script?: string } = {};
  await page.route("**/api/deepen", (route) => {
    // Hold the request at the network boundary so the wait screen stays open.
    sent = route.request().postDataJSON();
  });
  // Always choose the first remaining quote, in the order listed in QUOTES.
  await page.addInitScript(() => { Math.random = () => 0; });

  await page.goto(`/library/${SEED_MANIFESTATION.id}`);
  await page.getByText("Edit", { exact: true }).click();
  await page.getByRole("button", { name: "Deepen", exact: true }).click();
  await page.clock.install();
  await page.getByRole("button", { name: "Create", exact: true }).click();

  const quoteSlot = page.getByText("Neville Goddard", { exact: true }).locator("..");
  // Issue #540: Deepen sends and shows the current script, not the original wish.
  const wish = page.getByText("Current script", { exact: true });
  await expect(page.getByText(script, { exact: true })).toBeVisible();
  await expect(page.getByText("Your wish", { exact: true })).toHaveCount(0);
  expect(sent.script).toBe(script);
  const progress = page.getByLabel("Generation progress");
  const measure = async (index: number) => {
    const quote = quoteSlot.getByText(QUOTES[index].text, { exact: true });
    await expect(quote).toBeVisible();
    const lines = await quote.evaluate((element) =>
      Math.round(element.getBoundingClientRect().height / parseFloat(getComputedStyle(element).lineHeight)),
    );
    return {
      lines,
      layout: {
        quoteHeight: (await quoteSlot.boundingBox())!.height,
        wishTop: (await wish.boundingBox())!.y,
        progressTop: (await progress.boundingBox())!.y,
      },
    };
  };

  const first = await measure(0);
  await page.clock.runFor(10_000);
  const wrapped = await measure(2);
  await page.clock.runFor(4_000);
  const next = await measure(3);

  expect([first.lines, wrapped.lines, next.lines]).toEqual([1, 2, 1]);
  expect(wrapped.layout).toEqual(first.layout);
  expect(next.layout).toEqual(first.layout);
});
