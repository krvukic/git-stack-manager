/**
 * Geometry: every measurement that a reader can drag, the row heights under them, and the
 * Config choices that move both.
 *
 * These tests measure and do not photograph, for two reasons. A resize is a number, and a
 * reviewer cannot reliably see the difference between a picture of a 480px panel and a picture
 * of a 500px one. More importantly, the sign is the bug worth guarding against. The panel is
 * on the right, so leftward travel must WIDEN it, and an inverted subtraction still produces a
 * panel that looks plausible. Every drag here asserts a direction, not just a change.
 *
 * Each test drags a measurement, then checks it again in a place where it could have been
 * lost: after a reload, and after selecting another commit. The second check does not
 * duplicate the first. The commit panel is keyed on the sha, so a click replaces the element
 * that held a height or width. A value kept only in the DOM is lost on that click, although it
 * holds across every reload.
 *
 * The pictures that remain show layouts that a number cannot describe: every subject on one
 * left edge, or a wrapped row that grew and did not print over its neighbour.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { present } from "../present.mjs";
import { expect, reopen, test } from "./fixtures/demoRepo.mjs";
import {
  boxOf,
  changesWidth,
  descriptionOf,
  dragChangesEdge,
  dragGrip,
  dragHandle,
  expectLogEntry,
  heightOf,
  selectCommit,
  sidebarWidth,
} from "./fixtures/interactions.mjs";

/**
 * The bounds under test. `src/webview/model/sidebarWidth.mts` declares them, and its comment
 * records how each was measured.
 *
 * Repeating the numbers here would let the two copies drift apart. The tests assert the
 * behaviour at each end instead. Each end is pinned, because a clamp is the kind of value that
 * someone loosens by accident.
 */
const SIDEBAR_MIN_WIDTH = 340;
const SIDEBAR_MAX_WIDTH = 640;
const SIDEBAR_DEFAULT_WIDTH = 380;

/** A commit with files, which is what makes the panel and its resize handle appear. */
const COMMIT_WITH_FILES = "feat(case): add camelCase";

test("the resize handle appears with the sidebar and leaves with it", async ({
  smartlog,
}) => {
  await expect(smartlog.locator("#splitter")).toBeHidden();
  await selectCommit(smartlog, COMMIT_WITH_FILES);
  await expect(smartlog.locator("#splitter")).toBeVisible();
  await smartlog.locator("#tree").click();
  await smartlog.keyboard.press("Escape");
  await expect(smartlog.locator("#sidebar.open")).toBeHidden();
  await expect(smartlog.locator("#splitter")).toBeHidden();
});

test("dragging the handle left widens the sidebar and right narrows it", async ({
  smartlog,
}) => {
  await selectCommit(smartlog, COMMIT_WITH_FILES);
  const opened = await sidebarWidth(smartlog);
  expect(opened).toBe(SIDEBAR_DEFAULT_WIDTH);

  // A drag left by 120 must end within a pixel of 120 wider. An inverted sign would give
  // 260, which is outside that window. So the assertion catches a wrong direction, and does
  // not merely notice that something moved.
  const widened = await dragHandle(smartlog, -120);
  expect(widened).toBeGreaterThan(opened);
  expect(Math.abs(widened - (opened + 120))).toBeLessThanOrEqual(1);

  const narrowed = await dragHandle(smartlog, 70);
  expect(narrowed).toBeLessThan(widened);
  expect(Math.abs(narrowed - (widened - 70))).toBeLessThanOrEqual(1);
});

test("dragging far past either bound stops at the clamp", async ({
  smartlog,
}) => {
  await selectCommit(smartlog, COMMIT_WITH_FILES);
  // The viewport is 1400px wide, so the viewport term of the clamp does not bind here. A
  // test below covers a narrow window.
  expect(await dragHandle(smartlog, -1200, 8)).toBe(SIDEBAR_MAX_WIDTH);
  expect(await dragHandle(smartlog, 1200, 8)).toBe(SIDEBAR_MIN_WIDTH);
});

test("a narrow window clamps the sidebar so the tree keeps room", async ({
  smartlog,
}) => {
  await selectCommit(smartlog, COMMIT_WITH_FILES);
  await dragHandle(smartlog, -1200, 8);
  expect(await sidebarWidth(smartlog)).toBe(SIDEBAR_MAX_WIDTH);

  // 800px cannot hold a 640px panel and a readable tree, so the ceiling has to come down
  // with the window, and the tree must keep its own floor. The width is polled, not read
  // once. The renderer dispatches `resize` after the protocol call returns, so a single read
  // races the handler and passes or fails by timing.
  await smartlog.setViewportSize({ width: 800, height: 1000 });
  await expect
    .poll(() => sidebarWidth(smartlog))
    .toBeLessThan(SIDEBAR_MAX_WIDTH);
  expect((await boxOf(smartlog, "#tree")).width).toBeGreaterThan(300);

  // Widening the window again restores the choice. The narrow window clamped the applied
  // width and did not overwrite the width that the reader chose.
  await smartlog.setViewportSize({ width: 1400, height: 1000 });
  await expect.poll(() => sidebarWidth(smartlog)).toBe(SIDEBAR_MAX_WIDTH);
});

test("the sidebar width holds across a reload", async ({ smartlog }) => {
  await selectCommit(smartlog, COMMIT_WITH_FILES);
  const dragged = await dragHandle(smartlog, -140);
  expect(dragged).toBeGreaterThan(SIDEBAR_DEFAULT_WIDTH);

  await reopen(smartlog);
  await selectCommit(smartlog, COMMIT_WITH_FILES);
  expect(await sidebarWidth(smartlog)).toBe(dragged);
});

test("selecting another commit keeps the width the drag set", async ({
  smartlog,
}) => {
  await selectCommit(smartlog, COMMIT_WITH_FILES);
  const dragged = await dragHandle(smartlog, -100);

  // `select()` rewrites `sidebar.innerHTML`, which replaces the children and leaves the
  // element's own inline width alone. The test asserts that and does not assume it, because
  // a later rewrite that replaced the element would reset the width with no error.
  await selectCommit(smartlog, "feat(pad): add padStart");
  expect(await sidebarWidth(smartlog)).toBe(dragged);
});

test("arrow keys nudge the width while the handle has focus, and Home restores it", async ({
  smartlog,
}) => {
  await selectCommit(smartlog, COMMIT_WITH_FILES);
  await smartlog.locator("#splitter").focus();
  const start = await sidebarWidth(smartlog);

  await smartlog.keyboard.press("ArrowLeft");
  const afterLeft = await sidebarWidth(smartlog);
  expect(afterLeft).toBeGreaterThan(start);

  await smartlog.keyboard.press("ArrowRight");
  expect(await sidebarWidth(smartlog)).toBe(start);

  await smartlog.keyboard.press("ArrowLeft");
  await smartlog.keyboard.press("Home");
  expect(await sidebarWidth(smartlog)).toBe(SIDEBAR_DEFAULT_WIDTH);

  // The same arrows still move the selection between commit rows once focus is elsewhere.
  // The handle's handler stops the event, so a key pressed on the tree must not reach it.
  const beforeNavigation = present(
    await smartlog.locator("#sidebar h3").textContent(),
    "the sidebar heading before navigating"
  );
  await smartlog.locator("#tree").click();
  await smartlog.keyboard.press("ArrowDown");
  await expect(smartlog.locator("#sidebar h3")).not.toHaveText(
    beforeNavigation
  );
  expect(await sidebarWidth(smartlog)).toBe(SIDEBAR_DEFAULT_WIDTH);
});

test("dragging across the tree resizes without selecting commit text", async ({
  smartlog,
}) => {
  await selectCommit(smartlog, COMMIT_WITH_FILES);
  const handle = await boxOf(smartlog, "#splitter");
  const y = handle.y + handle.height / 2;
  await smartlog.mouse.move(handle.x + handle.width / 2, y);
  await smartlog.mouse.down();
  // The pointer goes well past the handle and over the commit rows, where a missing
  // `user-select` shows as highlighted subjects.
  for (const step of [80, 180, 280, 380]) {
    await smartlog.mouse.move(handle.x - step, y);
  }
  // Pointer capture keeps the drag going after the pointer leaves the handle. Without it,
  // the width would have stopped following the pointer by now.
  expect(await sidebarWidth(smartlog)).toBeGreaterThan(SIDEBAR_DEFAULT_WIDTH);
  await smartlog.mouse.up();

  expect(await smartlog.evaluate(() => String(window.getSelection()))).toBe("");
});

/**
 * The changes overlay's width: the same gesture on a box that is centred, not docked.
 *
 * The overlay has its own set of tests because it is centred. The far edge moves the same
 * distance the other way, so a drag changes the width by twice its travel, and one arrow key
 * changes the width in opposite directions on the two edges. An edge wired with the wrong
 * sign still produces a plausible overlay, which grows when the reader meant to shrink it. So
 * every gesture here asserts a direction, a magnitude, and that the box stayed centred
 * afterwards.
 */
const CHANGES_DEFAULT_WIDTH = 1064;
const CHANGES_MIN_WIDTH = 520;
const CHANGES_MAX_WIDTH = 1304;
/** How far one arrow press moves the width. The focused edge travels half of it. */
const CHANGES_KEYBOARD_STEP = 32;

/**
 * Open a commit's read-only diff, which has the resize edges.
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} [subject]
 */
async function openChanges(page, subject = COMMIT_WITH_FILES) {
  await selectCommit(page, subject);
  await page.locator("#btn-view-changes").click();
  await expect(page.locator("#changes.open")).toBeVisible();
  await expect(page.locator("#changes .dffile").first()).toBeVisible();
}

/**
 * The horizontal position of the overlay's middle, rounded to a pixel.
 *
 * @param {import("@playwright/test").Page} page
 */
async function changesCentre(page) {
  const box = await boxOf(page, "#changes");
  return Math.round(box.x + box.width / 2);
}

test("dragging either edge resizes the overlay about its centre", async ({
  smartlog,
}) => {
  await openChanges(smartlog);
  expect(await changesWidth(smartlog)).toBe(CHANGES_DEFAULT_WIDTH);
  expect(await changesCentre(smartlog)).toBe(700);

  // 100px of travel on the left edge is 200px of width, not 100. The right edge moves the
  // same distance the other way.
  expect(await dragChangesEdge(smartlog, "left", -100)).toBe(
    CHANGES_DEFAULT_WIDTH + 200
  );
  expect(await changesCentre(smartlog)).toBe(700);

  // The same leftward travel on the right edge narrows the overlay by the same amount. A
  // shared sign would show here as an overlay that only ever grows.
  expect(await dragChangesEdge(smartlog, "right", -100)).toBe(
    CHANGES_DEFAULT_WIDTH
  );
  expect(await changesCentre(smartlog)).toBe(700);
});

test("dragging an edge far past a bound stops at the clamp", async ({
  smartlog,
}) => {
  await openChanges(smartlog);
  // Each drag asks for 1200px of width from a 1064px start, so it overshoots the bound and
  // does not merely reach it.
  expect(await dragChangesEdge(smartlog, "left", -600, 8)).toBe(
    CHANGES_MAX_WIDTH
  );
  expect(await dragChangesEdge(smartlog, "left", 600, 8)).toBe(
    CHANGES_MIN_WIDTH
  );
  // The clamp still leaves the tree visible on both sides, which is the reason for an inset
  // overlay and not a full-screen one.
  expect(await changesCentre(smartlog)).toBe(700);
});

test("the overlay width holds across a reload and for every later diff", async ({
  smartlog,
}) => {
  await openChanges(smartlog);
  const dragged = await dragChangesEdge(smartlog, "left", -80);
  expect(dragged).toBe(CHANGES_DEFAULT_WIDTH + 160);

  // This is a new page and another commit's diff. The width is how wide the reader wants
  // code to be, so neither the reload nor the sha may reset it.
  await reopen(smartlog);
  await openChanges(smartlog, "feat(pad): add padStart");
  expect(await changesWidth(smartlog)).toBe(dragged);
});

test("arrow keys move the focused edge, and Home restores the default width", async ({
  smartlog,
}) => {
  await openChanges(smartlog);
  await smartlog.locator("#changes-edge-left").focus();
  await smartlog.keyboard.press("ArrowLeft");
  expect(await changesWidth(smartlog)).toBe(
    CHANGES_DEFAULT_WIDTH + CHANGES_KEYBOARD_STEP
  );

  // ← moves whichever edge holds focus, so on the right edge it narrows the overlay.
  await smartlog.locator("#changes-edge-right").focus();
  await smartlog.keyboard.press("ArrowLeft");
  expect(await changesWidth(smartlog)).toBe(CHANGES_DEFAULT_WIDTH);
  expect(await changesCentre(smartlog)).toBe(700);

  await smartlog.keyboard.press("ArrowRight");
  await smartlog.keyboard.press("Home");
  expect(await changesWidth(smartlog)).toBe(CHANGES_DEFAULT_WIDTH);

  // Escape still closes the diff. The edge stops the arrow keys that it handles, not every key.
  await smartlog.keyboard.press("Escape");
  await expect(smartlog.locator("#changes.open")).toBeHidden();
});

/**
 * A message box's height, the one measurement whose gesture the browser handles.
 *
 * The grip is the textarea's own, so the drag fires no event that the app listens to. The
 * browser writes the height as an inline style, and a `ResizeObserver` notices it. So the
 * restore is the part worth testing. Each test drags a height once, then checks it in the
 * places where it could be lost: another commit, a reload, and a form that measures zero
 * while closed.
 */
const DESCRIPTION_MIN_HEIGHT = 110;
const COMMIT_BODY_MIN_HEIGHT = 64;

test("a dragged description height holds on another commit and across a reload", async ({
  smartlog,
}) => {
  await selectCommit(smartlog, COMMIT_WITH_FILES);
  expect(await heightOf(smartlog, "#msg-body")).toBe(DESCRIPTION_MIN_HEIGHT);

  const dragged = await dragGrip(smartlog, "#msg-body", 90);
  expect(dragged).toBeGreaterThan(DESCRIPTION_MIN_HEIGHT + 60);

  // The panel is keyed on the sha, so this click replaces the textarea that the drag resized.
  // A height held only on that element goes back to 110 here, which is what the reader
  // reported. The click also unmounts the observer, whose cleanup writes the pending height.
  // So the reload below reads a value that is already stored, and does not race the debounce.
  await selectCommit(smartlog, "feat(pad): add padStart");
  expect(await heightOf(smartlog, "#msg-body")).toBe(dragged);

  await reopen(smartlog);
  await selectCommit(smartlog, COMMIT_WITH_FILES);
  expect(await heightOf(smartlog, "#msg-body")).toBe(dragged);
});

test("the draft description keeps its height through a closed commit form", async ({
  demoRepository,
  smartlog,
}) => {
  await demoRepository.git(["checkout", "trim-utils"]);
  await writeFile(
    join(demoRepository.path, "src", "trim.js"),
    "export const collapseWhitespace = s => s.trim();\n"
  );
  await reopen(smartlog);
  await smartlog.locator("#btn-commit").click();
  // The draft body has its own floor, lower than the commit panel's, because a draft body is
  // often left empty.
  expect(await heightOf(smartlog, "#commit-body")).toBe(COMMIT_BODY_MIN_HEIGHT);

  const dragged = await dragGrip(smartlog, "#commit-body", 60);
  expect(dragged).toBeGreaterThan(COMMIT_BODY_MIN_HEIGHT + 40);

  // Cancel hides the form and leaves it mounted, so the box now measures zero. Storing that
  // zero would restore a collapsed box on the next visit. The wait gives the debounce time
  // to store it, and the reload then proves that it did not.
  await smartlog.locator("#btn-commit-cancel").click();
  await expect(smartlog.locator("#commit-body")).toBeHidden();
  await smartlog.waitForTimeout(250);

  await reopen(smartlog);
  await smartlog.locator("#btn-commit").click();
  expect(await heightOf(smartlog, "#commit-body")).toBe(dragged);
});

/**
 * Config settings and the legend, driven through the real UI.
 *
 * The unit tests already assert the custom properties and the body class. Only a browser can
 * show that the choices hold across a reload, and that the layout they produce is legible. So
 * these tests take a picture of each layout. They also measure that the pills-right mode puts
 * every subject on one left edge, which is its purpose.
 */
test("the legend explains the badges the tree is drawing", async ({
  smartlog,
  snapshot,
}) => {
  await smartlog.locator("#btn-help").click();
  await expect(smartlog.locator("#help")).toHaveClass(/open/);
  await expect(smartlog.locator("#btn-help")).toHaveText("Hide help");
  // The picture is of the drawer, not the legend's own box. The drawer scrolls, so the
  // legend's box continues behind the tree below it. The shortcuts beside the legend are in
  // the same picture.
  await snapshot("help", { locator: smartlog.locator("#help") });

  // Opening the Config drawer has to close this one, because both open from the same edge.
  await smartlog.locator("#btn-config").click();
  await expect(smartlog.locator("#help")).not.toHaveClass(/open/);
  await expect(smartlog.locator("#config")).toHaveClass(/open/);
});

test("pills placed after the subject put every commit subject on one left edge", async ({
  smartlog,
  snapshot,
}) => {
  const subjectLeftEdges = () =>
    smartlog.evaluate(() => [
      ...new Set(
        Array.from(
          document.querySelectorAll(".row.clickable .subject"),
          subject => Math.round(subject.getBoundingClientRect().left)
        )
      ),
    ]);

  // By default each row is indented up to its own dot, so the subjects start at as many
  // offsets as the graph has lanes. This mode removes those offsets.
  expect((await subjectLeftEdges()).length).toBeGreaterThan(1);

  await smartlog.locator("#btn-config").click();
  await smartlog.locator('#seg-pillside button[data-side="right"]').click();
  await smartlog.locator("#btn-config-close").click();

  expect(await subjectLeftEdges()).toHaveLength(1);
  await snapshot("pills-after-subject");
});

test("a Config choice holds across a reload", async ({ smartlog }) => {
  await smartlog.locator("#btn-config").click();
  await smartlog.locator('#seg-pillside button[data-side="right"]').click();
  await smartlog.locator("#rng-text").fill("17");
  await expect(smartlog.locator("body")).toHaveClass(/pills-right/);

  await smartlog.reload();
  await smartlog.waitForSelector(".row");

  // localStorage is the one store that both hosts share. The tree is rebuilt on every
  // refresh, so a choice kept only for the session would be gone within seconds.
  await expect(smartlog.locator("body")).toHaveClass(/pills-right/);
  expect(
    await smartlog.evaluate(() =>
      document.documentElement.style.getPropertyValue("--text-font")
    )
  ).toBe("17px");
  // The row grew with the text. The rail SVG is drawn to exactly this height.
  expect(
    await smartlog.evaluate(() =>
      document.documentElement.style.getPropertyValue("--row-height")
    )
  ).toBe("34px");
});

/**
 * Dimming other authors' commits, which the web host could not turn on while the choice was a
 * VS Code setting.
 *
 * The demo's `wrap-lines` branch has one commit, written by a teammate. The test asserts the
 * count, because a picture of that one row would look the same if every row were dimmed.
 */
test("the other-authors setting dims exactly the commits somebody else wrote", async ({
  smartlog,
}) => {
  const dimmed = smartlog.locator("#tree .subject.foreign");
  await expect(dimmed).toHaveCount(0);

  await smartlog.locator("#btn-config").click();
  await smartlog.locator('#seg-dimothers button[data-dimothers="on"]').click();
  await smartlog.locator("#btn-config-close").click();

  await expect(dimmed).toHaveText(["test(wrap): cover the column limit"]);
  // The author is the reason for the dimming, so the row's description names them.
  expect(await descriptionOf(dimmed)).toBe(
    "test(wrap): cover the column limit — Other Dev"
  );

  // Kept across a reload, as every other Config choice is.
  await reopen(smartlog);
  await expect(dimmed).toHaveCount(1);
});

/**
 * Lines changed, which git counts by diffing each commit.
 *
 * The request count is half of what this test protects. Counts that arrived with every model
 * would look the same on screen, but would run a diff of every commit on each file save.
 */
test("the lines-changed setting prints each commit's counts, from one request", async ({
  demoRepository,
  smartlog,
}) => {
  let requests = 0;
  smartlog.on("request", request => {
    if (request.url().endsWith("/api/lineCounts")) {
      requests++;
    }
  });
  const counts = smartlog.locator("#tree .linecounts");
  await expect(counts).toHaveCount(0);
  // Off by default, so opening the panel counted nothing.
  expect(requests).toBe(0);

  await smartlog.locator("#btn-config").click();
  await smartlog
    .locator('#seg-linecounts button[data-linecounts="on"]')
    .click();
  await smartlog.locator("#btn-config-close").click();

  // One per commit row, and none on the trunk tip, the bases, or the hidden-commit rows.
  await expect(counts).toHaveCount(
    await smartlog.locator("#tree .row[data-sha]").count()
  );
  expect(requests).toBe(1);

  // Checked against git's own summary of the same commit, so the pair cannot both be wrong.
  const summary = await demoRepository.git([
    "show",
    "--shortstat",
    "--format=",
    "pad-utils",
  ]);
  const added = /(\d+) insertion/.exec(summary)?.[1] ?? "0";
  const removed = /(\d+) deletion/.exec(summary)?.[1] ?? "0";
  const row = smartlog.locator("#tree .row", {
    hasText: "feat(pad): add padStart",
  });
  await expect(row.locator(".linecounts")).toHaveText(`+${added} −${removed}`);

  // A refresh redraws the same commits, which the webview has already counted.
  await smartlog.locator("#btn-refresh").click();
  await expectLogEntry(smartlog, "Refresh");
  await expect(counts.first()).toBeVisible();
  expect(requests).toBe(1);
});

/**
 * The commit date, which only commit rows carry.
 *
 * The fixture's commits are all years old, so every row here shows a date rather than an age.
 * `commitDate.mts` says why the format caps at a day, and `webview-commit-date.test.mjs`
 * covers each boundary of the relative half against an explicit `now`.
 */
test("the date setting prints each commit's date beside its hash", async ({
  smartlog,
  snapshot,
}) => {
  await expect(smartlog.locator("#tree .commitdate")).toHaveCount(0);

  await smartlog.locator("#btn-config").click();
  await smartlog.locator('#seg-showdate button[data-showdate="on"]').click();
  await smartlog.locator("#btn-config-close").click();

  const dates = smartlog.locator("#tree .commitdate");
  // One per commit row, and none on the trunk tip, the bases, or the hidden-commit rows.
  await expect(dates).toHaveCount(
    await smartlog.locator("#tree .row[data-sha]").count()
  );
  for (const text of await dates.allInnerTexts()) {
    expect(text).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  }

  // Beside the hash rather than anywhere else on the row, which is what was asked for.
  const row = smartlog.locator("#tree .row", {
    hasText: "feat(pad): add padStart",
  });
  const sha = present(await row.locator(".sha").boundingBox(), "the sha's box");
  const date = present(
    await row.locator(".commitdate").boundingBox(),
    "the date's box"
  );
  expect(date.x).toBeGreaterThan(sha.x + sha.width);
  // On the same line as the hash, not under it. A wrapped row would otherwise satisfy the
  // check above.
  expect(Math.abs(date.y - sha.y)).toBeLessThan(2);
  await snapshot("commit-dates");
});

/**
 * The other half of the format, which the fixture's own commits can never show.
 *
 * A commit made during the test is the only way to reach the relative form end to end. The
 * assertion allows either wording that a commit under a minute old can have, so a slow machine
 * cannot fail it. The assertion still fixes the behaviour: recent work reads as an age, not as
 * today's date.
 */
test("a commit made moments ago reads as an age, not a date", async ({
  demoRepository,
  smartlog,
}) => {
  await smartlog.locator("#btn-config").click();
  await smartlog.locator('#seg-showdate button[data-showdate="on"]').click();
  await smartlog.locator("#btn-config-close").click();

  await demoRepository.git(["checkout", "trim-utils"]);
  await writeFile(join(demoRepository.path, "NOW.md"), "fresh\n");
  await demoRepository.git(["add", "NOW.md"]);
  // `--date=now` overrides the fixture's pinned `GIT_AUTHOR_DATE`, which every other git call
  // here uses. A wall-clock date changes the sha, and a baseline that recorded one drifted
  // until it failed. This test records no snapshot, and it cannot use a pinned date, because
  // the row reads the author date and an age needs a current one.
  await demoRepository.git([
    "commit",
    "--date=now",
    "-m",
    "test: a commit from just now",
  ]);
  await reopen(smartlog);

  const row = smartlog.locator("#tree .row", {
    hasText: "test: a commit from just now",
  });
  await expect(row.locator(".commitdate")).toHaveText(
    /^(just now|\d+ seconds ago)$/
  );
});

test("the date setting holds across a reload", async ({ smartlog }) => {
  await smartlog.locator("#btn-config").click();
  await smartlog.locator('#seg-showdate button[data-showdate="on"]').click();
  await expect(smartlog.locator("#tree .commitdate").first()).toBeVisible();

  await smartlog.reload();
  await smartlog.waitForSelector(".row");

  await expect(smartlog.locator("#tree .commitdate").first()).toBeVisible();
});

/**
 * Rows that overlap their neighbour, or whose content spills out of their own box.
 *
 * A unit test cannot see the bug behind this measurement, and a screenshot makes it easy to
 * miss. With the row height pinned, a wrapped second line rendered *outside* its own box and
 * printed over the row below, so pills crossed the next subject and both became illegible. So
 * the assertion is geometric: no row may extend past its own box, and no row may start before
 * the previous one ends.
 *
 * @param {import("@playwright/test").Page} page
 */
async function rowGeometry(page) {
  return page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll("#tree .row"), row => {
      const box = row.getBoundingClientRect();
      // A row always carries a `.content`. An empty rect fails the overlap assertions below
      // and not the property read, which keeps the failure legible.
      const content = (
        row.querySelector(".content") ?? row
      ).getBoundingClientRect();
      return {
        top: Math.round(box.top),
        bottom: Math.round(box.bottom),
        height: Math.round(box.height),
        spills: Math.round(content.bottom) > Math.round(box.bottom) + 1,
      };
    });
    let overlaps = 0;
    for (let index = 1; index < rows.length; index++) {
      if (rows[index].top < rows[index - 1].bottom - 1) {
        overlaps++;
      }
    }
    return { rows, overlaps, spilling: rows.filter(row => row.spills).length };
  });
}

/**
 * Squeeze the tree by dragging the divider as far left as it will go.
 *
 * @param {import("@playwright/test").Page} page
 */
async function starveTree(page) {
  await selectCommit(page, COMMIT_WITH_FILES);
  await dragHandle(page, -400, 12);
  // The clamp keeps the tree at 440px, so this is the narrowest the tree ever gets.
  await page.waitForTimeout(200);
}

test("a starved tree keeps one row per line by default", async ({
  smartlog,
}) => {
  await starveTree(smartlog);

  const { rows, overlaps, spilling } = await rowGeometry(smartlog);
  expect(overlaps).toBe(0);
  expect(spilling).toBe(0);
  // Every row is the same height, which makes the column easy to scan. A subject that does
  // not fit is truncated and does not reflow the graph.
  expect(new Set(rows.map(row => row.height)).size).toBe(1);

  // Height alone does not prove it. A row can keep a fixed height while its children wrap
  // *inside* it and draw over the row below, which is exactly the bug. So this checks that
  // every laid-out item is on one line.
  //
  // The items are compared against each other, not against the row's top edge. The row
  // centres them, so each one has its own offset from that edge, and a smaller box is further
  // down. A fixed tolerance from the top would have to be as large as the tallest item to
  // pass, and a tolerance that large no longer detects a second line. Against each other, the
  // spread is only the difference in leading, a couple of pixels, while a wrapped row puts a
  // whole row-height between the two lines.
  //
  // `.pillgroup` is skipped because it is `display: contents` in this mode. It has no box of
  // its own, and the union of its children reads as a second line whether or not one exists.
  // Measuring the group was the mistake here, so the test measures its children. An *empty*
  // group contributes nothing either way, and it has to be dropped, not flattened. A box of
  // zero height at the origin otherwise reads as an item hundreds of pixels above the row,
  // and no threshold can tell that spread from a real second line.
  const belowFirstLine = await smartlog.evaluate(
    () =>
      Array.from(document.querySelectorAll("#tree .row .content")).filter(
        content => {
          const items = Array.from(content.children)
            .flatMap(child =>
              getComputedStyle(child).display === "contents"
                ? Array.from(child.children)
                : [child]
            )
            .map(item => item.getBoundingClientRect())
            .filter(box => box.height > 0);
          const centres = items.map(box => box.top + box.height / 2);
          return Math.max(...centres) - Math.min(...centres) > 4;
        }
      ).length
  );
  expect(belowFirstLine).toBe(0);

  // The tree must also be too narrow for its content, or the checks above prove nothing. So
  // at least one subject has to be truncated.
  const truncated = await smartlog.evaluate(
    () =>
      Array.from(document.querySelectorAll("#tree .row .subject")).filter(
        subject => subject.scrollWidth > subject.clientWidth + 1
      ).length
  );
  expect(truncated).toBeGreaterThan(0);
});

test("wrapping a starved tree grows the rows instead of overprinting the next one", async ({
  smartlog,
  snapshot,
}) => {
  await starveTree(smartlog);
  await smartlog.locator("#btn-config").click();
  await smartlog.locator('#seg-wraprows button[data-wrap="on"]').click();
  await smartlog.locator("#btn-config-close").click();
  await smartlog.waitForTimeout(200);

  const { rows, overlaps, spilling } = await rowGeometry(smartlog);
  // The purpose of the mode: content stays inside its own row, and the rows still stack in
  // order.
  expect(spilling).toBe(0);
  expect(overlaps).toBe(0);
  // At least one row took a second line. Otherwise this proves nothing about wrapping.
  expect(new Set(rows.map(row => row.height)).size).toBeGreaterThan(1);
  await snapshot("wrapped-rows");
});

test("the wrap choice holds across a reload", async ({ smartlog }) => {
  await smartlog.locator("#btn-config").click();
  await smartlog.locator('#seg-wraprows button[data-wrap="on"]').click();
  await expect(smartlog.locator("body")).toHaveClass(/wrap-rows/);

  await smartlog.reload();
  await smartlog.waitForSelector(".row");

  await expect(smartlog.locator("body")).toHaveClass(/wrap-rows/);
});

/** Thirty-one characters, well past the cap's 24-character default. */
const LONG_BRANCH = "feature/a-branch-name-this-long";

/**
 * The narrowest possible tree, with a branch name long enough to fill a row on its own.
 *
 * A 1080px window leaves the tree at its 440px floor once the panel takes its 640px maximum.
 * That is the half-screen case. The default viewport cannot reach it. At 1400px the same clamp
 * stops the tree at 760px, which is wide enough that nothing here overflows.
 *
 * @param {import("@playwright/test").Page} page
 * @param {{ git: (args: string[]) => Promise<string> }} repository
 */
async function starveTreeWithLongBranch(page, repository) {
  await repository.git(["branch", LONG_BRANCH, "wip-titlecase"]);
  await page.setViewportSize({ width: 1080, height: 900 });
  await reopen(page);
  await selectCommit(page, COMMIT_WITH_FILES);
  await dragHandle(page, -600, 16);
  await page.waitForTimeout(200);
}

/**
 * Rows whose content overflows the width the row gives it.
 *
 * Every assertion below is about what a *starved* row does, so each test calls
 * `starvedRowCount` first. On a tree with spare room, every one of those assertions passes
 * whatever the code does, and the default viewport gives such a tree.
 *
 * @param {import("@playwright/test").Page} page
 */
function starvedRowCount(page) {
  return page.evaluate(
    () =>
      Array.from(document.querySelectorAll("#tree .row .content")).filter(
        content => content.scrollWidth > content.clientWidth + 1
      ).length
  );
}

/**
 * Goto on a starved row.
 *
 * Goto was the last item inside the clipped content, after pills that cannot shrink. So a
 * narrow tree pushed it past the clip edge, and the reader had no way left to check a branch
 * out. That happened on 7 rows of 21 at this width. Goto now has a slot outside that content,
 * which also stops the wrapping mode from giving it a line of its own.
 */
test("a starved tree keeps every Goto inside its own row", async ({
  demoRepository,
  smartlog,
}) => {
  await starveTreeWithLongBranch(smartlog, demoRepository);
  expect(await starvedRowCount(smartlog)).toBeGreaterThan(0);

  const unreachable = await smartlog.evaluate(
    () =>
      Array.from(document.querySelectorAll("#tree .row")).filter(row => {
        const goto = row.querySelector(".goto-btn");
        if (!goto) {
          return false;
        }
        const button = goto.getBoundingClientRect();
        const box = row.getBoundingClientRect();
        // Past the row's right edge, or clipped to nothing. Either way it cannot be clicked.
        return (
          Math.round(button.right) > Math.round(box.right) + 1 ||
          Math.round(button.width) === 0
        );
      }).length
  );
  expect(unreachable).toBe(0);
});

/**
 * Where a wrapped row's extra height came from.
 *
 * The Goto button is invisible until the row is hovered, but it is laid out either way. As the
 * last item inside the wrapping content, it took a flex line to itself on 12 rows of 21, and
 * each of those rows grew by one row-height of empty space. This test counts the lines that
 * hold no visible item, which needs no tolerance. A row's own height is a poor measure,
 * because a subject that wraps inside one flex line makes that line correctly taller than a
 * row.
 */
test("wrapping gives no row a line that holds nothing visible", async ({
  demoRepository,
  smartlog,
}) => {
  await starveTreeWithLongBranch(smartlog, demoRepository);
  await smartlog.locator("#btn-config").click();
  await smartlog.locator('#seg-wraprows button[data-wrap="on"]').click();
  await smartlog.locator("#btn-config-close").click();
  await smartlog.waitForTimeout(200);

  const lineCounts = await smartlog.evaluate(() =>
    Array.from(document.querySelectorAll("#tree .row .content")).map(
      content => {
        // `display: contents` on the pill group gives it no box of its own, so its children
        // are the items. Measuring the group instead reads as a line spanning all of them.
        const items = Array.from(content.children).flatMap(child =>
          getComputedStyle(child).display === "contents"
            ? Array.from(child.children)
            : [child]
        );
        /** @type {Map<number, boolean>} */
        const lines = new Map();
        for (const item of items) {
          const box = item.getBoundingClientRect();
          if (!box.height) {
            continue;
          }
          const line = Math.round((box.top + box.height / 2) / 6);
          const visible = getComputedStyle(item).visibility !== "hidden";
          lines.set(line, (lines.get(line) ?? false) || visible);
        }
        return [...lines.values()];
      }
    )
  );

  const blank = lineCounts.filter(lines => lines.some(visible => !visible));
  expect(blank).toEqual([]);
  // At least one row really did wrap, or no line was measured that could have been blank.
  expect(lineCounts.filter(lines => lines.length > 1).length).toBeGreaterThan(
    0
  );
});

/**
 * The rail dot against the pills beside it.
 *
 * The dot is drawn at the middle of the row's first `--row-height`, so that is where the
 * first line of content has to be. **Wrap onto more lines** broke both halves:
 *
 *   - 2px of top padding pushed every row's content down.
 *   - A first flex line only as tall as its tallest pill left the dot 4px low, and up to 40px
 *     away on a row whose subject wrapped off the first line.
 */
test("a wrapped row keeps its dot on the line its pills are on", async ({
  demoRepository,
  smartlog,
}) => {
  await starveTreeWithLongBranch(smartlog, demoRepository);
  await smartlog.locator("#btn-config").click();
  await smartlog.locator('#seg-wraprows button[data-wrap="on"]').click();
  await smartlog.locator("#btn-config-close").click();
  await smartlog.waitForTimeout(200);

  const offsets = await smartlog.evaluate(() => {
    const centre = (/** @type {Element} */ element) => {
      const box = element.getBoundingClientRect();
      return box.top + box.height / 2;
    };
    return Array.from(document.querySelectorAll("#tree .row"))
      .map(row => {
        const dot = row.querySelector(".rail .node");
        const pill = row.querySelector(".content .pill");
        return dot && pill ? Math.round(centre(dot) - centre(pill)) : null;
      })
      .filter(offset => offset !== null);
  });
  // The test must have measured rows with a pill, or it measured nothing.
  expect(offsets.length).toBeGreaterThan(5);
  expect([...new Set(offsets)]).toEqual([0]);
});

/**
 * The character cap, which is the only thing that stops a long branch name from taking the
 * room that its commit message needs.
 *
 * The test checks both directions, because the row's own overflow clips a pill too. It
 * measures the same pill twice: clipped at the default, and unclipped with the cap off. So the
 * cap does the clipping, not the width.
 */
test("the character cap clips a long branch pill, and the top of its range does not", async ({
  demoRepository,
  smartlog,
}) => {
  await starveTreeWithLongBranch(smartlog, demoRepository);
  const pill = smartlog.locator(`#tree .pill`, { hasText: LONG_BRANCH });

  const clipped = () =>
    pill.evaluate(element => element.scrollWidth > element.clientWidth + 1);
  expect(await clipped()).toBe(true);
  // A hover still shows the whole name, which makes the clipping acceptable.
  await expect(pill).toHaveAttribute("title", LONG_BRANCH);

  await smartlog.locator("#btn-config").click();
  await smartlog.locator("#rng-pillchars").fill("48");
  await expect(smartlog.locator("#val-pillchars")).toHaveText("No limit");
  await smartlog.locator("#btn-config-close").click();

  expect(await clipped()).toBe(false);
});
