/**
 * Commit and amend-into-commit.
 *
 * Most cases cover what the selection leaves out. A commit that takes two of three changes
 * must leave the third exactly as it was. That includes whether the third change is staged,
 * because a pathspec commit runs against whatever the user had in the index.
 *
 * The other cases amend into a commit below HEAD. The amend must re-parent the descendants,
 * because a plain `git commit --amend` would orphan them.
 */
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { commitFile, run } from "../scripts/git-fixture.mjs";
import { commitOn } from "./present.mjs";
import {
  filesIn,
  shaOf,
  stackBranches,
  statusOf,
  trunkRepository,
} from "./repoFixture.mjs";

/**
 * trunk <- feature <- top, one branch per commit.
 *
 * @param {import("node:test").TestContext} t
 * @param {string} prefix
 */
function buildFixture(t, prefix) {
  const fixture = trunkRepository(t, prefix);
  stackBranches(fixture.repo, [
    { branch: "feature", file: "feature.txt", message: "add feature" },
    { branch: "top", file: "top.txt", message: "later work" },
  ]);
  return fixture;
}

test("a commit of a subset takes only those paths and leaves the rest dirty", async t => {
  const { repo, repository } = buildFixture(t, "gsm-commit-");
  writeFileSync(join(repo, "picked.txt"), "picked\n");
  writeFileSync(join(repo, "left.txt"), "left\n");
  writeFileSync(join(repo, "top.txt"), "top\nmodified\n");

  const result = await repository.commit(
    ["picked.txt", "top.txt"],
    "feat: take two paths"
  );

  assert.deepEqual(filesIn(repo, "HEAD"), ["picked.txt", "top.txt"]);
  assert.equal(shaOf(repo, "HEAD"), result.newSha);
  assert.equal(
    run(repo, "git", ["log", "-1", "--format=%s"]),
    "feat: take two paths"
  );
  // The file left out is still untracked: the commit neither included nor deleted it.
  assert.equal(statusOf(repo), "?? left.txt");
  // The new commit is on top of the branch, and the branch moved to it.
  assert.equal(shaOf(repo, "top"), result.newSha);
});

test("a commit message keeps its body and its quotes", async t => {
  const { repo, repository } = buildFixture(t, "gsm-commit-msg-");
  writeFileSync(join(repo, "new.txt"), "new\n");
  // The message goes to git on stdin rather than as `-m`, so a quote or a newline
  // needs no escaping. This test guards against a message that passes through a shell.
  const message =
    'fix: don\'t drop the "quoted" path\n\nBody line one.\nBody line two.\n';

  await repository.commit(["new.txt"], message);

  assert.equal(
    run(repo, "git", ["log", "-1", "--format=%s"]),
    'fix: don\'t drop the "quoted" path'
  );
  assert.equal(
    run(repo, "git", ["log", "-1", "--format=%b"]).trim(),
    "Body line one.\nBody line two."
  );
});

test("a commit leaves another file's staged state alone", async t => {
  const { repo, repository } = buildFixture(t, "gsm-commit-index-");
  writeFileSync(join(repo, "picked.txt"), "picked\n");
  writeFileSync(join(repo, "staged.txt"), "staged\n");
  run(repo, "git", ["add", "--", "staged.txt"]);

  await repository.commit(["picked.txt"], "feat: only the picked one");

  assert.deepEqual(filesIn(repo, "HEAD"), ["picked.txt"]);
  // "A " is a staged addition. The file that the user staged is still staged: the commit
  // neither included it nor reset it. A pathspec commit preserves that state.
  assert.equal(statusOf(repo), "A  staged.txt");
});

test("a commit of a deleted file records the removal", async t => {
  const { repo, repository } = buildFixture(t, "gsm-commit-delete-");
  rmSync(join(repo, "top.txt"));

  await repository.commit(["top.txt"], "chore: drop top.txt");

  assert.equal(
    run(repo, "git", ["show", "--name-status", "--format=", "HEAD"]).trim(),
    "D\ttop.txt"
  );
  assert.equal(statusOf(repo), "");
});

test("an amend with no target folds the changes into HEAD", async t => {
  const { repo, repository } = buildFixture(t, "gsm-amend-head-");
  const before = shaOf(repo, "HEAD");
  writeFileSync(join(repo, "top.txt"), "top\nmore\n");

  const result = await repository.amendInto(["top.txt"]);

  assert.notEqual(result.newSha, before);
  assert.equal(shaOf(repo, "HEAD"), result.newSha);
  // The amend keeps the message and adds no commit, because an amend is not a commit.
  assert.equal(run(repo, "git", ["log", "-1", "--format=%s"]), "later work");
  assert.equal(run(repo, "git", ["rev-list", "--count", "HEAD"]), "3");
  assert.equal(run(repo, "git", ["show", "HEAD:top.txt"]), "top\nmore");
  assert.equal(statusOf(repo), "");
});

test("an amend of every change at once needs no selection", async t => {
  // `amendChangesIntoHead` is the entry point behind the "amend all" command. Unlike the
  // pathspec amend above, it takes whatever is dirty, including a file that git has never seen.
  const { repo, repository } = buildFixture(t, "gsm-amend-all-");
  writeFileSync(join(repo, "top.txt"), "top\nmore\n");
  writeFileSync(join(repo, "extra.txt"), "extra\n");

  await repository.amendChangesIntoHead();

  const snapshot = await repository.read();
  assert.equal(snapshot.uncommitted.length, 0);
  assert.deepEqual(filesIn(repo, "top"), ["extra.txt", "top.txt"]);
  assert.equal(run(repo, "git", ["show", "HEAD:top.txt"]), "top\nmore");
  assert.equal(run(repo, "git", ["log", "-1", "--format=%s"]), "later work");
});

test("an amend into a commit below HEAD re-parents the stack above it", async t => {
  const { repo, repository } = buildFixture(t, "gsm-amend-deep-");
  const snapshot = await repository.read();
  const feature = commitOn(snapshot, "feature");
  const topBefore = shaOf(repo, "top");
  writeFileSync(join(repo, "feature.txt"), "feature\namended\n");

  const result = await repository.amendInto(["feature.txt"], feature.sha);

  // The target carries the change and kept its message.
  assert.equal(
    run(repo, "git", ["show", `${result.newSha}:feature.txt`]),
    "feature\namended"
  );
  assert.equal(
    run(repo, "git", ["log", "-1", "--format=%s", result.newSha]),
    "add feature"
  );
  assert.equal(shaOf(repo, "feature"), result.newSha);

  // The test exists for this assertion: `top` moved onto the rewritten commit, and did not
  // stay on the commit that the amend replaced. A plain `git commit --amend` here would have
  // orphaned `top`.
  assert.notEqual(shaOf(repo, "top"), topBefore);
  assert.equal(shaOf(repo, "top^"), result.newSha);
  // `top` keeps its own change and inherits the amended one from its new parent.
  assert.deepEqual(filesIn(repo, "top"), ["top.txt"]);
  assert.equal(
    run(repo, "git", ["show", "top:feature.txt"]),
    "feature\namended"
  );
  // The change left the working copy, so it is not shown twice.
  assert.equal(statusOf(repo), "");
});

test("a descendant does not revert what was amended below it", async t => {
  // `rebuildStack` reuses a commit's original tree unless it is given a new one, and that
  // tree still holds the pre-amend content. Grafting only the target left `top` with a stale
  // `feature.txt`, so the row above the amend showed a spurious "M feature.txt", and checking
  // that row out undid the change.
  const { repo, repository } = buildFixture(t, "gsm-amend-revert-");
  const snapshot = await repository.read();
  const feature = commitOn(snapshot, "feature");
  writeFileSync(join(repo, "feature.txt"), "feature\namended\n");

  await repository.amendInto(["feature.txt"], feature.sha);

  // Every commit above the target holds the amended content, and none of them lists the
  // path as one of its own changes.
  assert.equal(
    run(repo, "git", ["show", "top:feature.txt"]),
    "feature\namended"
  );
  assert.deepEqual(filesIn(repo, "top"), ["top.txt"]);
});

test("amend refuses an edit to a line that a later commit wrote, and changes nothing", async t => {
  // The amend used to graft the whole working file into `feature`, keep the later commit's
  // own copy, and check HEAD out over the working file. So `amended` went into `feature`, the
  // later commit reverted it, and the edit was gone from the working copy.
  const { repo, repository } = buildFixture(t, "gsm-amend-later-");
  writeFileSync(join(repo, "feature.txt"), "feature\nlater edit\n");
  run(repo, "git", ["commit", "-qam", "edit feature later"]);
  const snapshot = await repository.read();
  const feature = commitOn(snapshot, "feature");
  const headBefore = shaOf(repo, "HEAD");
  writeFileSync(join(repo, "feature.txt"), "feature\namended\n");

  await assert.rejects(
    () => repository.amendInto(["feature.txt"], feature.sha),
    /"edit feature later" changed the same lines\. Amend into "edit feature later" instead/
  );
  assert.equal(shaOf(repo, "feature"), feature.sha);
  assert.equal(shaOf(repo, "HEAD"), headBefore);
  assert.equal(
    readFileSync(join(repo, "feature.txt"), "utf8"),
    "feature\namended\n"
  );
  assert.equal(statusOf(repo), "M feature.txt");
});

test("an edit to the target's lines keeps what a later commit added to the same file", async t => {
  const { repo, repository } = buildFixture(t, "gsm-amend-compatible-");
  writeFileSync(join(repo, "feature.txt"), "feature\nlater edit\n");
  run(repo, "git", ["commit", "-qam", "edit feature later"]);
  const snapshot = await repository.read();
  const feature = commitOn(snapshot, "feature");
  writeFileSync(join(repo, "feature.txt"), "feature, amended\nlater edit\n");

  const result = await repository.amendInto(["feature.txt"], feature.sha);

  assert.equal(
    run(repo, "git", ["show", `${result.newSha}:feature.txt`]),
    "feature, amended"
  );
  assert.equal(
    run(repo, "git", ["show", "HEAD:feature.txt"]),
    "feature, amended\nlater edit"
  );
  // The later commit still adds exactly its own line, and nothing is left to commit.
  assert.deepEqual(
    run(repo, "git", [
      "diff",
      "-U0",
      "--no-color",
      "HEAD^",
      "HEAD",
      "--",
      "feature.txt",
    ])
      .split("\n")
      .filter(line => /^[-+][^-+]/.test(line)),
    ["+later edit"]
  );
  assert.equal(statusOf(repo), "");
});

test("a branch forked above the target takes the amend too", async t => {
  // `side` forks from `feature` next to `top`. The amend re-parents `side` onto the amended
  // commit, and `side` must carry the change and not revert it. That holds when `side` left
  // the file alone, and when it edited other lines of the file.
  const { repo, repository } = buildFixture(t, "gsm-amend-fork-");
  run(repo, "git", ["switch", "-qc", "side", "feature"]);
  writeFileSync(join(repo, "feature.txt"), "feature\nside line\n");
  run(repo, "git", ["commit", "-qam", "side work"]);
  run(repo, "git", ["switch", "-q", "top"]);
  const snapshot = await repository.read();
  const feature = commitOn(snapshot, "feature");
  writeFileSync(join(repo, "feature.txt"), "amended feature\n");

  const result = await repository.amendInto(["feature.txt"], feature.sha);

  assert.equal(shaOf(repo, "side^"), result.newSha);
  assert.equal(
    run(repo, "git", ["show", "side:feature.txt"]),
    "amended feature\nside line"
  );
  assert.equal(
    run(repo, "git", ["show", "top:feature.txt"]),
    "amended feature"
  );
  assert.equal(statusOf(repo), "");
});

test("amend refuses when a branch forked above the target edited the same line", async t => {
  const { repo, repository } = buildFixture(t, "gsm-amend-fork-clash-");
  run(repo, "git", ["switch", "-qc", "side", "feature"]);
  writeFileSync(join(repo, "feature.txt"), "side feature\n");
  run(repo, "git", ["commit", "-qam", "side work"]);
  run(repo, "git", ["switch", "-q", "top"]);
  const snapshot = await repository.read();
  const feature = commitOn(snapshot, "feature");
  const sideBefore = shaOf(repo, "side");
  writeFileSync(join(repo, "feature.txt"), "amended feature\n");

  await assert.rejects(
    () => repository.amendInto(["feature.txt"], feature.sha),
    /"side work", on another branch, changed the same lines/
  );
  assert.equal(shaOf(repo, "side"), sideBefore);
  assert.equal(shaOf(repo, "feature"), feature.sha);
  assert.equal(statusOf(repo), "M feature.txt");
});

test("a file that a later commit added cannot be amended below it", async t => {
  const { repo, repository } = buildFixture(t, "gsm-amend-added-later-");
  const snapshot = await repository.read();
  const feature = commitOn(snapshot, "feature");
  writeFileSync(join(repo, "top.txt"), "top\nmore\n");

  await assert.rejects(
    () => repository.amendInto(["top.txt"], feature.sha),
    /top\.txt cannot be amended into "add feature": "later work" added it after the target/
  );
  assert.equal(statusOf(repo), "M top.txt");
});

test("amend refuses a target commit on another branch", async t => {
  // Grafting working-copy content into a commit on another branch left the change in two
  // places. The commit got it, and the file stayed dirty, because the checkout that clears the
  // working copy reads HEAD, and HEAD never received the change. Only an ancestor of HEAD is a
  // valid target.
  const { repo, repository } = buildFixture(t, "gsm-amend-sideways-");
  run(repo, "git", ["switch", "-q", "main"]);
  run(repo, "git", ["switch", "-qc", "sibling"]);
  commitFile(repo, "sibling.txt", "sibling\n", "sibling work");
  const snapshot = await repository.read();
  const feature = commitOn(snapshot, "feature");
  writeFileSync(join(repo, "sibling.txt"), "sibling\nedited\n");
  const featureBefore = shaOf(repo, "feature");

  await assert.rejects(
    () => repository.amendInto(["sibling.txt"], feature.sha),
    /not in the stack you have checked out/i
  );
  // Nothing moved and the edit is still where the user left it.
  assert.equal(shaOf(repo, "feature"), featureBefore);
  assert.equal(statusOf(repo), "M sibling.txt");
});

test("amend refuses a target commit that is already on trunk", async t => {
  const { repo, repository } = buildFixture(t, "gsm-amend-trunk-");
  const trunkSha = shaOf(repo, "origin/main");
  writeFileSync(join(repo, "top.txt"), "top\nmore\n");

  await assert.rejects(
    () => repository.amendInto(["top.txt"], trunkSha),
    /not a local-only commit/i
  );
  // A refusal must change nothing. The edit is still unstaged in the working copy, so the
  // refusal happens before anything is staged.
  assert.equal(statusOf(repo), "M top.txt");
});

test("commit and amend refuse an empty selection, and make no empty commit", async t => {
  const { repo, repository } = buildFixture(t, "gsm-commit-empty-");
  writeFileSync(join(repo, "new.txt"), "new\n");

  await assert.rejects(
    () => repository.commit([], "feat: nothing"),
    /select at least one/i
  );
  await assert.rejects(() => repository.amendInto([]), /select at least one/i);
  // A path that git does not report as changed would otherwise commit nothing at all.
  await assert.rejects(
    () => repository.commit(["absent.txt"], "feat: ghost"),
    /not an uncommitted change/i
  );
});

test("a commit with a blank message is refused", async t => {
  const { repo, repository } = buildFixture(t, "gsm-commit-nomsg-");
  writeFileSync(join(repo, "new.txt"), "new\n");

  await assert.rejects(
    () => repository.commit(["new.txt"], "   \n"),
    /needs a message/i
  );
  assert.equal(statusOf(repo), "?? new.txt");
});

/**
 * A commit made while HEAD is on trunk.
 *
 * This is the protected-branch case. A commit advances whatever branch HEAD is on, so a
 * commit made on `main` leaves work on a branch that the remote refuses a push to. Moving that
 * work off `main` again takes a reset, and this extension deliberately offers no button for
 * one. The commit form reads the refusal through `RenderModel.commitNeedsBranch`, and then
 * requires a branch name.
 */
test("a commit on trunk is refused until it is given a branch", async t => {
  const { repo, repository } = trunkRepository(t, "gsm-commit-trunk-");
  writeFileSync(join(repo, "new.txt"), "new\n");
  const before = shaOf(repo, "main");

  await assert.rejects(
    () => repository.commit(["new.txt"], "feat: on trunk"),
    /name a branch for this commit: main is the trunk/i
  );
  // Nothing moved and nothing was staged, so a second attempt starts from the same place.
  assert.equal(shaOf(repo, "main"), before);
  assert.equal(statusOf(repo), "?? new.txt");
});

test("a branch takes the commit, and trunk stays where it was", async t => {
  const { repo, repository } = trunkRepository(t, "gsm-commit-branch-");
  writeFileSync(join(repo, "new.txt"), "new\n");
  const trunkBefore = shaOf(repo, "main");

  const result = await repository.commit(
    ["new.txt"],
    "feat: off trunk",
    [],
    "kres/off-trunk"
  );

  assert.equal(result.branch, "kres/off-trunk");
  assert.equal(shaOf(repo, "kres/off-trunk"), result.newSha);
  assert.equal(shaOf(repo, "HEAD"), result.newSha);
  assert.equal(shaOf(repo, "main"), trunkBefore);
  assert.equal(
    run(repo, "git", ["branch", "--show-current"]),
    "kres/off-trunk"
  );
  assert.equal(filesIn(repo, "HEAD").includes("new.txt"), true);
});

test("a branch name forks the stack even where the commit needed no branch", async t => {
  const { repo, repository } = buildFixture(t, "gsm-commit-branch-opt-");
  writeFileSync(join(repo, "new.txt"), "new\n");
  const topBefore = shaOf(repo, "top");

  const result = await repository.commit(
    ["new.txt"],
    "feat: fork here",
    [],
    "side"
  );

  // The branch that HEAD was on does not move, because this commit forks the stack and does
  // not extend it.
  assert.equal(shaOf(repo, "top"), topBefore);
  assert.equal(shaOf(repo, "side"), result.newSha);
});

/**
 * A commit that fails after its branch exists, which is the case that `withNewBranch` rolls
 * back.
 *
 * Every other refusal here happens before any ref moves. So reaching the rollback needs git
 * itself to refuse once the branch exists. In a real repository, a `pre-commit` hook that
 * rejects the commit does that.
 */
test("when a commit fails after its branch exists, the rollback removes the branch", async t => {
  const { repo, repository } = trunkRepository(t, "gsm-commit-rollback-");
  const hook = join(repo, ".git", "hooks", "pre-commit");
  writeFileSync(hook, "#!/bin/sh\necho refusing\nexit 1\n", { mode: 0o755 });
  writeFileSync(join(repo, "new.txt"), "new\n");
  const trunkBefore = shaOf(repo, "main");

  await assert.rejects(
    () => repository.commit(["new.txt"], "feat: doomed", [], "kres/doomed"),
    /refusing/
  );

  assert.equal(run(repo, "git", ["branch", "--show-current"]), "main");
  assert.equal(shaOf(repo, "main"), trunkBefore);
  assert.equal(run(repo, "git", ["branch", "--list", "kres/doomed"]), "");
  // With the hook removed, the same commit succeeds. So the rollback left a repository that
  // works, and not one that only looks right.
  rmSync(hook);
  const result = await repository.commit(
    ["new.txt"],
    "feat: doomed",
    [],
    "kres/doomed"
  );
  assert.equal(shaOf(repo, "kres/doomed"), result.newSha);
});

test("a commit that fails on a detached HEAD leaves HEAD where it was", async t => {
  const { repo, repository } = buildFixture(t, "gsm-commit-rollback-detach-");
  run(repo, "git", ["switch", "--detach", "HEAD"]);
  const detachedAt = shaOf(repo, "HEAD");
  writeFileSync(
    join(repo, ".git", "hooks", "pre-commit"),
    "#!/bin/sh\nexit 1\n",
    {
      mode: 0o755,
    }
  );
  writeFileSync(join(repo, "new.txt"), "new\n");

  await assert.rejects(
    () => repository.commit(["new.txt"], "feat: doomed", [], "doomed"),
    /./
  );

  // HEAD is detached as before, and is not on the branch that the rollback removed.
  assert.equal(run(repo, "git", ["branch", "--show-current"]), "");
  assert.equal(shaOf(repo, "HEAD"), detachedAt);
  assert.equal(run(repo, "git", ["branch", "--list", "doomed"]), "");
});

test("a branch name that git or the tree would reject is refused", async t => {
  const { repo, repository } = trunkRepository(t, "gsm-commit-badname-");
  writeFileSync(join(repo, "new.txt"), "new\n");

  /** @param {string} branch */
  const commitOnto = branch => () =>
    repository.commit(["new.txt"], "feat: named badly", [], branch);
  // `check-ref-format` rejects `..`. It accepts a leading dash, but `switch` reads that name
  // as an option. These are two different checks, so the test covers both.
  await assert.rejects(commitOnto("feature..x"), /not a valid branch name/i);
  await assert.rejects(commitOnto("--force"), /starts with a dash/i);
  await assert.rejects(commitOnto("main"), /already exists here/i);
  // Every refusal happened before the commit, so trunk is untouched and the file is still
  // dirty. A second attempt with a good name needs that state.
  assert.equal(run(repo, "git", ["branch", "--show-current"]), "main");
  assert.equal(statusOf(repo), "?? new.txt");
});

test("a commit on a detached HEAD is refused until it is given a branch", async t => {
  const { repo, repository } = buildFixture(t, "gsm-commit-detached-");
  run(repo, "git", ["switch", "--detach", "HEAD"]);
  writeFileSync(join(repo, "new.txt"), "new\n");

  await assert.rejects(
    () => repository.commit(["new.txt"], "feat: nowhere"),
    /head is detached/i
  );

  const result = await repository.commit(
    ["new.txt"],
    "feat: somewhere",
    [],
    "rescued"
  );
  assert.equal(shaOf(repo, "rescued"), result.newSha);
});
