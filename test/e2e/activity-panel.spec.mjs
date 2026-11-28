/**
 * The Activity panel: what ran, with its messages and its commands.
 *
 * `test/webview-activity.test.mjs` covers how an operation becomes an entry. These tests cover
 * the panel itself: that it starts closed and remembers being opened, and that a real action's
 * commands, and a real failure's, reach it.
 */
import { expect, reopen, test } from "./fixtures/demoRepo.mjs";
import { expectMessage, selectCommit } from "./fixtures/interactions.mjs";

test("the Activity panel is closed until it is opened, and opening it takes a quarter from the tree", async ({
  smartlog,
}) => {
  const panel = smartlog.locator("#activity");
  const toggle = smartlog.locator("#btn-activity");
  const treeHeight = () =>
    smartlog.locator("#tree").evaluate(tree => tree.clientHeight);

  await expect(panel).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  const tallTree = await treeHeight();

  await toggle.click();
  await expect(panel).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  // The panel is `height: 25%` of a flex column whose tree is `flex: 1`, so showing it is
  // what shrinks the tree — the assertion that the space actually moved.
  expect(await treeHeight()).toBeLessThan(tallTree);

  await toggle.click();
  await expect(panel).toBeHidden();
  expect(await treeHeight()).toBe(tallTree);
});

test("the Activity panel stays open across a reload", async ({ smartlog }) => {
  await smartlog.locator("#btn-activity").click();
  await expect(smartlog.locator("#activity")).toBeVisible();

  await reopen(smartlog);
  await expect(smartlog.locator("#activity")).toBeVisible();

  // And the reverse, so a persisted "open" is not simply the default.
  await smartlog.locator("#btn-activity").click();
  await reopen(smartlog);
  await expect(smartlog.locator("#activity")).toBeHidden();
});

test("an entry records exactly what the action ran, with its message", async ({
  smartlog,
}) => {
  await smartlog.locator("#btn-activity").click();
  await smartlog
    .getByText("feat(case): add snakeCase")
    .click({ button: "right" });
  await smartlog.getByText("Fold into the commit below").click();
  await expectMessage(smartlog, "Folded into the commit below");

  const entry = smartlog.locator("#activity-body .activity-entry", {
    hasText: "Fold into commit below",
  });
  await expect(entry).toHaveCount(1);
  await expect(entry.locator(".activity-title")).toHaveText(
    "✓ Fold into commit below"
  );
  // The message the box showed is kept with the operation that raised it.
  await expect(entry).toContainText("Folded into the commit below ✓");
  const commands = (
    await entry.locator(".activity-command").allTextContents()
  ).map(command =>
    // Strip the `$ ` prompt and collapse each `--format` down to its flag: the
    // format strings carry git's field separators and say nothing about the fold.
    command.replace(/^\$\s*/, "").replace(/--format=\S*/, "--format=…")
  );
  // Shas differ per run only in that they are shas; the shape is what matters.
  expect(
    commands.map(command => command.replace(/\b[0-9a-f]{40}\b/g, "<sha>"))
  ).toEqual([
    "git for-each-ref --format=… refs/heads",
    "git symbolic-ref --short -q HEAD",
    "git rev-parse HEAD",
    "git rev-parse --show-toplevel",
    "git config -z --get-regexp ^(user\\.email|branch\\..*\\.gsm-draft)$",
    "git for-each-ref --include-root-refs --format=… HEAD refs/heads refs/remotes/origin/HEAD refs/remotes/origin/main refs/remotes/origin/master refs/heads/main refs/heads/master",
    "git status --porcelain=v2 --branch -z",
    "git for-each-ref --format=… refs/remotes/origin/case-utils refs/remotes/origin/fix-slugify-unicode refs/remotes/origin/pad-utils refs/remotes/origin/trim-utils refs/remotes/origin/wrap-lines",
    "git log --author-date-order --boundary --format=… --branches HEAD --not origin/main",
    "git rev-list --left-right --count <sha>...origin/main",
    "git rev-list --left-right --count <sha>...origin/main",
    "git rev-list --left-right --count <sha>...origin/main",
    "git commit-tree <sha>^{tree} -p <sha>",
    "git commit-tree <sha>^{tree} -p <sha>",
    "git commit-tree <sha>^{tree} -p <sha>",
    "git commit-tree <sha>^{tree} -p <sha>",
    "git commit-tree <sha>^{tree} -p <sha>",
    "git commit-tree <sha>^{tree} -p <sha>",
    "git update-ref --stdin -z",
    "git for-each-ref --format=… refs/heads",
  ]);
});

test("a failed action keeps its commands, and Copy takes the whole entry", async ({
  demoRepository,
  smartlog,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await smartlog.locator("#btn-activity").click();
  // The branch goes while its row is still on screen, so the Goto that follows fails in git.
  await demoRepository.git(["branch", "-D", "escape-html"]);
  const row = smartlog.locator(".row", { hasText: "feat: add escapeHtml" });
  await row.hover();
  await row.locator(".goto-btn").click();
  await expectMessage(smartlog, "escape-html");

  const entry = smartlog.locator("#activity-body .activity-entry", {
    hasText: "Goto escape-html",
  });
  await expect(entry.locator(".activity-title")).toHaveText(
    "✕ Goto escape-html"
  );
  await expect(entry.locator(".activity-command")).toHaveText([
    "$ git switch escape-html",
  ]);

  await entry.getByRole("button", { name: "Copy" }).click();
  await expect(entry.getByRole("button", { name: "Copied ✓" })).toBeVisible();
  const copied = (
    await smartlog.evaluate(() => navigator.clipboard.readText())
  ).split("\n");
  expect(copied[0]).toMatch(/^Goto escape-html — failed \(\d+ms\)$/);
  expect(copied.at(-1)).toBe("$ git switch escape-html");
  // The error is there once, though the message and the operation both carry it.
  expect(
    copied.filter(line => line.includes("invalid reference"))
  ).toHaveLength(1);
});

test("clicking the slot opens the Activity panel, where the operation shows as running", async ({
  demoRepository,
  smartlog,
}) => {
  const { chmod, mkdir, writeFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const hooks = join(demoRepository.path, ".git", "hooks");
  await mkdir(hooks, { recursive: true });
  await writeFile(join(hooks, "pre-push"), "#!/bin/sh\nsleep 1\n");
  await chmod(join(hooks, "pre-push"), 0o755);
  await selectCommit(smartlog, "test(pad): cover padStart (local, unpushed)");
  await smartlog.locator("#btn-submit-stack").click();

  await smartlog.locator("#activity-slot").click();
  await expect(smartlog.locator("#activity")).toBeVisible();
  await expect(
    smartlog.locator("#activity-body .activity-entry").first()
  ).toContainText(/Submit stack \d\/3 · push .* — running/);

  await expectMessage(smartlog, "Submitted 3 branches");
  await expect(
    smartlog.locator("#activity-body .activity-entry .activity-title", {
      hasText: "Submit stack",
    })
  ).toHaveText("✓ Submit stack");
});
