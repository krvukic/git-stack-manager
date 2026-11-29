/**
 * The waits and gestures that more than one spec file needs.
 *
 * Each of these was written two or three times before it moved here. The suite had three
 * versions of "click a commit and wait for its files", two copies of the message wait, and a
 * resize drag that both the wrapping tests and the resize tests use. One copy also gives each
 * explanation one place. `dragHandle` steps the pointer for a reason that a rewrite would
 * otherwise drop.
 */
import { expect } from "@playwright/test";
import { present } from "../../present.mjs";

/**
 * Wait for the message that an action raises in the message box when it finishes.
 *
 * The suite asserts messages and does not photograph them. A timer clears a success, so
 * whether the success is in a picture depends on how long the git work took. The snapshot
 * fixture hides the box for that reason, so this wait is the check that the UI reported the
 * right outcome. The box shows one error at a time, so a test that raises a second error
 * dismisses the first.
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} text
 */
export async function expectMessage(page, text) {
  await expect(page.locator("#messages")).toContainText(text, {
    timeout: 30000,
  });
}

/**
 * Wait for an action's own response, identified by the entry that the action adds to the
 * Activity panel.
 *
 * Refresh raises no message, so the entry is the only signal to wait on. An assertion on the
 * new row alone would pass against whatever the page already showed. The entry appears only
 * when the action's own operation ends. The panel is closed unless a test opens it, so this
 * checks that the entry exists, not that it is visible.
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} title
 */
export async function expectLogEntry(page, title) {
  await expect(
    page
      .locator("#activity-body .activity-entry .activity-title", {
        hasText: title,
      })
      .first()
  ).toBeAttached();
}

/** The menu entry most rebase tests click, exactly as the menu prints it. */
export const REBASE_ONTO_TRUNK =
  "Rebase this commit and its descendants onto trunk tip";

/**
 * A control's description, from whichever attribute holds it.
 *
 * `Tooltip` moves `title` to `data-tip` the first time the pointer crosses a control. A menu
 * opens under the pointer, so the attribute that an entry has depends on where the menu opened.
 *
 * @param {import("@playwright/test").Locator} locator
 */
export async function descriptionOf(locator) {
  return locator.evaluate(
    element => element.dataset.tip ?? element.getAttribute("title") ?? ""
  );
}

/**
 * Click the commit with this subject and wait for its panel to finish loading.
 *
 * The wait is on the file list, not on the panel itself. The panel renders from the model that
 * the page already has, and the files arrive in a second response, so a wait for `#sidebar`
 * alone would race every assertion about a file row. It is also what makes the resize handle
 * appear.
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} subject
 */
export async function selectCommit(page, subject) {
  await page.getByText(subject).click();
  await page.waitForSelector("#sidebar.open #filelist .file");
}

/**
 * An element's box, asserted present.
 *
 * `boundingBox()` returns null for an element that is not rendered, and every caller here has
 * already waited for the element. So a null means that the selector stopped matching. `present`
 * names the selector in that failure, which reading `.width` off null would not.
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} selector
 */
export const boxOf = async (page, selector) =>
  present(
    await page.locator(selector).boundingBox(),
    `a bounding box for ${selector}`
  );

/** @param {import("@playwright/test").Page} page */
export const sidebarWidth = async page =>
  boxOf(page, "#sidebar").then(box => box.width);

/** @param {import("@playwright/test").Page} page */
export const changesWidth = async page =>
  boxOf(page, "#changes").then(box => Math.round(box.width));

/**
 * An element's own height in whole pixels, which is what a stored measurement holds.
 *
 * This reads `offsetHeight`, not a bounding box. The box returns fractions on a scaled display,
 * so a test that compares a dragged height against the restored one would fail on the rounding
 * and not on the behaviour.
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} selector
 */
export const heightOf = async (page, selector) =>
  page
    .locator(selector)
    .evaluate(element => /** @type {HTMLElement} */ (element).offsetHeight);

/**
 * Drag the divider between the tree and the commit panel, and return the resulting width.
 *
 * Leftward travel widens the panel one pixel per pixel, unlike the centred overlay below.
 *
 * @param {import("@playwright/test").Page} page
 * @param {number} deltaX
 * @param {number} [steps]
 */
export async function dragHandle(page, deltaX, steps = 5) {
  await dragFrom(page, "#splitter", deltaX, steps);
  return sidebarWidth(page);
}

/**
 * Drag one edge of the changes view by `deltaX`, and return the resulting width.
 *
 * The view is centred, so the far edge moves the same distance the other way, and the width
 * changes by twice the travel. The edge matters as well as the distance. The same leftward
 * drag widens the view from the left edge and narrows it from the right edge. An edge wired
 * to the wrong sign still produces an overlay that looks plausible.
 *
 * @param {import("@playwright/test").Page} page
 * @param {"left" | "right"} side
 * @param {number} deltaX
 * @param {number} [steps]
 */
export async function dragChangesEdge(page, side, deltaX, steps = 5) {
  await dragFrom(page, `#changes-edge-${side}`, deltaX, steps);
  return changesWidth(page);
}

/**
 * Drag a textarea's own resize grip down by `deltaY`, and return the resulting height.
 *
 * The browser draws the grip, in the bottom-right ~18px of the box, so this presses inside
 * that corner and not on anything that the app draws. The drag fires no event that the app
 * listens to. The browser writes the height as an inline style, and `useStoredHeight` observes
 * the change.
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} selector
 * @param {number} deltaY
 * @param {number} [steps]
 */
export async function dragGrip(page, selector, deltaY, steps = 5) {
  const box = await boxOf(page, selector);
  const x = box.x + box.width - 5;
  const y = box.y + box.height - 5;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= steps; step++) {
    await page.mouse.move(x, y + (deltaY * step) / steps);
  }
  await page.mouse.up();
  return heightOf(page, selector);
}

/**
 * Press in the middle of `selector` and travel `deltaX` in several moves.
 *
 * The drag takes several moves, not one. A pointer that jumps straight from press to release
 * gives the handler a single `pointermove`, and a browser can coalesce that one away. Steps
 * also match what a hand does, so a handler that works only for one big jump fails here.
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} selector
 * @param {number} deltaX
 * @param {number} steps
 */
async function dragFrom(page, selector, deltaX, steps) {
  const handle = await boxOf(page, selector);
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= steps; step++) {
    await page.mouse.move(x + (deltaX * step) / steps, y);
  }
  await page.mouse.up();
}
