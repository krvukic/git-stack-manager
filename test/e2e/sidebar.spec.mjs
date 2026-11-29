/**
 * The commit panel: what a selection puts on screen, and the read-only views it opens.
 *
 * No test here rewrites history. `operations.spec.mjs` covers every rewrite that the panel's
 * buttons start. These tests cover a panel that opens correctly filled, and two parts of it
 * that a unit test cannot reach: the diff overlay, and gestures on the description box that
 * the browser also handles in its own way.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { TEAL_PNG } from "../../scripts/git-fixture.mjs";
import { present } from "../present.mjs";
import { expect, reopen, test } from "./fixtures/demoRepo.mjs";
import { boxOf, selectCommit } from "./fixtures/interactions.mjs";

/**
 * The demo commit with a body and a single modified file.
 *
 * So its diff holds both an addition and a removal. Its body is taller than the description
 * box's 110px starting height, so the fit-to-content gesture has something to do, and the
 * assertions test real clipping and not an arbitrary number.
 */
const COMMIT_WITH_BODY = "wip(case): note small-word handling TODO";

test("selecting a commit opens the sidebar with its message and files", async ({
  smartlog,
  snapshot,
}) => {
  await selectCommit(smartlog, "feat(case): add camelCase");
  await snapshot("sidebar-selected-commit");
});

test("the commit panel divides its sections, and offers no rebase of its own", async ({
  smartlog,
}) => {
  await selectCommit(smartlog, "feat(pad): add padStart");
  // One line above each of the message, the submit buttons, and the files.
  await expect(smartlog.locator("#sidebar hr")).toHaveCount(3);
  // Every rebase is in the right-click menu, which shows the destination next to the commit.
  await expect(smartlog.locator("#sidebar button:not(.iconbtn)")).toHaveText([
    "Amend message",
    "Goto",
    "Submit → #205",
    "Submit stack (2)",
    /^View changes in /,
    "Open all files",
  ]);
});

test("a dirty working copy shows the uncommitted chip and its files", async ({
  demoRepository,
  smartlog,
  snapshot,
}) => {
  await demoRepository.git(["checkout", "trim-utils"]);
  await writeFile(
    join(demoRepository.path, "src", "trim.js"),
    "export const collapseWhitespace = (s) => s.replace(/\\s+/g, ' ').trim().normalize();\n"
  );
  await reopen(smartlog);
  // No click first. The rows are on screen as soon as there is a file to select, and the
  // chip opens the changes overlay, which `operations.spec.mjs` covers.
  await expect(smartlog.locator("#wc .files .file")).toBeVisible();
  await snapshot("uncommitted-changes");
});

test("keyboard navigation moves through commit rows and skips bases", async ({
  smartlog,
  snapshot,
}) => {
  await smartlog.locator("#tree").click();
  for (let step = 0; step < 3; step++) {
    await smartlog.keyboard.press("ArrowDown");
  }
  await smartlog.waitForSelector("#sidebar.open #filelist .file");
  await snapshot("keyboard-third-row");
});

/** @param {import("@playwright/test").Page} page */
async function descriptionHeight(page) {
  return Math.round((await boxOf(page, "#msg-body")).height);
}

/**
 * Double-click the textarea's own resize corner.
 *
 * @param {import("@playwright/test").Page} page
 */
async function dblclickGrip(page) {
  const box = await boxOf(page, "#msg-body");
  await page.mouse.dblclick(box.x + box.width - 5, box.y + box.height - 5);
  await page.waitForTimeout(150);
}

test("double-clicking the description grip fits the box to the message, and back", async ({
  smartlog,
}) => {
  await selectCommit(smartlog, COMMIT_WITH_BODY);

  // The body does not fit at the starting height. Otherwise this test proves nothing.
  expect(await descriptionHeight(smartlog)).toBe(110);
  expect(
    await smartlog
      .locator("#msg-body")
      .evaluate(box => box.scrollHeight > box.clientHeight + 1)
  ).toBe(true);

  await dblclickGrip(smartlog);
  const fitted = await descriptionHeight(smartlog);
  expect(fitted).toBeGreaterThan(110);
  // `scrollHeight` omits the border on a border-box element, so fitting to it exactly left
  // the box a border's width short, and the last line still scrolled. This assertion checks
  // for that.
  expect(
    await smartlog
      .locator("#msg-body")
      .evaluate(box => box.scrollHeight > box.clientHeight + 1)
  ).toBe(false);

  // A second double-click restores the starting height, so the gesture toggles and does not
  // only grow the box.
  await dblclickGrip(smartlog);
  expect(await descriptionHeight(smartlog)).toBe(110);
});

test("double-clicking inside the description still selects a word", async ({
  smartlog,
}) => {
  await selectCommit(smartlog, COMMIT_WITH_BODY);

  const box = await boxOf(smartlog, "#msg-body");
  await smartlog.mouse.dblclick(box.x + 40, box.y + 14);
  await smartlog.waitForTimeout(150);

  // Only the corner resizes. Taking word selection away across the whole box would be worse
  // than the problem that the gesture solves.
  expect(await descriptionHeight(smartlog)).toBe(110);
  expect(
    await smartlog.locator("#msg-body").evaluate(element => {
      const area = /** @type {HTMLTextAreaElement} */ (element);
      return area.value.slice(area.selectionStart, area.selectionEnd).trim()
        .length;
    })
  ).toBeGreaterThan(0);
});

test("View changes shows every file's diff for the commit, read-only", async ({
  smartlog,
  snapshot,
}) => {
  await selectCommit(smartlog, COMMIT_WITH_BODY);
  await smartlog.locator("#btn-view-changes").click();
  await expect(smartlog.locator("#changes.open")).toBeVisible();

  // The heading names the commit, so it is clear which diff is on screen.
  await expect(smartlog.locator("#changes-title")).toContainText("Changes in");
  await expect(smartlog.locator("#changes .dffile")).toHaveCount(1);
  // Both gutters hold line numbers. Without them, a reader who wants to edit a line cannot
  // tell which line of the current file it is.
  const firstContext = smartlog.locator("#changes .dfline.context").first();
  await expect(firstContext.locator(".ln").first()).not.toBeEmpty();
  await expect(firstContext.locator(".ln").nth(1)).not.toBeEmpty();
  // An addition has no old number and a removal has no new one. The empty gutter marks a line
  // that exists on one side only.
  await expect(
    smartlog.locator("#changes .dfline.add .ln").first()
  ).toBeEmpty();
  await expect(smartlog.locator("#changes .dfline.del .ln").nth(1)).toBeEmpty();
  await snapshot("changes-overlay", { locator: smartlog.locator("#changes") });

  // Escape closes the diff, and the sidebar that opened it stays open.
  await smartlog.keyboard.press("Escape");
  await expect(smartlog.locator("#changes.open")).toBeHidden();
  await expect(smartlog.locator("#sidebar.open")).toBeVisible();
});

test("an image in the overlay is drawn rather than noted as binary", async ({
  demoRepository,
  smartlog,
}) => {
  await demoRepository.git(["checkout", "trim-utils"]);
  await writeFile(join(demoRepository.path, "logo.png"), TEAL_PNG);
  await demoRepository.git(["add", "logo.png"]);
  await demoRepository.git(["commit", "-m", "docs(readme): add the logo"]);
  await reopen(smartlog);

  await selectCommit(smartlog, "docs(readme): add the logo");
  await smartlog.locator("#btn-view-changes").click();
  await expect(smartlog.locator("#changes .dfimage img")).toHaveCount(1);

  // The image is decoded, not merely present. The overlay's content policy blocks every image
  // source that it does not name, and a blocked `data:` URI leaves an `<img>` that reports
  // zero by zero. That is the one failure that a DOM snapshot cannot tell from a working
  // preview. The fixture is 64×48, so the width proves that the bytes arrived intact, and not
  // only that something drew.
  await expect
    .poll(() =>
      smartlog
        .locator("#changes .dfimage img")
        .evaluate(image => /** @type {HTMLImageElement} */ (image).naturalWidth)
    )
    .toBe(64);
  // The picture replaces the "Binary file" note, and the caption names the side that exists.
  // An addition has no parent version, so "Before" would be a placeholder beside the picture.
  await expect(smartlog.locator("#changes")).not.toContainText("Binary file");
  await expect(smartlog.locator("#changes .dfimage figcaption")).toContainText(
    "After — 140 B"
  );
});

test("each file row has its own actions, shown on hover", async ({
  smartlog,
}) => {
  await selectCommit(smartlog, COMMIT_WITH_BODY);
  const row = smartlog.locator("#filelist .file").first();

  // The actions are hidden until the pointer is on the row, so the list stays a list of
  // paths. They are on the row and not in the header. A header button that acted on a
  // "selected" file took one click to select and another to act, and the selecting click
  // already opened a tab. The row's actions replaced that design.
  await expect(row.locator(".iconbtn.diff")).toBeHidden();
  await row.hover();
  await expect(row.locator(".iconbtn.diff")).toBeVisible();
  await expect(row.locator(".iconbtn.file")).toBeVisible();

  // One click opens the diff for that row's file, with no selection step.
  await row.locator(".iconbtn.diff").click();
  await expect(smartlog.locator("#changes.open")).toBeVisible();
  // The overlay shows the one file, unlike View changes. The title is the path, not the hash.
  await expect(smartlog.locator("#changes-title")).toContainText(
    "src/titlecase.js"
  );
  await expect(smartlog.locator("#changes .dffile")).toHaveCount(1);
});

test("clicking a file name opens its diff once the Config drawer asks for one", async ({
  smartlog,
}) => {
  await selectCommit(smartlog, COMMIT_WITH_BODY);

  // By default the click opens the file. In web mode the system's opener takes the file, and
  // no overlay opens.
  await smartlog.locator("#filelist .file .fp").first().click();
  await expect(smartlog.locator("#changes.open")).toBeHidden();

  await smartlog.locator("#btn-config").click();
  await smartlog
    .locator('#seg-fileclick button[data-fileclick="diff"]')
    .click();
  await smartlog.locator("#btn-config-close").click();
  await selectCommit(smartlog, COMMIT_WITH_BODY);
  await smartlog.locator("#filelist .file .fp").first().click();
  await expect(smartlog.locator("#changes.open")).toBeVisible();
});

/**
 * The host controls whether the editor takes focus, so a browser test can only check the
 * request that carries the choice. Both hosts are stubbed here for a second reason. The web
 * host answers `openFile` by passing the path to the desktop's own opener, and a test that let
 * the request through would launch whatever program the machine associates with `.js`.
 */
test("holding the accelerator asks for a tab that leaves focus in the panel", async ({
  smartlog,
}) => {
  /** @type {{ path: string, sha: string, background: boolean }[]} */
  const asked = [];
  await smartlog.route("**/api/openFile", async route => {
    asked.push(route.request().postDataJSON());
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ ok: true }),
    });
  });
  await selectCommit(smartlog, COMMIT_WITH_BODY);
  const row = smartlog.locator("#filelist .file").first();

  await row.click();
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0].background).toBe(false);

  // `ControlOrMeta` is Command on a Mac and Control everywhere else, and the click handler
  // reads the same split. So this click uses the modifier that a reader on this machine would
  // use.
  await row.click({ modifiers: ["ControlOrMeta"] });
  await expect.poll(() => asked.length).toBe(2);
  expect(asked[1].background).toBe(true);
});

/**
 * One request carries every path, and not one request per file. The host opens the files in
 * sequence, and the tabs appear in the order that the editors opened. Separate requests would
 * race, and the tab strip could end up in a different order from the list that was clicked.
 */
test("Open all files sends every path that the list shows, in the order it shows them", async ({
  demoRepository,
  smartlog,
}) => {
  /** @type {{ paths: string[], sha: string } | undefined} */
  let sent;
  await smartlog.route("**/api/openFiles", async route => {
    sent = route.request().postDataJSON();
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ ok: true }),
    });
  });
  // Every commit in the demo repository touches one file, and a list of one cannot test order
  // or a count. The commit is made here and not in the fixture, because a new row there would
  // change every snapshot baseline in the suite.
  await demoRepository.git(["checkout", "case-utils"]);
  await writeFile(
    join(demoRepository.path, "src", "zip.js"),
    "export const zip = (left, right) => left.map((x, i) => [x, right[i]]);\n"
  );
  await writeFile(
    join(demoRepository.path, "src", "apex.js"),
    "export const apex = (values) => Math.max(...values);\n"
  );
  await demoRepository.git(["add", "-A"]);
  await demoRepository.git(["commit", "-m", "feat(seq): zip and apex"]);
  await reopen(smartlog);

  await selectCommit(smartlog, "feat(seq): zip and apex");
  // `[data-path]` matches the rows alone. A row's own file icon has the class `file` too, so
  // the bare selector counts each row twice, and the extra matches have no path.
  const shown = await smartlog
    .locator("#filelist .file[data-path]")
    .evaluateAll(rows => rows.map(row => row.dataset.path));
  expect(shown).toEqual(["src/apex.js", "src/zip.js"]);

  // The count is in the tooltip and not in the label, so the button's width does not change
  // between commits. A wrong count would mean that the button and the list disagree.
  await expect(smartlog.locator("#btn-open-all-files")).toHaveAttribute(
    "title",
    `Open all ${shown.length} files in tabs, leaving focus here.`
  );
  await smartlog.locator("#btn-open-all-files").click();
  await expect.poll(() => sent).not.toBeUndefined();
  expect(present(sent, "an openFiles request").paths).toEqual(shown);
});
