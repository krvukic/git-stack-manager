/**
 * Visual snapshots of the smartlog.
 *
 * A reviewer can judge a picture. A serialised DOM shows that a badge's class changed, but a
 * screenshot shows that the badge now overlaps the branch pill. The graph is the product here:
 * lanes, fork curves, and the head halo. A reviewer cannot review any of those as text.
 *
 * The comparison runs through odiff, not Playwright's built-in comparator. odiff ships a native
 * binary, and the built-in comparator diffs in JavaScript. Every picture here is a full
 * 1400x1000 page, and the whole suite diffs each one again on every run.
 *
 * The header's pull request freshness indicator is masked by default, because it is the one
 * real wall clock on screen. It counts from the moment the fetch finished, so it reads "PRs
 * just now" on a fast machine and "PRs 20s ago" on a loaded one. It is in the top bar, so it
 * appears in every full-page picture, and one mask here replaces a mask in every test. Freezing
 * the indicator would assert a constant that can never be wrong, and the age is the purpose of
 * the element.
 *
 * The version in the top bar is the opposite case. It is frozen and not masked, because it
 * changes per release and not per run. `PINNED_VERSION` below gives the reason.
 *
 * Nothing else is masked, which is unusual enough to justify. The other reasons to mask, such
 * as a random id or a live avatar, do not apply here. The demo repository is generated from a
 * fixed epoch with a pinned committer identity, and the config pins the browser's locale and
 * zone, so every sha and date on screen is reproducible. A mask over them would grey out a
 * quarter of the graph to prevent churn that cannot happen. An edit to the fixture re-records
 * every picture either way, because the rows themselves move. Callers still pass `mask` for a
 * region that one test makes volatile.
 *
 * The following measurements support that claim, in case anyone doubts it again. They were
 * taken on the sidebar picture. Two full runs produced byte-identical pictures, and two
 * separate `--update-snapshots` passes reproduced all 22 baselines byte for byte. A mask over
 * the tree's own shas alone covers 22 elements and 17,428 pixels. The sidebar's identity block
 * is one element that holds author, date, and full sha together, so a mask over the date hides
 * the author too.
 *
 * A mask would also remove an assertion that the suite makes today. A wrong sha printed beside
 * a commit is a real defect in a tool whose whole job is rewriting history. One example is a
 * row that shows its parent's abbreviation, and another is a stale sha that stays after a
 * rewrite. These pictures catch that defect today.
 *
 * The machine varies, not the run. The fixture pins `GIT_CONFIG_GLOBAL` and
 * `GIT_CONFIG_SYSTEM`, which is enough to make a developer's own git config irrelevant. That
 * was verified by generating the demo twice with a `~/.gitconfig` that set
 * `init.defaultObjectFormat = sha256` and `core.abbrev = 4`, once with the pin and once
 * without. The pinned pair matched, and the unpinned run produced 64-character shas.
 * `core.abbrev` cannot reach the screen at all. The reader asks for `%H`, and `shorten` in
 * renderModel.ts slices to eight, so git never abbreviates. `GIT_DEFAULT_HASH=sha256` in the
 * *environment* does get past the config pin and changes every sha. Nobody sets it by
 * accident, and the whole suite would fail loudly, not subtly. Font rasterisation remains the
 * known cross-platform difference, which `CONTRIBUTING.md` and the config already accept.
 *
 * ── Re-recording ──
 *
 * `just test-e2e-update` rewrites every picture without asking. Only a review of the resulting
 * diff stops a UI change from becoming a baseline that asserts a bug. Read each changed PNG and
 * name the cause before committing it. Each of the following three traps has happened here.
 *
 * The recipe passes `--update-snapshots=all`, which takes every picture again and does not
 * rewrite only the pictures that failed. `=changed`, which is what the bare flag means, returns
 * early on any picture that compares within the tolerance. So a drift small enough to pass is
 * also a drift that the flag does not correct, and the baseline stays wrong for as long as it
 * keeps passing. That is how the baselines with the missing *Open all files* button lasted.
 * `MAX_DIFF_PIXEL_RATIO` below records that incident. Recording all of the pictures takes nine
 * seconds and reproduces byte for byte, so `=all` has no cost to weigh.
 *
 * A failing snapshot aborts its test, so Playwright never compares the later snapshots in that
 * same test and never reports them as failures. `--update-snapshots` rewrites them all the
 * same. Nine baselines changed the last time eight tests failed, because `rebase-conflict` and
 * `after-rebase-abort` share one test. Count the changed files, not the failures.
 *
 * A picture also holds hover state. The mouse stays wherever the last click left it, and
 * `.row:hover .goto-btn` paints a Goto under it. A longer context menu moves the place where
 * the pointer rests, so a menu item added far away can shift a Goto button to a different row
 * several hundred pixels off. That looks like a graph bug and is not one.
 */
import { expect } from "@playwright/test";
import { toHaveScreenshotOdiff } from "playwright-odiff";

expect.extend({ toHaveScreenshotOdiff });

/**
 * The allowed fraction of differing pixels.
 *
 * The fraction is not zero, because font rasterisation differs by a pixel or two between
 * machines, and people ignore a suite that fails on that. At 1400x1000 the fraction is 140
 * pixels, which is about one short word, or a tenth of a button.
 *
 * The fraction was 0.0005, and that was too much to notice a change. Every full-page baseline
 * photographed a sidebar with no *Open all files* button, several versions after the button
 * shipped, and the suite went on passing. The page is 1.6 million pixels, so 0.0005 allowed an
 * 800-pixel difference. A button is 1,500 pixels, and the comparison below was discounting
 * most of them.
 */
const MAX_DIFF_PIXEL_RATIO = 0.0001;

/**
 * How odiff decides that two pixels differ.
 *
 * Both settings are stricter than `playwright-odiff`'s defaults, which are `threshold: 0.2`
 * with `antialiasing: true`. Those defaults hid the missing button that
 * `MAX_DIFF_PIXEL_RATIO` records. Antialiasing detection discounts any pixel that it can read
 * as a softened edge, which is most of the pixels in a grey label on a grey chip, and 0.2 of
 * colour distance covers the rest. Together they made a picture of the wrong UI compare equal
 * to a picture of the right UI.
 *
 * `threshold: 0.1` is odiff's own default. The antialiasing pass is off because these pictures
 * are mostly text, and a comparison that skips softened edges here catches nothing.
 */
const ODIFF_STRICT = { threshold: 0.1, antialiasing: false };

/**
 * Hide the message box and the tooltip before a picture.
 *
 * A timer controls both, not the state under test. The box clears a success after four
 * seconds, so whether the success is in a picture depends on how long the git work before it
 * took. A tooltip appears 350ms after the pointer arrives, and the pointer stays wherever the
 * last click left it. Growing the viewport to fit the tree then re-runs the hover, so a late
 * picture catches the description of whichever button the test last pressed. `expectMessage`
 * and the tooltip tests assert both as text, which suits a string better than a picture does.
 *
 * The obvious fix, Playwright's `style` screenshot option, does not work here. The page ships
 * a Content Security Policy with no `unsafe-inline`, so the browser refuses an injected
 * stylesheet and both stay in the picture. This function sets the property that the app
 * itself sets, which the policy allows.
 *
 * @param {import("@playwright/test").Page} page
 */
async function hideTimedLayers(page) {
  await page.evaluate(() => {
    // A page that raised neither has nothing to hide. That is not a failure, because the
    // picture already holds neither.
    for (const id of ["messages", "tip"]) {
      const element = document.getElementById(id);
      if (element) {
        element.style.display = "none";
      }
    }
  });
}

/**
 * What every picture prints in place of the real version.
 *
 * Every release used to re-record every full-page baseline for a three-character change in
 * the top bar. A mask would grey the digits but not fix their width. The version comes first
 * on the row, so `0.9.9` becoming `0.10.0` would still move every control after it. A fixed
 * string fixes both. The top bar test asserts the real number as text.
 */
const PINNED_VERSION = "v0.0.0";

/**
 * Print `PINNED_VERSION` in the top bar.
 *
 * Only the text changes, not the title, because the picture never holds the tooltip. A page
 * rendered without a version has no element, and this function adds none.
 *
 * @param {import("@playwright/test").Page} page
 */
async function pinVersion(page) {
  await page.evaluate(pinned => {
    const element = document.getElementById("version");
    if (element) {
      element.textContent = pinned;
    }
  }, PINNED_VERSION);
}

/**
 * Grow the viewport until the commit tree fits, so no row is cropped.
 *
 * `fullPage` does not help. The tree is an inner scroll container, so the page itself is
 * exactly one viewport tall, and the picture cuts off the overflow. The conflict states are
 * where that matters most. The banner pushes the tree down by more than the spare room at the
 * bottom, and the first recording of those pictures ended mid-row with no sign that it had. A
 * taller window shows the cropped rows.
 *
 * The height is derived, not a bigger constant, so a fixture that grows a stack still fits in
 * the picture. The viewport only grows. Shrinking it back would make the picture depend on
 * which test ran before it.
 *
 * @param {import("@playwright/test").Page} page
 */
async function fitViewportToTree(page) {
  const overflow = await page.evaluate(() => {
    const tree = document.getElementById("tree");
    return tree ? tree.scrollHeight - tree.clientHeight : 0;
  });
  const viewport = page.viewportSize();
  // No overflow, or no viewport to grow, as in a browser launched headless without one.
  if (overflow <= 0 || !viewport) {
    return;
  }
  await page.setViewportSize({
    width: viewport.width,
    height: viewport.height + overflow,
  });
}

/**
 * Build the `snapshot` fixture. `await snapshot("initial-tree")` captures the page, or an
 * element when `locator` is given.
 *
 * Prefer a locator when the state under test is one panel. A full-page picture of a split
 * panel also holds the whole graph behind it, so an unrelated change to a branch pill would
 * fail the split test too.
 *
 * `mask` paints over locators before the picture, for a region that one test cannot pin. Such
 * a region is a wall-clock elapsed time, a path under the operating system's temp directory,
 * or an avatar fetched from the network:
 *
 *     await snapshot("after-push", { mask: [page.locator("#push-duration")] });
 *
 * Pass `mask` per test, never as a default. The file header explains why no sha or date
 * qualifies. The fixture always adds the pull request freshness indicator to whatever the
 * caller passes, for the reason that the file header gives.
 *
 * @param {import("@playwright/test").Page} page
 */
export function createSnapshotTaker(page) {
  return async (
    /** @type {string} */ name,
    /**
     * @type {{
     *   locator?: import("@playwright/test").Locator,
     *   mask?: import("@playwright/test").Locator[],
     * }}
     */
    { locator, mask = [] } = {}
  ) => {
    if (!locator) {
      await fitViewportToTree(page);
    }
    // This runs after the resize. The resize re-runs the hover under a stationary pointer, so
    // it can start a tooltip that was not there a moment ago.
    await hideTimedLayers(page);
    await pinVersion(page);
    const target = locator ?? page;
    await expect(target).toHaveScreenshotOdiff(`${name}.png`, {
      ...ODIFF_STRICT,
      mask: [...mask, page.locator("#pr-freshness")],
      maxDiffPixelRatio: MAX_DIFF_PIXEL_RATIO,
      // The app has no CSS transitions, so this only guards against one being
      // added later without the snapshots being re-recorded.
      animations: "disabled",
      // A caret blinking in the sidebar's message editor would otherwise differ
      // between identical runs.
      caret: "hide",
      fullPage: !locator,
    });
  };
}
