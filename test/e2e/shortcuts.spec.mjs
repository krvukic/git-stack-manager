/**
 * The keys, and the two states where a key must do nothing.
 *
 * `shortcuts.mts` maps keys to actions, and `actionGuards.mts` checks whether an action may
 * run. Both are unit-tested. These tests cover the wiring that only a browser has: a real
 * focus target and a real modifier flag. Only those two guards stop a reader who writes a
 * commit message from rewriting history. Every letter that the table binds appears in ordinary
 * prose, and the newline between two paragraphs is the Goto key.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, reopen, stateOf, test } from "./fixtures/demoRepo.mjs";
import { expectMessage, selectCommit } from "./fixtures/interactions.mjs";

/** Every key that the table binds to a letter, in a summary that a reader could plausibly write. */
const SUMMARY = "fix(trim): rework the absorb junk, and log a real error?";
/** Two paragraphs, so the Enter between them is pressed rather than described. */
const DESCRIPTION = "Absorb ate the line.\nUndo, refresh and log misread it.";

/**
 * Makes the working copy dirty on trim-utils. A dirty working copy enables Absorb, which its
 * guard otherwise blocks, and makes the commit form reachable.
 *
 * The edit changes the line that `feat(trim): add collapseWhitespace` introduced, so absorb
 * has exactly one commit to place it in.
 *
 * @param {import("./fixtures/demoRepo.mjs").DemoRepository} demoRepository
 * @param {import("@playwright/test").Page} smartlog
 */
async function dirtyWorkingCopy(demoRepository, smartlog) {
  await demoRepository.git(["checkout", "trim-utils"]);
  await writeFile(
    join(demoRepository.path, "src", "trim.js"),
    "export const collapseWhitespace = (s) => s.replace(/\\s+/gu, ' ').trim();\n"
  );
  await reopen(smartlog);
}

/**
 * Press a key with nothing focused, so the key goes to the document as a reader's keystroke
 * does.
 *
 * The button that ran an action unmounts under the pointer, and a key pressed while
 * `activeElement` is a removed node reaches no handler. A blur first puts the document back in
 * the event path, so the test drives the shortcut and not the browser's recovery.
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} key
 */
async function pressGlobally(page, key) {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  });
  await page.keyboard.press(key);
}

test("a shortcut key typed into a message stays text", async ({
  demoRepository,
  smartlog,
}) => {
  await dirtyWorkingCopy(demoRepository, smartlog);
  // The selected commit is not the one HEAD is on. Enter would check the selection out, and j
  // and k would move the selection off it, so each of those keys has something to break.
  await selectCommit(smartlog, "feat(case): add camelCase");
  const before = await stateOf(demoRepository);
  const showing = await smartlog.locator("#sidebar h3").textContent();
  await smartlog.locator("#btn-commit").click();

  await smartlog.locator("#commit-subject").pressSequentially(SUMMARY);
  await smartlog.locator("#commit-body").pressSequentially(DESCRIPTION);

  await expect(smartlog.locator("#commit-subject")).toHaveValue(SUMMARY);
  await expect(smartlog.locator("#commit-body")).toHaveValue(DESCRIPTION);
  // Each assertion checks what a key would have left on screen: `a` opens the absorb preview,
  // `j` and `k` move the selection, `l` opens the Activity panel, and `?` opens the help
  // drawer.
  await expect(smartlog.locator("#btn-absorb-apply")).toHaveCount(0);
  await expect(smartlog.locator("#sidebar h3")).toHaveText(String(showing));
  await expect(smartlog.locator("#activity")).toBeHidden();
  await expect(smartlog.locator("#help.open")).toBeHidden();
  // `u` and the newline are the two keys that reach git: an undo of the session's last
  // action, and a checkout of the selected commit.
  expect(await stateOf(demoRepository)).toEqual(before);
});

test("Enter presses the focused button, and does not Goto the selected commit", async ({
  demoRepository,
  smartlog,
}) => {
  // The selected commit is not the one HEAD is on, so Enter would have a Goto to run.
  await selectCommit(smartlog, "feat(case): add camelCase");
  const before = await stateOf(demoRepository);

  await smartlog.locator("#btn-view-changes").focus();
  await smartlog.keyboard.press("Enter");

  // The button's own action ran, and Goto did not check out the selected commit.
  await expect(smartlog.locator("#changes.open")).toBeVisible();
  expect(await stateOf(demoRepository)).toEqual(before);
});

test("after the selection moves, Enter runs Goto and does not press the clicked button", async ({
  demoRepository,
  smartlog,
}) => {
  // A clicked button keeps focus but shows no focus ring. After `j`, Enter must Goto the
  // commit that the selection moved to, and must not press the button again.
  await smartlog.locator("#btn-activity").click();
  await expect(smartlog.locator("#activity")).toBeVisible();

  await smartlog.keyboard.press("j");
  await smartlog.keyboard.press("Enter");

  await expectMessage(smartlog, "Checked out");
  await expect(smartlog.locator("#activity")).toBeVisible();
  expect(
    await demoRepository.git(["symbolic-ref", "--short", "HEAD"])
  ).not.toBe("trim-utils");
});

test("a key pressed with a modifier runs no shortcut", async ({
  demoRepository,
  smartlog,
}) => {
  await dirtyWorkingCopy(demoRepository, smartlog);

  // The chords are pressed on the document and not in an input, so the focus guard cannot be
  // what stops them. Control+A selects the page's text, and a reader who presses it must not
  // absorb the working copy into history.
  for (const chord of ["Control+a", "Alt+a", "Alt+l"]) {
    await pressGlobally(smartlog, chord);
  }

  // Both actions are available in this state, because the working copy is dirty and the
  // Activity panel is closed. So a guard that only checked the key would run both here.
  await expect(smartlog.locator("#btn-absorb")).toBeEnabled();
  await expect(smartlog.locator("#btn-absorb-apply")).toHaveCount(0);
  await expect(smartlog.locator("#activity")).toBeHidden();
});

test("Absorb and Undo run from their keys, as they do from their buttons", async ({
  demoRepository,
  smartlog,
}) => {
  await dirtyWorkingCopy(demoRepository, smartlog);
  const before = await demoRepository.git(["rev-parse", "trim-utils"]);

  await pressGlobally(smartlog, "a");
  await smartlog.locator("#btn-absorb-apply").click();
  await expectMessage(smartlog, "Absorbed 1 change");
  expect(await demoRepository.git(["rev-parse", "trim-utils"])).not.toBe(
    before
  );

  await pressGlobally(smartlog, "u");
  await expectMessage(smartlog, "Undid Absorb");

  expect(await demoRepository.git(["rev-parse", "trim-utils"])).toBe(before);
  // Undo restores refs and never the working copy, so the change that absorb folded into the
  // commit is back where it started: modified, and nothing staged.
  expect(await demoRepository.git(["status", "--porcelain"])).toBe(
    " M src/trim.js"
  );
});
