/**
 * Playwright configuration for the smartlog end-to-end suite.
 *
 * The suite drives the real web host (`out/hosts/server.js`) against a generated demo
 * repository, so `just build` must run first, and `just test-e2e` runs it. Each test starts
 * its own server on its own copy of the repository, so this file has no shared `webServer`
 * and full parallelism is safe.
 */
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./test/e2e",
  globalSetup: "./test/e2e/globalSetup.mjs",
  // One flat directory of PNGs, each named for the state it shows, so a file browser or a
  // pull request shows the whole set as a gallery. The template has no {platform} segment.
  // Font rasterisation differs so much between Linux and macOS that a baseline per platform
  // is really a baseline per developer, and nobody would keep both current. The suite is
  // recorded on Linux, and `CONTRIBUTING.md` covers running it elsewhere.
  snapshotPathTemplate: "{testDir}/snapshots/{arg}{ext}",
  fullyParallel: true,
  // A stray `test.only` must fail the run rather than silently skip the suite.
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? [["github"], ["list"]] : [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    // Wide enough that no branch pill or badge is clipped out of the DOM read.
    viewport: { width: 1400, height: 1000 },
    // The sidebar formats a commit date with `toLocaleString`, so the snapshot depends on
    // the browser's locale and zone. Pinning both keeps the recorded timestamp identical
    // wherever the suite runs.
    locale: "en-US",
    timezoneId: "UTC",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium" }],
});
