/**
 * The operations that rewrite history, driven through the UI.
 *
 * Each test photographs the result *and* asserts the resulting git state. The two halves catch
 * different failures. The picture catches a graph that draws wrong, and the git assertions
 * catch a rewrite that writes the wrong commits. The git assertions also stop
 * `just test-e2e-update` from accepting a bad picture. A screenshot alone proves that the UI
 * drew something plausible, not that the commits moved.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, reopen, stateOf, test } from "./fixtures/demoRepo.mjs";
import {
  descriptionOf,
  expectLogEntry,
  expectMessage,
  REBASE_ONTO_TRUNK,
  selectCommit,
} from "./fixtures/interactions.mjs";

/**
 * The checkbox that puts one uncommitted path into the next commit, or leaves it out.
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} path
 */
const pickOf = (page, path) =>
  page.locator("#wc .file", { hasText: path }).locator(".pick");

test("Goto checks out the branch on a commit row", async ({
  demoRepository,
  smartlog,
  snapshot,
}) => {
  const row = smartlog.locator(".row", {
    hasText: "feat(mask): add maskEmail",
  });
  await row.hover();
  await row.locator(".goto-btn").click();
  await expectMessage(smartlog, "Checked out mask-utils");

  expect(await demoRepository.git(["symbolic-ref", "--short", "HEAD"])).toBe(
    "mask-utils"
  );
  await snapshot("after-goto-mask-utils");
});

test("Goto on a commit with no branch checks out its sha and reports a detached HEAD", async ({
  demoRepository,
  smartlog,
}) => {
  // `feat(case): add camelCase` is one commit below the case-utils pill, so no branch names it
  // and Goto can only check out its sha. A message that reported an ordinary checkout would
  // leave the reader committing onto a HEAD that no branch follows.
  const row = smartlog.locator(".row", {
    hasText: "feat(case): add camelCase",
  });
  await row.hover();
  await expect(row.locator(".goto-btn")).toHaveAttribute(
    "title",
    /leaving HEAD detached$/
  );
  await row.locator(".goto-btn").click();
  await expectMessage(smartlog, "HEAD is detached");

  expect(await demoRepository.git(["rev-parse", "HEAD"])).toBe(
    await demoRepository.git(["rev-parse", "case-utils~1"])
  );
  // `--abbrev-ref` prints the literal "HEAD" when HEAD is on no branch, so this asserts that
  // HEAD is detached.
  expect(await demoRepository.git(["rev-parse", "--abbrev-ref", "HEAD"])).toBe(
    "HEAD"
  );
});

test("Goto refuses a branch that another worktree holds, and names the directory", async ({
  demoRepository,
  smartlog,
}) => {
  // The second worktree goes beside the working copy and not inside it. Inside, git would
  // report it as an untracked directory, which would change what the tree draws.
  const held = join(demoRepository.path, "..", "held");
  await demoRepository.git(["worktree", "add", held, "mask-utils"]);
  const before = await demoRepository.git(["rev-parse", "HEAD"]);
  await reopen(smartlog);

  // Git lets only one worktree hold a branch, so `git switch mask-utils` fails here. The row
  // used to allow the click and show git's refusal as a red message.
  const row = smartlog.locator(".row", {
    hasText: "feat(mask): add maskEmail",
  });
  await row.hover();
  await expect(row.locator(".goto-btn")).toBeDisabled();
  await expect(row.locator(".goto-btn")).toHaveAttribute(
    "title",
    /^mask-utils is checked out in .*held$/
  );

  // Enter runs the same Goto and has no button to disable, so the UI has to report the refusal.
  await selectCommit(smartlog, "feat(mask): add maskEmail");
  await smartlog.keyboard.press("Enter");
  await expectMessage(smartlog, "mask-utils is checked out in");
  expect(await demoRepository.git(["rev-parse", "HEAD"])).toBe(before);
});

/**
 * The three tests above each check one case of the same invariant: Goto checks out the commit
 * that its row draws, whatever ref reaches that commit. This test visits every row instead of
 * naming rows, so a new kind of row is covered as soon as it exists. The trunk row spent a year
 * drawing `origin/main` and checking out a `main` four commits behind it, and no test of a
 * single case checked every row.
 *
 * A checkout does not change the graph, so the shas read at the start stay on screen. The test
 * visits each row once, because the row that HEAD is on shows "You are here" in place of the
 * button.
 */
test("Goto lands on the sha its own row draws, for every row that offers it", async ({
  demoRepository,
  smartlog,
}) => {
  // Put two pills on one commit. Goto has no reason to pick one branch over the other there,
  // so it detaches HEAD instead of checking a branch out. The demo gives every commit at most
  // one branch.
  await demoRepository.git(["branch", "alias", "escape-html"]);
  await reopen(smartlog);

  const offered = await smartlog
    .locator("#tree .row:has(.goto-btn)")
    .evaluateAll(rows =>
      rows.map(row => ({
        sha: row.querySelector(".sha")?.textContent ?? "",
        subject: row.querySelector(".subject")?.textContent ?? "",
      }))
    );
  // The assertion is a floor and not an exact count, because the demo may gain rows. The floor
  // is the only check that fails when the locator stops matching, since a loop over no rows
  // passes every assertion below.
  expect(offered.length).toBeGreaterThan(8);
  expect(offered.map(row => row.sha)).not.toContain("");

  for (const { sha, subject } of offered) {
    const row = smartlog.locator("#tree .row", {
      has: smartlog.locator(`.sha:text-is("${sha}")`),
    });
    await row.hover();
    await row.locator(".goto-btn").click();
    // The "You are here" tag makes the same claim on screen. Waiting for the tag also makes
    // the git read below run after the checkout and not during it.
    await expect(row.locator(".youarehere"), subject).toBeVisible();

    const head = await demoRepository.git(["rev-parse", "HEAD"]);
    expect(head.slice(0, sha.length), subject).toBe(sha);
  }
});

test("amending a message rewrites the commit and re-parents its descendants", async ({
  demoRepository,
  smartlog,
  snapshot,
}) => {
  const before = await demoRepository.git(["rev-parse", "trim-utils"]);
  await selectCommit(smartlog, "feat(case): add camelCase");
  await smartlog
    .locator("#msg-subject")
    .fill("feat(case): add camelCase, documented");
  await smartlog.locator("#msg-body").fill("Spell out the casing rules.");
  await smartlog.locator("#btn-amend").click();
  await expectMessage(smartlog, "Message amended");

  const subjects = await demoRepository.git([
    "log",
    "--format=%s",
    "-4",
    "trim-utils",
  ]);
  expect(subjects.split("\n")).toEqual([
    "test(pad): cover padStart (local, unpushed)",
    "test(trim): cover collapseWhitespace",
    "feat(trim): add collapseWhitespace",
    "feat(pad): add padStart",
  ]);
  // Every branch above the reworded commit had to move, so the whole chain is new.
  expect(await demoRepository.git(["rev-parse", "trim-utils"])).not.toBe(
    before
  );
  expect(
    await demoRepository.git(["log", "--format=%B", "-1", "case-utils~1"])
  ).toContain("Spell out the casing rules.");
  // A message-only rewrite reuses every tree, so the working copy stays clean.
  expect(await demoRepository.git(["status", "--porcelain"])).toBe("");
  await snapshot("after-amend-message");
});

test("Undo restores the refs the amend moved", async ({
  demoRepository,
  smartlog,
  snapshot,
}) => {
  const before = await demoRepository.git(["rev-parse", "trim-utils"]);
  await selectCommit(smartlog, "feat(case): add camelCase");
  await smartlog
    .locator("#msg-subject")
    .fill("feat(case): add camelCase (undo me)");
  await smartlog.locator("#btn-amend").click();
  await expectMessage(smartlog, "Message amended");

  await smartlog.locator("#btn-undo").click();
  await expectMessage(smartlog, "Undid Amend message");

  expect(await demoRepository.git(["rev-parse", "trim-utils"])).toBe(before);
  await snapshot("after-undo-amend");
});

test("amending working changes folds them into HEAD", async ({
  demoRepository,
  smartlog,
  snapshot,
}) => {
  await demoRepository.git(["checkout", "escape-html"]);
  await writeFile(
    join(demoRepository.path, "src", "escape.js"),
    "export const escapeHtml = (s) => String(s).replace(/[&<>\"']/g, (c) => c);\n"
  );
  await reopen(smartlog);
  await selectCommit(smartlog, "feat: add escapeHtml");
  await smartlog.locator("#btn-amend-wc").click();
  await expectMessage(smartlog, "Working changes amended into HEAD");

  expect(await demoRepository.git(["status", "--porcelain"])).toBe("");
  expect(await demoRepository.git(["show", "HEAD:src/escape.js"])).toContain(
    "String(s)"
  );
  await snapshot("after-amend-working-changes");
});

test("folding a commit into the one below combines both messages", async ({
  demoRepository,
  smartlog,
  snapshot,
}) => {
  await smartlog
    .getByText("feat(case): add snakeCase")
    .click({ button: "right" });
  await smartlog.getByText("Fold into the commit below").click();
  await expectMessage(smartlog, "Folded into the commit below");

  // Fold keeps the upper commit's tree and the lower commit's identity, so one
  // commit carries both messages and the branch pill stays on case-utils.
  const message = await demoRepository.git([
    "log",
    "--format=%B",
    "-1",
    "case-utils",
  ]);
  expect(message.trim()).toBe(
    "feat(case): add camelCase\n\nfeat(case): add snakeCase"
  );
  expect(
    await demoRepository.git(["show", "case-utils:src/case.js"])
  ).toContain("snakeCase");
  expect(
    await demoRepository.git(["rev-list", "--count", "origin/main..case-utils"])
  ).toBe("1");
  // The sidebar has to move to the combined commit after the rewrite. If it stayed on the
  // commit that was folded away, its Amend button would act on a sha that no longer exists.
  await expect(smartlog.locator("#msg-subject")).toHaveValue(
    "feat(case): add camelCase"
  );
  await snapshot("after-fold");
});

test("splitting a commit produces two, with the chosen hunk in the first", async ({
  demoRepository,
  smartlog,
  snapshot,
}) => {
  const treeBefore = await demoRepository.git([
    "rev-parse",
    "wip-titlecase^{tree}",
  ]);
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
  await smartlog
    .locator("#split-msg1")
    .fill("wip(case): note small-word handling TODO");
  await smartlog.locator("#split-msg2").fill("wip(case): trim the result");
  await smartlog.locator("#split-apply").click();
  await expectMessage(smartlog, "Split into two commits");

  expect(
    (
      await demoRepository.git(["log", "--format=%s", "-2", "wip-titlecase"])
    ).split("\n")
  ).toEqual([
    "wip(case): trim the result",
    "wip(case): note small-word handling TODO",
  ]);
  // The two commits must end with the same content as the single commit, so the branch tip's
  // tree is unchanged and the working copy stays clean.
  expect(await demoRepository.git(["rev-parse", "wip-titlecase^{tree}"])).toBe(
    treeBefore
  );
  expect(await demoRepository.git(["status", "--porcelain"])).toBe("");
  // The first commit took only the comment line. The trailing `.trim()` is the hunk left for
  // the second commit.
  expect(
    await demoRepository.git(["show", "wip-titlecase~1:src/titlecase.js"])
  ).not.toContain(".trim()");
  // Split leaves the sidebar on the upper of the two new commits, not on the original, whose
  // sha no longer resolves.
  await expect(smartlog.locator("#msg-subject")).toHaveValue(
    "wip(case): trim the result"
  );
  await snapshot("after-split");
});

test("absorb previews where each change lands, then folds it in", async ({
  demoRepository,
  smartlog,
  snapshot,
}) => {
  await demoRepository.git(["checkout", "trim-utils"]);
  // Edit the line that `feat(trim): add collapseWhitespace` introduced, so absorb has exactly
  // one commit to place the hunk in.
  await writeFile(
    join(demoRepository.path, "src", "trim.js"),
    "export const collapseWhitespace = (s) => s.replace(/\\s+/gu, ' ').trim();\n"
  );
  await reopen(smartlog);
  await smartlog.locator("#btn-absorb").click();
  await smartlog.waitForSelector("#btn-absorb-apply");
  // Photograph the preview panel alone. The panel exists to show which commit each hunk goes
  // into, and a full-page picture would fail on any unrelated change to the graph.
  await snapshot("absorb-preview", { locator: smartlog.locator("#wc") });

  await smartlog.locator("#btn-absorb-apply").click();
  await expectMessage(smartlog, "Absorbed 1 change");

  // The change is now in the commit that owns the line, not in the working copy.
  expect(await demoRepository.git(["status", "--porcelain"])).toBe("");
  expect(
    await demoRepository.git(["show", "trim-utils~2:src/trim.js"])
  ).toContain("/\\s+/gu");
  await snapshot("after-absorb");
});

test("committing takes the ticked changes and leaves the rest in the working copy", async ({
  demoRepository,
  smartlog,
  snapshot,
}) => {
  await demoRepository.git(["checkout", "trim-utils"]);
  await writeFile(join(demoRepository.path, "src", "trim.js"), "// picked\n");
  await writeFile(join(demoRepository.path, "LEFTOVER.md"), "not this one\n");
  await reopen(smartlog);

  // Untick the second file. The checkboxes exist so that a commit can take a subset, and a
  // test that commits every file would pass even if the commit ignored the checkboxes.
  await pickOf(smartlog, "LEFTOVER.md").click();
  await expect(smartlog.locator("#wc-selcount")).toHaveText("1 of 2 selected");
  await smartlog.locator("#btn-commit").click();
  await smartlog
    .locator("#commit-subject")
    .fill("feat(trim): rewrite collapse");
  await smartlog.locator("#commit-body").fill("Because the old one was wrong.");
  await snapshot("commit-form", { locator: smartlog.locator("#wc") });

  await smartlog.locator("#btn-commit-do").click();
  await expectMessage(smartlog, "Committed 1 change");

  // The subject and body become git's own subject and body, and only the ticked path is in
  // the commit.
  expect(await demoRepository.git(["log", "-1", "--format=%s"])).toBe(
    "feat(trim): rewrite collapse"
  );
  expect(await demoRepository.git(["log", "-1", "--format=%b"])).toContain(
    "Because the old one was wrong."
  );
  expect(
    await demoRepository.git(["show", "--name-only", "--format=", "HEAD"])
  ).toBe("src/trim.js");
  // The unticked file is untouched: still untracked, neither committed nor deleted.
  expect(await demoRepository.git(["status", "--porcelain"])).toBe(
    "?? LEFTOVER.md"
  );
  await snapshot("after-commit");
});

test("Commit stays disabled until the summary has text", async ({
  demoRepository,
  smartlog,
}) => {
  await demoRepository.git(["checkout", "trim-utils"]);
  await writeFile(join(demoRepository.path, "src", "trim.js"), "// picked\n");
  await reopen(smartlog);
  await smartlog.locator("#btn-commit").click();

  // git refuses a commit with no message, so an enabled button would show a red message for a
  // form that the reader has not filled in yet.
  await expect(smartlog.locator("#btn-commit-do")).toBeDisabled();
  // Whitespace is not a summary either. Pasted spaces used to enable the button, and git then
  // rejected the commit.
  await smartlog.locator("#commit-subject").fill("   ");
  await expect(smartlog.locator("#btn-commit-do")).toBeDisabled();
  await smartlog
    .locator("#commit-subject")
    .fill("feat(trim): rewrite collapse");
  await expect(smartlog.locator("#btn-commit-do")).toBeEnabled();
});

/**
 * The Branch field exists for a commit made while HEAD is on trunk.
 *
 * A commit advances the branch that HEAD is on, so without the field this commit moved `main`.
 * A remote that protects `main` then refuses the push, and the work is left on the one branch
 * that cannot be pushed. The host refuses such a commit. This test drives the form's half of
 * the same rule.
 */
test("a commit on trunk needs a branch, and the suggestion fills it in", async ({
  demoRepository,
  smartlog,
  snapshot,
}) => {
  await demoRepository.git(["checkout", "main"]);
  await writeFile(join(demoRepository.path, "src", "trim.js"), "// on trunk\n");
  await reopen(smartlog);
  const trunkBefore = await demoRepository.git(["rev-parse", "main"]);

  await smartlog.locator("#btn-commit").click();
  await smartlog.locator("#commit-subject").fill("feat(trim): off trunk");
  // The hint names the reason, so the reader does not have to find it by clicking a button
  // that fails.
  await expect(smartlog.locator("#commit-branch-hint")).toContainText(
    "main is the trunk"
  );
  await expect(smartlog.locator("#btn-commit-do")).toBeDisabled();
  await snapshot("commit-form-needs-branch", {
    locator: smartlog.locator("#commit-form"),
  });

  // The suggestion comes from the summary, with the conventional-commit prefix dropped.
  await smartlog.locator("#btn-commit-suggest-branch").click();
  await expect(smartlog.locator("#commit-branch")).toHaveValue("off-trunk");
  await expect(smartlog.locator("#btn-commit-do")).toBeEnabled();

  await smartlog.locator("#btn-commit-do").click();
  await expectMessage(smartlog, "Committed 1 change on off-trunk");

  // The commit is on the new branch, and trunk is exactly where it was.
  expect(await demoRepository.git(["branch", "--show-current"])).toBe(
    "off-trunk"
  );
  expect(await demoRepository.git(["rev-parse", "main"])).toBe(trunkBefore);
  expect(await demoRepository.git(["log", "-1", "--format=%s"])).toBe(
    "feat(trim): off trunk"
  );
});

test("a commit on a branch starts a new branch only when the field is filled in", async ({
  demoRepository,
  smartlog,
}) => {
  await demoRepository.git(["checkout", "trim-utils"]);
  await writeFile(join(demoRepository.path, "src", "trim.js"), "// picked\n");
  await reopen(smartlog);
  const branchBefore = await demoRepository.git(["rev-parse", "trim-utils"]);
  await smartlog.locator("#btn-commit").click();
  await smartlog.locator("#commit-subject").fill("feat(trim): extend");

  // An empty field is the ordinary case here. The hint states what an empty field does, so
  // the reader does not have to commit to find out.
  await expect(smartlog.locator("#commit-branch-hint")).toContainText(
    "Empty adds the commit to trim-utils."
  );
  await expect(smartlog.locator("#btn-commit-do")).toBeEnabled();

  await smartlog.locator("#commit-branch").fill("kres/side-branch");
  await smartlog.locator("#btn-commit-do").click();
  await expectMessage(smartlog, "Committed 1 change on kres/side-branch");

  // The branch that HEAD was on does not move. The commit goes on the named branch, which
  // forks from it.
  expect(await demoRepository.git(["branch", "--show-current"])).toBe(
    "kres/side-branch"
  );
  expect(await demoRepository.git(["rev-parse", "trim-utils"])).toBe(
    branchBefore
  );
  expect(await demoRepository.git(["log", "-1", "--format=%s"])).toBe(
    "feat(trim): extend"
  );
});

test("discarding one file restores it and leaves the change beside it alone", async ({
  demoRepository,
  smartlog,
  snapshot,
}) => {
  await demoRepository.git(["checkout", "trim-utils"]);
  const trimPath = join(demoRepository.path, "src", "trim.js");
  const committed = await readFile(trimPath, "utf8");
  await writeFile(trimPath, "// thrown\n");
  await writeFile(join(demoRepository.path, "KEEP.md"), "not this one\n");
  await reopen(smartlog);

  const row = smartlog.locator("#wc .file", { hasText: "src/trim.js" });
  // The button is on screen without hovering, as the row's diff opener is. While it was hidden,
  // a reader had to find it by moving the pointer across rows, and nobody looks for a way to
  // undo an edit like that. The confirmation below guards the click.
  await expect(row.locator(".iconbtn.discard")).toBeVisible();
  await row.locator(".iconbtn.discard").click();
  await snapshot("discard-confirm", { locator: smartlog.locator("#wc") });

  // Test Cancel first. A confirmation that discards anyway is worse than no confirmation,
  // because the reader trusted it.
  await smartlog.locator("#btn-discard-cancel").click();
  await expect(smartlog.locator("#discard-confirm")).toBeEmpty();
  expect(await readFile(trimPath, "utf8")).toBe("// thrown\n");

  await row.locator(".iconbtn.discard").click();
  await smartlog.locator("#btn-discard-do").click();
  await expectMessage(smartlog, "Discarded src/trim.js");

  // The file has its committed content again, and the untracked file is still untracked. This
  // catches a per-file button that discards the whole working copy.
  expect(await readFile(trimPath, "utf8")).toBe(committed);
  expect(await demoRepository.git(["status", "--porcelain"])).toBe(
    "?? KEEP.md"
  );
  await snapshot("after-discard");
});

test("discarding an untracked file says it deletes the file, and deletes it", async ({
  demoRepository,
  smartlog,
}) => {
  await demoRepository.git(["checkout", "trim-utils"]);
  await writeFile(join(demoRepository.path, "SCRATCH.md"), "scratch\n");
  await reopen(smartlog);

  const row = smartlog.locator("#wc .file", { hasText: "SCRATCH.md" });
  await row.locator(".iconbtn.discard").click();
  // The wording is the only sign of which outcome follows, and no commit holds a version of
  // this path to restore.
  await expect(smartlog.locator("#discard-confirm")).toContainText(
    "The file is deleted"
  );

  await smartlog.locator("#btn-discard-do").click();
  await expectMessage(smartlog, "Deleted SCRATCH.md");
  expect(await demoRepository.git(["status", "--porcelain"])).toBe("");
});

/**
 * This test covers reading the uncommitted changes, which the working-copy list could not
 * show. The rows named the paths and nothing showed what was in them, so the only way to read
 * an edit before committing it was to open the file.
 *
 * The browser host has no diff editor, so the row's own opener falls back to the overlay here.
 * That fallback lets one test assert both ways of opening the overlay.
 */
test("the uncommitted chip and each row open the changes overlay", async ({
  demoRepository,
  smartlog,
  snapshot,
}) => {
  await demoRepository.git(["checkout", "trim-utils"]);
  await writeFile(join(demoRepository.path, "src", "trim.js"), "// edited\n");
  await writeFile(join(demoRepository.path, "FRESH.md"), "alpha\nbeta\n");
  await reopen(smartlog);

  await smartlog.locator("#btn-wc-changes").click();
  await expect(smartlog.locator("#changes.open")).toBeVisible();
  // The heading is not "Changes in <hash>", because no commit holds these changes, and the
  // heading has to name the diff on screen.
  await expect(smartlog.locator("#changes-title")).toContainText(
    "Uncommitted changes"
  );
  // The overlay shows both parts of the read: git's own diff of a tracked file, and the
  // additions synthesized for a file that git does not track.
  await expect(smartlog.locator("#changes .dffile")).toHaveCount(2);
  await expect(smartlog.locator("#changes")).toContainText("src/trim.js");
  await expect(smartlog.locator("#changes")).toContainText("FRESH.md");
  await expect(
    smartlog.locator("#changes .dffile", { hasText: "FRESH.md" })
  ).toContainText("@@ -0,0 +1,2 @@");
  await snapshot("working-copy-changes", {
    locator: smartlog.locator("#changes"),
  });

  await smartlog.keyboard.press("Escape");
  await expect(smartlog.locator("#changes.open")).toBeHidden();

  // One row's own opener shows that file only. The title is the path, and the neighbouring
  // file is not read at all.
  const row = smartlog.locator("#wc .file", { hasText: "FRESH.md" });
  // No hover first. The icon is the only way to read this change, so it stays on screen. The
  // commit panel's rows may hide the icon, because a plain click on them opens the same diff.
  await expect(row.locator(".iconbtn.diff")).toBeVisible();
  await row.locator(".iconbtn.diff").click();
  await expect(smartlog.locator("#changes-title")).toContainText(
    "FRESH.md — uncommitted"
  );
  await expect(smartlog.locator("#changes .dffile")).toHaveCount(1);
});

test("amending into a commit below HEAD folds the change in and carries the stack", async ({
  demoRepository,
  smartlog,
}) => {
  // parse-dates is stacked on parse-utils, so parse-utils is an ancestor of HEAD. That is the
  // case where amending into a lower commit makes sense.
  await demoRepository.git(["checkout", "parse-dates"]);
  const before = await demoRepository.git(["rev-parse", "parse-dates"]);
  await writeFile(
    join(demoRepository.path, "src", "strip.js"),
    "// folded down\n"
  );
  await reopen(smartlog);

  await smartlog.getByText("feat(parse): add parseList").click();
  // The button names its destination, so the click is not a guess.
  await expect(smartlog.locator("#btn-amend-into")).toContainText("add parseL");
  await smartlog.locator("#btn-amend-into").click();
  await expectMessage(smartlog, "Amended into");

  // The change is in the target and gone from the working copy. Together the two facts show
  // that the change moved and was not copied.
  expect(await demoRepository.git(["show", "parse-utils:src/strip.js"])).toBe(
    "// folded down"
  );
  expect(await demoRepository.git(["status", "--porcelain"])).toBe("");
  // The descendant was rebuilt on the rewritten commit and has the folded content. Reusing
  // its old tree would have reverted the amend one row up.
  expect(await demoRepository.git(["rev-parse", "parse-dates"])).not.toBe(
    before
  );
  expect(await demoRepository.git(["show", "parse-dates:src/strip.js"])).toBe(
    "// folded down"
  );
});

test("amending into a commit outside the checked-out stack is refused and changes nothing", async ({
  demoRepository,
  smartlog,
}) => {
  // parse-utils and parse-numbers are siblings: neither is an ancestor of the other. An amend
  // into a sibling used to leave the change in the commit *and* in the working copy, so this
  // test asserts the refusal and not that corruption.
  await demoRepository.git(["checkout", "parse-utils"]);
  const before = await demoRepository.git(["rev-parse", "parse-numbers"]);
  await writeFile(
    join(demoRepository.path, "src", "strip.js"),
    "// nowhere to go\n"
  );
  await reopen(smartlog);

  await smartlog.getByText("feat(parse): add parseNumbers").click();
  await smartlog.locator("#btn-amend-into").click();
  await expectMessage(smartlog, "not in the stack you have checked out");

  expect(await demoRepository.git(["rev-parse", "parse-numbers"])).toBe(before);
  expect(await demoRepository.git(["status", "--porcelain"])).toBe(
    " M src/strip.js"
  );
});

test("rebasing a stack onto trunk moves every branch in it", async ({
  demoRepository,
  smartlog,
  snapshot,
}) => {
  const trunkTip = await demoRepository.git(["rev-parse", "origin/main"]);
  await smartlog
    .getByText("feat(case): add camelCase")
    .click({ button: "right" });
  // The whole case-utils → pad-utils → trim-utils chain moves with it, and so does the
  // local-experiment fork. The entry's description counts those commits.
  const entry = smartlog.getByText(REBASE_ONTO_TRUNK, { exact: true });
  expect(await descriptionOf(entry)).toContain(
    "Fetch origin/main, then replay this commit + 6 above on its tip"
  );
  await entry.click();
  await expectMessage(smartlog, "Rebased case-utils");

  // Rebase runs once per linear chain, and local-experiment forks off pad-utils. So the fork's
  // marker ref has to put local-experiment on the rewritten pad-utils, not on the old one.
  expect(await demoRepository.git(["rev-parse", "case-utils~2"])).toBe(
    trunkTip
  );
  expect(await demoRepository.git(["rev-parse", "pad-utils"])).toBe(
    await demoRepository.git(["rev-parse", "local-experiment~1"])
  );
  expect(await demoRepository.git(["rev-parse", "pad-utils"])).toBe(
    await demoRepository.git(["rev-parse", "trim-utils~3"])
  );
  // Markers are temporary refs. One left behind would draw a pill for a branch that the
  // reader never made.
  expect(
    await demoRepository.git([
      "for-each-ref",
      "--format=%(refname)",
      "refs/heads/gsm-rebase",
    ])
  ).toBe("");
  await snapshot("after-rebase-stack");
});

test("a conflicting rebase stops with the banner, and aborting restores the commits", async ({
  demoRepository,
  smartlog,
  snapshot,
}) => {
  const before = await demoRepository.git(["rev-parse", "truncate-words"]);
  // truncate-words and trunk both rewrite the same line of src/truncate.js.
  await smartlog
    .getByText("feat(truncate): break at word boundaries")
    .click({ button: "right" });
  await smartlog.getByText(REBASE_ONTO_TRUNK, { exact: true }).click();
  await smartlog.waitForSelector("#conflict.open");
  expect(await demoRepository.git(["status", "--porcelain"])).toContain(
    "UU src/truncate.js"
  );
  await snapshot("rebase-conflict");

  await smartlog.locator("#btn-abort").click();
  await expectMessage(smartlog, "Rebase aborted");

  expect(await demoRepository.git(["rev-parse", "truncate-words"])).toBe(
    before
  );
  expect(await demoRepository.git(["status", "--porcelain"])).toBe("");
  await snapshot("after-rebase-abort");
});

test("resolving a conflict and continuing finishes the rebase", async ({
  demoRepository,
  smartlog,
  snapshot,
}) => {
  const trunkTip = await demoRepository.git(["rev-parse", "origin/main"]);
  await smartlog
    .getByText("feat(truncate): break at word boundaries")
    .click({ button: "right" });
  await smartlog.getByText(REBASE_ONTO_TRUNK, { exact: true }).click();
  await smartlog.waitForSelector("#conflict.open");

  await writeFile(
    join(demoRepository.path, "src", "truncate.js"),
    "export const truncate = (s, n, suffix = '…') => s.length > n ? s.slice(0, s.lastIndexOf(' ', n)) + suffix : s;\n"
  );
  await smartlog.locator("#btn-continue").click();
  await expectMessage(smartlog, "Rebase finished");

  expect(await demoRepository.git(["rev-parse", "truncate-words^"])).toBe(
    trunkTip
  );
  expect(await demoRepository.git(["status", "--porcelain"])).toBe("");
  await snapshot("after-rebase-continue");
});

test("a Continue that git refuses enables the button again for a second attempt", async ({
  demoRepository,
  smartlog,
}) => {
  const trunkTip = await demoRepository.git(["rev-parse", "origin/main"]);
  await smartlog
    .getByText("feat(truncate): break at word boundaries")
    .click({ button: "right" });
  await smartlog.getByText(REBASE_ONTO_TRUNK, { exact: true }).click();
  await smartlog.waitForSelector("#conflict.open");

  // Continue while the file still has the conflict markers that git wrote, as a reader does by
  // pressing the button too early. The banner used to stay on "Continuing…" after the first
  // press, so a reload was the only way to try again.
  await smartlog.locator("#btn-continue").click();
  await expectMessage(smartlog, "Conflict markers still in src/truncate.js");
  await expect(smartlog.locator("#btn-continue")).toBeEnabled();

  await writeFile(
    join(demoRepository.path, "src", "truncate.js"),
    "export const truncate = (s, n, suffix = '…') => s.length > n ? s.slice(0, s.lastIndexOf(' ', n)) + suffix : s;\n"
  );
  await smartlog.locator("#btn-continue").click();
  await expectMessage(smartlog, "Rebase finished");

  expect(await demoRepository.git(["rev-parse", "truncate-words^"])).toBe(
    trunkTip
  );
  expect(await demoRepository.git(["status", "--porcelain"])).toBe("");
});

test("every working-copy action is disabled while a conflict is unresolved", async ({
  demoRepository,
  smartlog,
}) => {
  await smartlog
    .getByText("feat(truncate): break at word boundaries")
    .click({ button: "right" });
  await smartlog.getByText(REBASE_ONTO_TRUNK, { exact: true }).click();
  await smartlog.waitForSelector("#conflict.open");

  // The list shows the unmerged file as an uncommitted change, so an enabled working-copy
  // button would act on a half-applied rebase. Absorb was the one still enabled, and it
  // rewrites the commits that the rebase is replaying.
  await expect(smartlog.locator("#wc .file")).toContainText("src/truncate.js");
  for (const button of ["#btn-absorb", "#btn-commit", "#btn-amend-into"]) {
    await expect(smartlog.locator(button)).toBeDisabled();
  }
  expect(await demoRepository.git(["status", "--porcelain"])).toContain(
    "UU src/truncate.js"
  );
});

test("Refresh re-reads local git state and logs the commands it ran", async ({
  demoRepository,
  smartlog,
  snapshot,
}) => {
  // The commit is made outside the UI, so only a refresh shows the new row.
  await demoRepository.git(["checkout", "escape-html"]);
  await demoRepository.git([
    "commit",
    "--allow-empty",
    "-m",
    "chore: added behind the UI's back",
  ]);
  await smartlog.locator("#btn-refresh").click();
  await expectLogEntry(smartlog, "Refresh");
  await expect(
    smartlog.getByText("chore: added behind the UI's back")
  ).toBeVisible();
  await snapshot("after-refresh");
});

/**
 * What a re-read must not destroy.
 *
 * Refresh runs the same `loadModel` that the browser host's five-second poll runs, so this
 * test covers a poll that arrives while the reader is typing. The suite cannot reach that case
 * any other way, because the fixture stubs `setInterval` out. Three separate pieces of state
 * have to hold through the re-read:
 *
 * - The commit form's draft.
 * - The panel editor's draft, in a component that the parent keys on the sha.
 * - The ticks that `syncSelection` reconciles against what git now reports.
 *
 * A poll destroyed each of the three at some point, and the commit was then refused for having
 * no summary.
 */
test("a re-read keeps a half-typed message and the ticks that the reader set", async ({
  demoRepository,
  smartlog,
}) => {
  await demoRepository.git(["checkout", "trim-utils"]);
  await writeFile(join(demoRepository.path, "src", "trim.js"), "// edited\n");
  await writeFile(join(demoRepository.path, "KEEP.md"), "not this one\n");
  await reopen(smartlog);

  // Untick one of the two files, so the reconcile has a choice to keep. With both ticked, a
  // reconcile that reset every tick to the default would pass.
  await pickOf(smartlog, "KEEP.md").click();
  await smartlog.locator("#btn-commit").click();
  await smartlog.locator("#commit-subject").fill("fix(trim): halfway through");
  await smartlog.locator("#commit-body").fill("Still writing this.");
  await selectCommit(smartlog, "feat(trim): add collapseWhitespace");
  await smartlog.locator("#msg-subject").fill("feat(trim): renamed, not saved");

  // A third file became dirty after the last read. A path that git reports for the first time
  // arrives ticked, which is the other half of the same reconcile.
  await writeFile(join(demoRepository.path, "NEW.md"), "arrived late\n");
  await smartlog.locator("#btn-refresh").click();
  await expectLogEntry(smartlog, "Refresh");
  await expect(smartlog.locator("#wc .file")).toHaveCount(3);

  await expect(smartlog.locator("#commit-subject")).toHaveValue(
    "fix(trim): halfway through"
  );
  await expect(smartlog.locator("#commit-body")).toHaveValue(
    "Still writing this."
  );
  await expect(smartlog.locator("#msg-subject")).toHaveValue(
    "feat(trim): renamed, not saved"
  );
  await expect(pickOf(smartlog, "KEEP.md")).not.toBeChecked();
  await expect(pickOf(smartlog, "src/trim.js")).toBeChecked();
  await expect(pickOf(smartlog, "NEW.md")).toBeChecked();
});

/**
 * Every way to cancel an action, and the state that a cancel must not leave behind.
 *
 * A cancel is the one path with no result to check, so each cancel was written and then never
 * exercised. The failure that an untested cancel hides is the one that the conflict banner had
 * with "Continuing…": a flag set when the action starts and cleared nowhere, which leaves the
 * action's button disabled for the rest of the session. Absorb is the case to note. Its preview
 * has already run git to build the plan, so its cancel is tested after a command that did run.
 */
test("cancelling an action closes its panel and leaves the repository alone", async ({
  demoRepository,
  smartlog,
}) => {
  await demoRepository.git(["checkout", "trim-utils"]);
  await writeFile(
    join(demoRepository.path, "src", "trim.js"),
    "export const collapseWhitespace = (s) => s.replace(/\\s+/gu, ' ').trim();\n"
  );
  await reopen(smartlog);
  const before = await stateOf(demoRepository);

  await smartlog.locator("#btn-absorb").click();
  await smartlog.waitForSelector("#btn-absorb-apply");
  await smartlog.locator("#btn-absorb-cancel").click();
  await expect(smartlog.locator("#btn-absorb-apply")).toHaveCount(0);
  await expect(smartlog.locator("#btn-absorb")).toBeEnabled();

  await smartlog.locator("#btn-commit").click();
  await smartlog.locator("#commit-subject").fill("fix(trim): not this time");
  await smartlog.locator("#btn-commit-cancel").click();
  await expect(smartlog.locator("#commit-form")).toBeHidden();
  await expect(smartlog.locator("#btn-commit")).toBeEnabled();

  await smartlog
    .getByText("wip(case): note small-word handling TODO")
    .click({ button: "right" });
  await smartlog.getByText("Split into two commits…").click();
  await smartlog.waitForSelector("#split-panel .hunk");
  await smartlog.locator("#split-cancel").click();
  await expect(smartlog.locator("#split-cancel")).toHaveCount(0);

  // `sidebar.spec.mjs` closes the read-only overlay with Escape. This closes it with its
  // button.
  await selectCommit(smartlog, "wip(case): note small-word handling TODO");
  await smartlog.locator("#btn-view-changes").click();
  await expect(smartlog.locator("#changes.open")).toBeVisible();
  await smartlog.locator("#btn-changes-close").click();
  await expect(smartlog.locator("#changes.open")).toBeHidden();
  await expect(smartlog.locator("#sidebar.open")).toBeVisible();

  expect(await stateOf(demoRepository)).toEqual(before);
});

test("Goto on the trunk row lands on the commit it draws, through the local branch", async ({
  demoRepository,
  smartlog,
}) => {
  await demoRepository.git(["checkout", "parse-utils"]);
  const trunkTip = await demoRepository.git(["rev-parse", "origin/main"]);
  await reopen(smartlog);

  // The row draws `origin/main`, and switching to that ref would detach HEAD, which is not
  // what "go to main" means. So the button checks out the local branch that tracks it. The
  // demo's `main` is four commits behind that ref. A checkout alone put the reader on a commit
  // that this row never named: "You are here" appeared four rows down, on a fork base.
  const trunkRow = smartlog.locator(".row", {
    has: smartlog.locator(".trunkpill"),
  });
  await trunkRow.hover();
  await trunkRow.locator(".goto-btn").click();
  await expectMessage(smartlog, "Checked out main, 4 commits forward");

  expect(await demoRepository.git(["rev-parse", "HEAD"])).toBe(trunkTip);
  // `symbolic-ref` fails on a detached HEAD, so this proves that the fast-forward moved the
  // branch and did not leave HEAD detached on the ref.
  expect(await demoRepository.git(["symbolic-ref", "--short", "HEAD"])).toBe(
    "main"
  );
  await expect(trunkRow.locator(".youarehere")).toBeVisible();
});
