// NEV-78 (#952): Record saves, then opens Home with the Player on the new recording, paused.
import { expect, test, type Page, type Route } from "playwright/test";
import { gapClip } from "../../lib/playerQueue";
import { mockSignedIn, seedLibraryBeforeLoad, seedOnboardingSeenBeforeLoad } from "../helpers/mock-api";

const LINES = ["I am calm.", "I am here."];
const TITLE = "Calm Evening";

/** Creates a script and stops on Review. Gives the paid requests sent, in order. */
async function openReview(page: Page): Promise<string[]> {
  const paid: string[] = [];
  const answer = (name: string, seconds: number) => (route: Route) => {
    paid.push(name);
    const { voiceId } = route.request().postDataJSON();
    return route.fulfill({
      body: Buffer.from(gapClip(false, seconds * 1000)),
      headers: {
        "content-type": "audio/wav",
        "X-Script": Buffer.from(JSON.stringify(LINES)).toString("base64"),
        "X-Script-Source": "model",
        "X-Title": Buffer.from(TITLE).toString("base64"),
        "X-Voice-Id": voiceId,
        "X-Requested-Voice-Id": voiceId,
        "access-control-allow-origin": "*",
        "access-control-expose-headers": "*",
      },
    });
  };
  await mockSignedIn(page, { balance: 3 });
  await page.route("**/api/manifest", answer("manifest", 3));
  await page.route("**/api/rerecord", answer("rerecord", 5));
  await seedOnboardingSeenBeforeLoad(page);
  await seedLibraryBeforeLoad(page);
  // The length of every clip that starts, once it is known.
  await page.addInitScript(() => {
    const played: number[] = [];
    Object.assign(window, { played });
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      const note = () => played.push(Math.round(this.duration * 10) / 10);
      if (this.readyState > 0) note();
      else this.addEventListener("loadedmetadata", note, { once: true });
      return play.call(this);
    };
  });
  await page.goto("/create");
  await page.getByRole("textbox", { name: "Write Your I AM" }).fill("I am calm");
  await page.getByRole("button", { name: "Create my manifestation" }).click();
  await expect(page.getByRole("button", { name: "Record", exact: true })).toBeVisible();
  return paid;
}
const played = (page: Page) => page.evaluate(() => (window as unknown as { played: number[] }).played);

for (const [variant, seconds, requests] of [
  ["unchanged", 3, ["manifest"]],
  ["changed", 5, ["manifest", "rerecord"]],
] as const) {
  test(`AT-952-2d, AT-952-3b: Record lands on Home, silent, and Play plays the new audio (${variant})`, async ({ page }) => {
    const paid = await openReview(page);
    if (variant === "changed") await page.getByRole("textbox", { name: "Script" }).fill("I am ready.\nI am here.");
    await page.getByRole("button", { name: "Record", exact: true }).click();

    await expect(page).toHaveURL(/:3337\/$/);
    await expect(page.getByTestId("library-item-row").filter({ hasText: TITLE })).toHaveCount(1);
    await expect(page.getByText(TITLE, { exact: true })).toHaveCount(2); // the Player and its row
    const play = page.getByRole("button", { name: "Play", exact: true });
    await expect(play).toBeEnabled();
    expect(await played(page)).toEqual([]);
    expect(paid).toEqual(requests);

    await play.click();
    await expect.poll(() => played(page)).toContain(seconds);

    await page.getByRole("tab", { name: "Create" }).click();
    await expect(page).toHaveURL(/\/create$/);
    await expect(page.getByRole("textbox", { name: "Write Your I AM" })).toBeVisible();
  });
}
