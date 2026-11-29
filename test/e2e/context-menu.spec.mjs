/**
 * The commit context menu, and the split panel that it opens.
 *
 * The menu used to close only on one of its own entries or on Escape. It stayed open through
 * a whole sequence of clicks elsewhere, such as selecting rows and opening diffs, and it still
 * named the commit that it was opened on. Every other menu on the platform closes when you
 * click outside it, so the dismissal tests cover each way to close the menu.
 *
 * The split panel is here because the menu is the only way to open it. These tests cover
 * choosing the hunks. `operations.spec.mjs` covers applying a split, and the two commits that
 * result.
 */
import { expect, reopen, test } from "./fixtures/demoRepo.mjs";
import {
  descriptionOf,
  expectMessage,
  REBASE_ONTO_TRUNK,
  selectCommit,
} from "./fixtures/interactions.mjs";

test("right-clicking a stacked commit lists its rebase destinations", async ({
  smartlog,
  snapshot,
}) => {
  await smartlog
    .getByText("feat(pad): add padStart")
    .click({ button: "right" });
  await expect(smartlog.locator("#menu.open")).toBeVisible();
  // The picture holds the menu alone. The menu's head line names the commit that the entries
  // act on, and that name makes the picture checkable. A mask over it would leave a list of
  // labels tied to no commit.
  await snapshot("commit-context-menu", { locator: smartlog.locator("#menu") });
});

test("the gh stack section appears only on a commit whose branch has an open pull request", async ({
  smartlog,
}) => {
  const menu = smartlog.locator("#menu");
  const taking = menu.locator(".item", { hasText: "Take GitHub's version" });

  // pad-utils carries the open #205.
  await smartlog
    .getByText("feat(pad): add padStart")
    .click({ button: "right" });
  await expect(taking).toHaveCount(1);
  expect(await descriptionOf(taking)).toContain(
    "point every branch of this stack at the commit that its remote branch has"
  );
  await smartlog.keyboard.press("Escape");

  // escape-html was never pushed, so there is no pull request for a stack action to act on.
  await smartlog.getByText("feat: add escapeHtml").click({ button: "right" });
  await expect(menu).toBeVisible();
  await expect(taking).toHaveCount(0);
  await expect(menu).not.toContainText("gh stack");
});

test("Link stack says why it has nothing to do, and Unstack names the stack it dissolves", async ({
  smartlog,
  fakeGitHub,
}) => {
  const menu = smartlog.locator("#menu");
  // The demo's GitHub links case-utils, pad-utils, and trim-utils as stack #207 already.
  await smartlog
    .getByText("feat(pad): add padStart")
    .click({ button: "right" });
  await expect(menu.locator(".item", { hasText: "Link stack" })).toHaveText(
    "Link stack — GitHub already links these pull requests, as stack #207."
  );

  await menu.getByText("Unstack #207", { exact: true }).click();
  await expectMessage(smartlog, "Unstacked #207 on GitHub");
  expect(
    fakeGitHub
      .calls()
      .map(call => call.args)
      .filter(args => args[0] === "stack")
  ).toEqual([["stack", "unstack", "207"]]);
});

/**
 * The two rebases that take the checked-out commit as one end.
 *
 * The demo opens on `main`, a trunk commit, so each test first checks out the commit that it
 * needs. Each test asserts the parent that git ends up with, because the message reads the
 * same whichever commit the rebase landed on.
 */
test("a commit rebases onto the checked-out commit, with its branch", async ({
  demoRepository,
  smartlog,
}) => {
  await demoRepository.git(["checkout", "trim-utils"]);
  await reopen(smartlog);

  // escape-html is one commit in a stack of its own, so nothing else moves with it.
  await smartlog.getByText("feat: add escapeHtml").click({ button: "right" });
  await smartlog
    .getByText(
      "Rebase this commit and its descendants onto checked-out commit",
      {
        exact: true,
      }
    )
    .click();
  await expectMessage(smartlog, "Rebased escape-html");

  expect(await demoRepository.git(["rev-parse", "escape-html~1"])).toBe(
    await demoRepository.git(["rev-parse", "trim-utils"])
  );
  // The checked-out branch is the destination, so it stays where it was.
  expect(await demoRepository.git(["rev-parse", "--abbrev-ref", "HEAD"])).toBe(
    "trim-utils"
  );
});

test("the checked-out commit rebases onto the clicked commit, and HEAD follows", async ({
  demoRepository,
  smartlog,
}) => {
  await demoRepository.git(["checkout", "escape-html"]);
  await reopen(smartlog);

  await smartlog
    .getByText("feat(pad): add padStart")
    .click({ button: "right" });
  await smartlog
    .getByText(
      "Rebase checked-out commit and its descendants onto this commit",
      {
        exact: true,
      }
    )
    .click();
  await expectMessage(smartlog, "Rebased escape-html");

  expect(await demoRepository.git(["rev-parse", "escape-html~1"])).toBe(
    await demoRepository.git(["rev-parse", "pad-utils"])
  );
  expect(await demoRepository.git(["rev-parse", "--abbrev-ref", "HEAD"])).toBe(
    "escape-html"
  );
  expect(await demoRepository.git(["status", "--porcelain"])).toBe("");
});

test("a rebase that cannot run is dimmed, with the reason", async ({
  demoRepository,
  smartlog,
}) => {
  const menu = smartlog.locator("#menu");
  // Only the rebases. A stacked commit's `gh stack` entries are dimmed too, for a reason of
  // their own.
  const dimmed = menu.locator(".item.text-muted", { hasText: "Rebase" });

  // HEAD is on `main`, a trunk commit. That commit can be a destination, but a rebase cannot
  // move it.
  await smartlog
    .getByText("feat(pad): add padStart")
    .click({ button: "right" });
  await expect(dimmed).toHaveText([
    "Rebase checked-out commit and its descendants onto this commit — the checked-out commit is on trunk",
  ]);
  await smartlog.keyboard.press("Escape");

  await demoRepository.git(["checkout", "trim-utils"]);
  await reopen(smartlog);

  // This is the commit directly under the checked-out one. Moving it onto the checked-out
  // commit would put it on top of itself, and the checked-out commit is already on it.
  await smartlog
    .getByText("test(trim): cover collapseWhitespace")
    .click({ button: "right" });
  await expect(dimmed).toHaveText([
    "Rebase this commit and its descendants onto checked-out commit — the checked-out commit is one of its descendants",
    "Rebase checked-out commit and its descendants onto this commit — already on this commit",
  ]);
  await smartlog.keyboard.press("Escape");

  // The checked-out commit has no second commit to pair with, so its menu omits both entries.
  await smartlog
    .getByText("test(pad): cover padStart (local, unpushed)")
    .click({ button: "right" });
  await expect(
    menu.locator(".item", { hasText: "checked-out commit" })
  ).toHaveCount(0);
  await expect(
    menu.getByText(REBASE_ONTO_TRUNK, { exact: true })
  ).toBeVisible();
});

test("a stack's bottom commit cannot rebase onto the base it is already on", async ({
  smartlog,
}) => {
  // escape-html forks straight off a trunk commit, which is its stack base.
  await smartlog.getByText("feat: add escapeHtml").click({ button: "right" });
  await expect(
    smartlog.locator("#menu .item", { hasText: "onto stack base" })
  ).toHaveText(
    "Rebase this commit and its descendants onto stack base — already on the stack base"
  );
});

test("clicking outside dismisses the menu, and the row clicked still responds", async ({
  smartlog,
}) => {
  await smartlog
    .getByText("feat(pad): add padStart")
    .click({ button: "right" });
  await expect(smartlog.locator("#menu.open")).toBeVisible();

  await smartlog.getByText("feat(case): add camelCase").click();

  await expect(smartlog.locator("#menu.open")).toBeHidden();
  // The dismissal must not consume the click that caused it. The clicked row is selected as
  // usual, which is why the menu closes on `pointerdown` and not on `click`.
  await smartlog.waitForSelector("#sidebar.open #filelist .file");
});

test("right-clicking another commit moves the menu instead of dismissing it", async ({
  smartlog,
}) => {
  // A right-click starts with a pointerdown too, so the handler that closes the menu also
  // runs on the gesture that opens the next one. Both state writes land in one render, and
  // the new menu must be the result. An obvious way to break this is a menu that disappears
  // on every second right-click.
  await smartlog
    .getByText("feat(pad): add padStart")
    .click({ button: "right" });
  await expect(smartlog.locator("#menu")).toContainText(
    "feat(pad): add padStart"
  );

  await smartlog
    .getByText("feat(case): add camelCase")
    .click({ button: "right" });

  await expect(smartlog.locator("#menu.open")).toBeVisible();
  await expect(smartlog.locator("#menu")).toContainText(
    "feat(case): add camelCase"
  );
});

test("Escape closes the menu before the panel underneath it", async ({
  smartlog,
}) => {
  await selectCommit(smartlog, "feat(case): add camelCase");
  await smartlog
    .getByText("feat(case): add camelCase")
    .click({ button: "right" });
  await expect(smartlog.locator("#menu.open")).toBeVisible();

  await smartlog.keyboard.press("Escape");

  await expect(smartlog.locator("#menu.open")).toBeHidden();
  await expect(smartlog.locator("#sidebar.open")).toBeVisible();

  // Escape reaches the selection only after the menu is gone.
  await smartlog.keyboard.press("Escape");
  await expect(smartlog.locator("#sidebar.open")).toBeHidden();
});

/**
 * Copy commit hash, and what it puts on the clipboard.
 *
 * The clipboard gets the full forty characters, where the row prints eight. The test asserts
 * the clipboard and not only the message. A message that names the short sha would read the
 * same whether the write carried the whole sha, the eight characters on screen, or nothing.
 *
 * Playwright withholds clipboard access until a test grants it. The real hosts have access by
 * default: a VS Code webview and a page served from localhost are both permitted.
 */
test("Copy commit hash puts the whole sha on the clipboard", async ({
  context,
  demoRepository,
  smartlog,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const sha = await demoRepository.git(["rev-parse", "case-utils"]);

  await smartlog
    .getByText("feat(case): add snakeCase")
    .click({ button: "right" });
  await smartlog.getByText("Copy commit hash").click();

  await expectMessage(smartlog, `Copied ${sha.slice(0, 8)} ✓`);
  expect(await smartlog.evaluate(() => navigator.clipboard.readText())).toBe(
    sha
  );
  expect(sha).toHaveLength(40);
});

/**
 * Copy branch name, which is one entry per branch on the commit.
 *
 * The test covers three cases, one per branch count. A commit with no branch offers no entry.
 * A commit with one branch gets the bare label. A commit with two gets each branch's name in
 * the label, because the two entries would otherwise be identical.
 */
test("Copy branch name offers one entry per branch, and none without", async ({
  context,
  demoRepository,
  smartlog,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const menu = smartlog.locator("#menu");

  // One branch: the label stays bare, and the description names the branch.
  await smartlog
    .getByText("feat(pad): add padStart")
    .click({ button: "right" });
  await expect(
    menu.locator(".item", { hasText: /^Copy branch name$/ })
  ).toHaveAttribute("title", "Copy pad-utils to the clipboard");
  await menu.getByText("Copy branch name", { exact: true }).click();
  await expectMessage(smartlog, "Copied pad-utils ✓");
  expect(await smartlog.evaluate(() => navigator.clipboard.readText())).toBe(
    "pad-utils"
  );

  // No branch: nothing to copy, so no entry. Submit treats the same commit the same way.
  await smartlog
    .getByText("feat(case): add camelCase")
    .click({ button: "right" });
  await expect(menu).toContainText("Copy commit hash");
  await expect(menu).not.toContainText("Copy branch name");

  // Two branches on one commit: each entry carries its own name.
  await demoRepository.git(["branch", "second-name", "pad-utils"]);
  await reopen(smartlog);
  await smartlog
    .getByText("feat(pad): add padStart")
    .click({ button: "right" });
  await expect(
    menu.locator(".item", { hasText: /^Copy branch name / })
  ).toHaveText(["Copy branch name pad-utils", "Copy branch name second-name"]);

  await menu.getByText("Copy branch name second-name").click();
  await expectMessage(smartlog, "Copied second-name ✓");
  expect(await smartlog.evaluate(() => navigator.clipboard.readText())).toBe(
    "second-name"
  );
});

/**
 * The two rows where the rest of the menu differs from the usual one.
 *
 * The HEAD row offers no Goto, so Copy opens the first section. A separator in that place
 * would put a hairline directly under the heading. During a conflict, `commitMenuItems`
 * returns one entry plus a refusal that names the conflict. Reading a sha is as safe then as
 * at any other time, and a conflict is when a reader most often needs to quote one.
 */
test("Copy commit hash is offered on the HEAD row and mid-conflict", async ({
  demoRepository,
  smartlog,
}) => {
  const menu = smartlog.locator("#menu");
  // This test avoids a defect that is older than the Copy entry. The conflict banner shortens
  // the tree, a right-click that opens the commit panel re-clamps the tree's scroll, and
  // `ContextMenu` closes on that scroll. A viewport tall enough never to scroll keeps the
  // defect out of assertions that are about something else.
  await smartlog.setViewportSize({ width: 1400, height: 1400 });
  await demoRepository.git(["checkout", "case-utils"]);
  await reopen(smartlog);

  await smartlog
    .getByText("feat(case): add snakeCase")
    .click({ button: "right" });
  await expect(
    menu.locator(".item", { hasText: "Copy commit hash" })
  ).toHaveAttribute("title", /Copy the full sha, [0-9a-f]{40},/);
  // The pattern is anchored, because `Delete branch case-utils — you have case-utils checked
  // out — Goto another commit first` contains the word too, and a substring match would find
  // that entry.
  await expect(menu.locator(".item", { hasText: /^Goto$/ })).toHaveCount(0);
  await smartlog.keyboard.press("Escape");

  // truncate-words and trunk both rewrite the same line of src/truncate.js.
  await smartlog
    .getByText("feat(truncate): break at word boundaries")
    .click({ button: "right" });
  await smartlog.getByText(REBASE_ONTO_TRUNK, { exact: true }).click();
  await smartlog.waitForSelector("#conflict.open");
  // Wait for the message, not just the banner. The banner appears with the model that the
  // rebase returned. The tree then lays out again and scrolls, and the menu closes on a
  // scroll by design. Waiting for the action to finish stops that scroll from racing the
  // right-click below.
  await expectMessage(smartlog, "Rebase stopped on a conflict");
  await smartlog
    .getByText("feat(truncate): break at word boundaries")
    .click({ button: "right" });

  // One retrying assertion covers both entries, not two assertions in sequence. A read taken
  // between two assertions can find the menu before React has filled it, or after something
  // dismissed it, and both were flaky. Anchored labels and a count of two identify the pair.
  await expect(
    menu.locator(".item", {
      hasText: /^(Copy commit hash|Rebase — finish the conflict first)$/,
    })
  ).toHaveCount(2);
});

test("the split panel lists a commit's changes as selectable hunks", async ({
  smartlog,
  snapshot,
}) => {
  // wip-titlecase's tip edits two regions of one file, so it is the fixture's
  // only commit with more than one hunk to choose between.
  await smartlog
    .getByText("wip(case): note small-word handling TODO")
    .click({ button: "right" });
  await smartlog.getByText("Split into two commits…").click();
  await smartlog.waitForSelector("#split-panel .hunk");
  await smartlog
    .locator("#split-panel .hunk")
    .first()
    .locator(".hunk-head")
    .click();
  await snapshot("split-panel-one-hunk-chosen", {
    locator: smartlog.locator("#split-panel"),
  });
});

test("selecting every hunk blocks the split, since the second commit would be empty", async ({
  smartlog,
  snapshot,
}) => {
  await smartlog
    .getByText("wip(case): note small-word handling TODO")
    .click({ button: "right" });
  await smartlog.getByText("Split into two commits…").click();
  await smartlog.waitForSelector("#split-panel .hunk");
  for (const hunk of await smartlog
    .locator("#split-panel .hunk .hunk-head")
    .all()) {
    await hunk.click();
  }
  await expect(smartlog.locator("#split-apply")).toBeDisabled();
  await snapshot("split-panel-all-hunks-chosen", {
    locator: smartlog.locator("#split-panel"),
  });
});
