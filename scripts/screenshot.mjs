/**
 * Record the README picture from the demo repository.
 *
 * The picture is the README's main claim. This script takes it from the same web host that
 * `just web` runs, against the same generated repository that the end-to-end suite
 * photographs. Because the script reuses that fixture, the picture cannot show a layout that
 * the product no longer produces. A stale, hand-cropped image is the one part of a README
 * that nothing checks.
 *
 * The frame differs from a test baseline in three ways, all on purpose:
 *
 * - It runs at a device scale factor of 2, because a README image is displayed at half its
 *   pixel width, and a 1x capture looks blurred there.
 * - It opens the commit panel on one commit, because a closed panel leaves a third of the
 *   width as an empty column.
 * - It closes the command log, which starts empty and would otherwise fill a third of the
 *   height with a note that it is empty.
 *
 * Usage: just screenshot
 */
import { cpSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import {
  buildDemoTemplate,
  serveRepository,
  writeStandInGitHub,
} from "../test/e2e/fixtures/demoRepo.mjs";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = join(repositoryRoot, "media", "screenshot.png");

/**
 * Matches `playwright.config.mjs`, so the picture is framed like every recorded baseline,
 * and a layout change appears in both places at once.
 */
const VIEWPORT = { width: 1400, height: 1000 };

/**
 * The commit that the panel opens on. It is mid-chain in the three-branch `case-utils` stack,
 * so the frame shows a branch pill, a sync badge, and a pull request badge above and below it.
 */
const SUBJECT = "feat(case): add camelCase";

/**
 * Shrink the window to the height that the two panels fill.
 *
 * At the test viewport, this demo leaves a fifth of the frame as empty tree, which a README
 * image shows as blank space. The script measures the last child of each panel and not the
 * panel's own `scrollHeight`. Both panels are flex children sized to the window, so a panel
 * that does not overflow reports the window's height, which is the height to trim. The
 * script uses the taller of the two measurements, because trimming to the tree alone would
 * crop the commit panel on a fixture with fewer rows.
 *
 * @param {import("@playwright/test").Page} page
 */
async function trimViewportToContent(page) {
  const height = await page.evaluate(() => {
    const contentBottom = (/** @type {string} */ id) => {
      const last = document.getElementById(id)?.lastElementChild;
      return last ? last.getBoundingClientRect().bottom : 0;
    };
    const padding = 16;
    return Math.ceil(
      Math.max(contentBottom("tree"), contentBottom("sidebar")) + padding
    );
  });
  if (height > 0 && height < VIEWPORT.height) {
    await page.setViewportSize({ width: VIEWPORT.width, height });
  }
}

async function main() {
  const template = await buildDemoTemplate();
  const gitHub = writeStandInGitHub(join(template, "fake-gh"));
  // The top bar names the served directory, and the fixture calls its checkout "work". A
  // copy under the demo repository's own name puts "strkit" on screen, so the picture and
  // the text that describes it agree. The copy keeps the template's origin URL, which still
  // resolves, so every sync badge stays as recorded.
  const checkout = join(template, "strkit");
  cpSync(join(template, "work"), checkout, { recursive: true });
  const server = await serveRepository(checkout, gitHub.environment);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: VIEWPORT,
      deviceScaleFactor: 2,
      // The sidebar formats the commit date through `toLocaleString`, so the picture
      // depends on both pins. `playwright.config.mjs` sets them for that reason too.
      locale: "en-US",
      timezoneId: "UTC",
    });
    await page.goto(`http://127.0.0.1:${server.port}/`);
    // The page paints twice: the model first, then the pull request badges that the `gh`
    // call fills in. A screenshot after the first paint would leave every badge blank.
    await page.waitForSelector("#tree .row");
    await page.waitForSelector("#btn-refresh:not([disabled])");
    await page.getByText(SUBJECT).click();
    await page.waitForSelector("#sidebar.open #filelist .file");
    await page.getByRole("button", { name: "Hide log" }).click();
    // The freshness indicator counts from the moment the fetch finished, so it would put a
    // wall-clock time in a committed file.
    await page.evaluate(() => {
      const freshness = document.getElementById("pr-freshness");
      if (freshness) {
        freshness.style.visibility = "hidden";
      }
    });
    await trimViewportToContent(page);
    await page.screenshot({ path: output, animations: "disabled" });
  } finally {
    await browser.close();
    server.child.kill("SIGKILL");
    rmSync(template, { recursive: true, force: true });
  }
  console.log(`Wrote ${output}`);
}

await main();
