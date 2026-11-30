/**
 * Record the README's two pictures from the demo repository.
 *
 * The pictures are the README's main claim. This script takes them from the same web host
 * that `just web` runs, against the same generated repository that the end-to-end suite
 * photographs. Because the script reuses that fixture, a picture cannot show a layout that
 * the product no longer produces. A stale, hand-cropped image is the one part of a README
 * that nothing checks.
 *
 * The first picture is the whole panel, and the second is the working-copy region with the
 * Absorb preview open. The first frame differs from a test baseline in three ways, all on
 * purpose:
 *
 * - It runs at a device scale factor of 2, because a README image is displayed at half its
 *   pixel width, and a 1x capture looks blurred there.
 * - It opens the commit panel on one commit, because a closed panel leaves a third of the
 *   width as an empty column.
 * - It checks out the top of the linked stack and edits three files there. The panel then
 *   shows the stack status and both Submit buttons, the working-copy row has files to list,
 *   and Absorb has a commit to place each change in.
 *
 * Usage: just screenshot
 */
import { cpSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { run } from "../gitFixture.mjs";
import {
  buildDemoTemplate,
  serveRepository,
  writeStandInGitHub,
} from "./fixtures/demoRepo.mjs";

const repositoryRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  ".."
);
const panelPicture = join(repositoryRoot, "media", "screenshot.png");
const absorbPicture = join(repositoryRoot, "media", "absorb-preview.png");

/**
 * Matches `playwright.config.mjs`, so the picture is framed like every recorded baseline,
 * and a layout change appears in both places at once.
 */
const VIEWPORT = { width: 1400, height: 1000 };

/** The window for the Absorb picture, which is as narrow as the working-copy buttons allow. */
const ABSORB_VIEWPORT = { width: 760, height: 600 };

/**
 * The branch that the pictures check out, and the commit that the panel opens on. The branch
 * is the top of the three-branch stack that GitHub links, so the panel shows the stack
 * status, Submit, and Submit stack.
 */
const BRANCH = "trim-utils";
const SUBJECT = "test(pad): cover padStart (local, unpushed)";

/**
 * One edited line in each of three files. A different commit of the stack introduced each
 * line, so the Absorb preview names three commits.
 */
const EDITS = [
  [
    "src/trim.js",
    "export const collapseWhitespace = (s) => s.replace(/\\s+/gu, ' ').trim();\n",
  ],
  [
    "src/pad.js",
    "export const padStart = (s, n, c = ' ') => String(s).padStart(n, c);\n",
  ],
  [
    "src/case.js",
    "export const camelCase = (s) => s;\nexport const snakeCase = (s) => s.toLowerCase();\n",
  ],
];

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
  run(checkout, "git", ["switch", "--quiet", BRANCH]);
  for (const [path, content] of EDITS) {
    writeFileSync(join(checkout, path), content);
  }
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
    // The freshness indicator counts from the moment the fetch finished, so it would put a
    // wall-clock time in a committed file.
    await page.evaluate(() => {
      const freshness = document.getElementById("pr-freshness");
      if (freshness) {
        freshness.style.visibility = "hidden";
      }
    });
    await trimViewportToContent(page);
    await page.screenshot({ path: panelPicture, animations: "disabled" });

    // The preview spans the tree's width, and most of a wide frame would be empty. So the
    // commit panel closes and the window narrows first.
    await page.keyboard.press("Escape");
    await page.waitForSelector("#sidebar.open", { state: "detached" });
    await page.setViewportSize(ABSORB_VIEWPORT);
    await page.locator("#btn-absorb").click();
    await page.waitForSelector("#btn-absorb-apply");
    // The pointer is still on the button, and its tooltip would cover the preview.
    await page.mouse.move(0, 0);
    await page.waitForSelector("#tip", { state: "hidden" });
    await page
      .locator("#wc")
      .screenshot({ path: absorbPicture, animations: "disabled" });
  } finally {
    await browser.close();
    server.child.kill("SIGKILL");
    rmSync(template, { recursive: true, force: true });
  }
  console.log(`Wrote ${panelPicture}\nWrote ${absorbPicture}`);
}

await main();
