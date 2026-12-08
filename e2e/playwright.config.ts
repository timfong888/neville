import { defineConfig, devices } from "playwright/test";

/**
 * Web E2E suite for Neville Build 206.
 * Targets the Expo web export (native/dist) served locally on port 3337.
 *
 * Build before running:
 *   npm run e2e:build        # installs native deps + runs expo export
 *   npm run test:e2e         # runs this suite
 */
export default defineConfig({
  testDir: "./tests",
  outputDir: "./test-results",
  snapshotDir: "./screenshots",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI
    ? [["github"], ["html", { outputFolder: "report", open: "never" }]]
    : [["list"], ["html", { outputFolder: "report", open: "on-failure" }]],

  use: {
    baseURL: "http://localhost:3337",
    screenshot: "on",
    trace: "retain-on-failure",
    // Mobile-sized viewport to match the app's intended form factor.
    viewport: { width: 390, height: 844 },
  },

  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],

  webServer: {
    // python3 ships on all CI runners and needs no install.
    // Run from the repo root; dist path is relative to the project root.
    command: "python3 -m http.server 3337 -d native/dist",
    url: "http://localhost:3337",
    cwd: __dirname.endsWith("/e2e") ? `${__dirname}/..` : __dirname,
    reuseExistingServer: !process.env.CI,
    timeout: 15_000,
  },
});
