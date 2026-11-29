/**
 * Moving one commit and everything above it to a new parent.
 *
 * A rebase here runs `git rebase --update-refs`, because a plain `git rebase` moves one
 * branch and leaves the rest of the stack on the commits it replaced. So nearly every test
 * below asserts on refs: which branches moved with the rewrite, where HEAD ended up, and
 * whether rebase removed the temporary `gsm-rebase` ref.
 *
 * The tests share one repository and run in order, so a rebase starts from the state that
 * the previous test left. Each test reads the shape it needs from `repository.read()`
 * instead of assuming a sha, so a test depends on the topology and not on a particular
 * commit.
 */
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { commitFile, OTHER, run } from "../scripts/git-fixture.mjs";
import { commitOn, present } from "./present.mjs";
import {
  branchPerCommitStack,
  markerRefs,
  shaOf,
  statusOf,
} from "./repoFixture.mjs";

const { repo, repository } = branchPerCommitStack({ after }, "gsm-rebase-");

/**
 * Adds a second stack that forks: `fork-base` with two leaves above it.
 *
 * One bottom commit with two children is the shape that needs a marker ref. A rebase
 * rewrites the bottom commit once, and must link both leaves to the rewritten commit and not
 * to the commit it replaced.
 *
 * @param {string} repo
 */
function addForkedStack(repo) {
  run(repo, "git", ["switch", "-q", "--detach", "origin/main"]);
  run(repo, "git", ["switch", "-qc", "fork-base"]);
  commitFile(repo, "fork-base.txt", "base\n", "fork: shared bottom");
  const sharedBottom = shaOf(repo, "HEAD");
  run(repo, "git", ["switch", "-qc", "fork-left"]);
  commitFile(repo, "fork-left.txt", "left\n", "fork: left leaf");
  run(repo, "git", ["switch", "-q", "--detach", sharedBottom]);
  run(repo, "git", ["switch", "-qc", "fork-right"]);
  commitFile(repo, "fork-right.txt", "right\n", "fork: right leaf");
  run(repo, "git", ["switch", "-q", "feature-c"]);
}

/**
 * Advances trunk by one pushed commit and returns the new tip, leaving HEAD on `main`.
 *
 * Every test that rebases onto trunk needs a new trunk tip, and each test must create one.
 * The previous test's rebase already put its stack on the current tip, so a second rebase
 * onto that tip would move nothing.
 *
 * @param {string} file
 * @param {string} message
 */
function advanceTrunk(file, message) {
  run(repo, "git", ["switch", "-q", "main"]);
  commitFile(repo, file, "trunk\n", message, OTHER);
  run(repo, "git", ["push", "-q", "origin", "main"]);
  return shaOf(repo, "origin/main");
}

addForkedStack(repo);

test("rebasing a bottom commit onto trunk carries every branch above it", async () => {
  const trunkTip = advanceTrunk("main4.txt", "other work 4");
  run(repo, "git", ["switch", "-q", "feature-c"]);

  const before = await repository.read();
  const featureA = commitOn(before, "feature-a");
  const outcome = await repository.rebase(featureA.sha, { kind: "trunk" });
  assert.equal(outcome.conflict, false);
  // The forked stack shares no ancestry with feature-a, so it does not move.
  assert.deepEqual(outcome.moved, ["feature-a", "feature-b", "feature-c"]);

  const after = await repository.read();
  const rebasedA = commitOn(after, "feature-a");
  const rebasedB = commitOn(after, "feature-b");
  const rebasedC = commitOn(after, "feature-c");
  // Every branch in between moved with the rewrite, not only the leaf.
  assert.equal(rebasedA.parents[0], trunkTip);
  assert.equal(rebasedB.parents[0], rebasedA.sha);
  assert.equal(rebasedC.parents[0], rebasedB.sha);
  assert.equal(statusOf(repo), "");
  assert.equal(markerRefs(repo), "");
});

test("rebasing a shared bottom commit replays both chains of a forked stack", async () => {
  const trunkTip = advanceTrunk("main5.txt", "other work 5");
  run(repo, "git", ["switch", "-q", "fork-base"]);

  const before = await repository.read();
  const bottom = commitOn(before, "fork-base");
  const outcome = await repository.rebase(bottom.sha, { kind: "trunk" });
  assert.equal(outcome.conflict, false);

  const after = await repository.read();
  const base = commitOn(after, "fork-base");
  const left = commitOn(after, "fork-left");
  const right = commitOn(after, "fork-right");
  assert.equal(
    base.parents[0],
    trunkTip,
    "shared bottom sits on the new trunk tip"
  );
  // Both leaves point at the rewritten bottom rather than the one it replaced.
  assert.equal(left.parents[0], base.sha, "left leaf follows the moved bottom");
  assert.equal(
    right.parents[0],
    base.sha,
    "right leaf follows the moved bottom"
  );
  assert.notEqual(left.sha, right.sha);
  assert.equal(markerRefs(repo), "");
  assert.equal(statusOf(repo), "");
});

test("rebasing onto the stack base lands on the fork point, not the newer trunk tip", async () => {
  // A branch that forked mid-stack. The user wants it beside the stack, not moved forward
  // onto the commits that trunk has merged since.
  run(repo, "git", ["switch", "-q", "fork-left"]);
  run(repo, "git", ["switch", "-qc", "side-branch"]);
  commitFile(repo, "side.txt", "side\n", "side: independent work");

  // The destination is this stack's own fork base: the first ancestor that is not local
  // work, found by walking first parents. An entry picked from `bases` would be
  // ambiguous as soon as two stacks exist.
  const before = await repository.read();
  const side = commitOn(before, "side-branch");
  const localShas = new Set(before.commits.map(commit => commit.sha));
  let walk = side;
  for (
    let parent = walk.parents[0];
    parent !== undefined && localShas.has(parent);
    parent = walk.parents[0]
  ) {
    walk = present(
      before.commits.find(commit => commit.sha === parent),
      `the local commit ${parent}`
    );
  }
  const expectedBaseSha = walk.parents[0];

  const outcome = await repository.rebase(side.sha, { kind: "base" });
  assert.equal(outcome.conflict, false);

  const after = await repository.read();
  assert.equal(
    commitOn(after, "side-branch").parents[0],
    expectedBaseSha,
    "landed on the stack's fork base"
  );
  assert.equal(statusOf(repo), "");
});

test("a rebase from a detached HEAD leaves HEAD on the rewritten commit", async () => {
  // HEAD is detached on a commit that the rebase moves. If rebase restored HEAD by its
  // original sha, the user would be left on history that the rebase replaced.
  const trunkTip = advanceTrunk("main6.txt", "other work 6");
  run(repo, "git", ["switch", "-q", "fork-left"]);
  const detachedSha = shaOf(repo, "HEAD");
  run(repo, "git", ["switch", "-q", "--detach", detachedSha]);

  const before = await repository.read();
  const bottom = commitOn(before, "fork-base");
  const outcome = await repository.rebase(bottom.sha, { kind: "trunk" });
  assert.equal(outcome.conflict, false);

  const headSha = shaOf(repo, "HEAD");
  assert.notEqual(
    headSha,
    detachedSha,
    "HEAD left the commit the rebase abandoned"
  );
  assert.equal(
    headSha,
    shaOf(repo, "fork-left"),
    "HEAD follows the rewritten commit"
  );
  assert.equal(shaOf(repo, "fork-base"), shaOf(repo, "fork-left^"));
  assert.equal(shaOf(repo, "fork-base^"), trunkTip);
  assert.equal(markerRefs(repo), "");
});

test("rebase refuses a destination inside the moving set", async () => {
  // A commit cannot move onto one of its own descendants, and an attempt would drop every
  // commit between them.
  const snapshot = await repository.read();
  const bottom = commitOn(snapshot, "fork-base");
  const leaf = commitOn(snapshot, "fork-left");
  await assert.rejects(
    () => repository.rebase(bottom.sha, { kind: "commit", sha: leaf.sha }),
    /own descendants/
  );
});

test("rebase refuses while the working copy is dirty", async () => {
  writeFileSync(join(repo, "dirty-rebase.txt"), "x\n");
  const snapshot = await repository.read();
  const leaf = commitOn(snapshot, "fork-left");
  await assert.rejects(
    () => repository.rebase(leaf.sha, { kind: "trunk" }),
    /uncommitted changes/
  );
  rmSync(join(repo, "dirty-rebase.txt"));
});

test("a conflicting rebase stops with its state readable, then finishes once resolved", async () => {
  // Trunk and the branch rewrite the same line, so the replay conflicts.
  run(repo, "git", ["switch", "-q", "main"]);
  writeFileSync(join(repo, "shared.txt"), "trunk version\n");
  run(repo, "git", ["add", "-A"]);
  run(repo, "git", ["commit", "-qm", "trunk: take shared.txt"], OTHER);
  run(repo, "git", ["push", "-q", "origin", "main"]);
  const conflictBase = shaOf(repo, "HEAD~1");

  run(repo, "git", ["switch", "-q", "--detach", conflictBase]);
  run(repo, "git", ["switch", "-qc", "conflicting"]);
  writeFileSync(join(repo, "shared.txt"), "branch version\n");
  run(repo, "git", ["add", "-A"]);
  run(repo, "git", ["commit", "-qm", "branch: take shared.txt"]);

  const before = await repository.read();
  const target = commitOn(before, "conflicting");
  const outcome = await repository.rebase(target.sha, { kind: "trunk" });
  assert.equal(outcome.conflict, true, "stops instead of throwing");

  // The model must report a stopped rebase, or the panel cannot offer to resolve it.
  const during = await repository.read();
  assert.ok(during.conflict, "conflict state reported");
  assert.equal(during.conflict.branch, "conflicting");
  assert.deepEqual(during.conflict.unmergedFiles, ["shared.txt"]);

  // If the markers were still in the file, Continue would commit them.
  await assert.rejects(() => repository.continueRebase(), /Conflict markers/);

  writeFileSync(join(repo, "shared.txt"), "resolved version\n");
  const finished = await repository.continueRebase();
  assert.equal(finished.conflict, false);

  const after = await repository.read();
  assert.equal(after.conflict, null, "conflict cleared");
  assert.equal(
    commitOn(after, "conflicting").parents[0],
    shaOf(repo, "origin/main")
  );
  assert.equal(
    run(repo, "git", ["show", "HEAD:shared.txt"]).trim(),
    "resolved version"
  );
  assert.equal(statusOf(repo), "");
});

test("aborting a conflicting rebase restores the original commits", async () => {
  run(repo, "git", ["switch", "-q", "main"]);
  writeFileSync(join(repo, "shared2.txt"), "trunk take\n");
  run(repo, "git", ["add", "-A"]);
  run(repo, "git", ["commit", "-qm", "trunk: take shared2.txt"], OTHER);
  run(repo, "git", ["push", "-q", "origin", "main"]);
  const base = shaOf(repo, "HEAD~1");

  run(repo, "git", ["switch", "-q", "--detach", base]);
  run(repo, "git", ["switch", "-qc", "abortable"]);
  writeFileSync(join(repo, "shared2.txt"), "branch take\n");
  run(repo, "git", ["add", "-A"]);
  run(repo, "git", ["commit", "-qm", "branch: take shared2.txt"]);
  const originalSha = shaOf(repo, "abortable");

  const before = await repository.read();
  const target = commitOn(before, "abortable");
  const outcome = await repository.rebase(target.sha, { kind: "trunk" });
  assert.equal(outcome.conflict, true);

  await repository.abortRebase();
  const after = await repository.read();
  assert.equal(after.conflict, null, "no rebase left in progress");
  assert.equal(
    shaOf(repo, "abortable"),
    originalSha,
    "the branch is back where it started"
  );
  assert.equal(statusOf(repo), "");
  assert.equal(markerRefs(repo), "");
});

test("rebasing onto a named commit of another stack carries every branch above the root", async () => {
  // The menu's "onto checked-out commit": one stack moved onto a commit of another.
  run(repo, "git", ["switch", "-q", "feature-c"]);
  const before = await repository.read();
  const destination = commitOn(before, "feature-c");
  const bottom = commitOn(before, "fork-base");

  const outcome = await repository.rebase(bottom.sha, {
    kind: "commit",
    sha: destination.sha,
  });
  assert.equal(outcome.conflict, false);

  const after = await repository.read();
  const rebasedBottom = commitOn(after, "fork-base");
  assert.equal(rebasedBottom.parents[0], destination.sha);
  // Both leaves of the fork moved with their bottom commit.
  assert.equal(commitOn(after, "fork-left").parents[0], rebasedBottom.sha);
  assert.equal(commitOn(after, "fork-right").parents[0], rebasedBottom.sha);
  assert.equal(
    shaOf(repo, "feature-c"),
    destination.sha,
    "the destination stays"
  );
  assert.equal(shaOf(repo, "HEAD"), destination.sha);
  assert.equal(statusOf(repo), "");
  assert.equal(markerRefs(repo), "");
});

test("rebasing the checked-out commit onto a named commit keeps HEAD on its branch", async () => {
  // The menu's "checked-out commit onto this commit": HEAD is the root of what moves.
  run(repo, "git", ["switch", "-q", "abortable"]);
  const before = await repository.read();
  const current = commitOn(before, "abortable");
  const destination = commitOn(before, "conflicting");

  const outcome = await repository.rebase(current.sha, {
    kind: "commit",
    sha: destination.sha,
  });
  assert.equal(outcome.conflict, false);

  const after = await repository.read();
  assert.equal(commitOn(after, "abortable").parents[0], destination.sha);
  assert.equal(after.headBranch, "abortable");
  assert.equal(shaOf(repo, "HEAD"), shaOf(repo, "abortable"));
  assert.equal(statusOf(repo), "");
  assert.equal(markerRefs(repo), "");
});

test("rebasing onto an ancestor skips the commits between, which keep their branch", async () => {
  // feature-c is on feature-b, which is on feature-a. A rebase of feature-c onto feature-a
  // leaves feature-b beside it and does not drop it.
  const before = await repository.read();
  const top = commitOn(before, "feature-c");
  const middle = commitOn(before, "feature-b");
  const bottom = commitOn(before, "feature-a");
  assert.equal(top.parents[0], middle.sha);

  const outcome = await repository.rebase(top.sha, {
    kind: "commit",
    sha: bottom.sha,
  });
  assert.equal(outcome.conflict, false);

  const after = await repository.read();
  assert.equal(commitOn(after, "feature-c").parents[0], bottom.sha);
  assert.equal(
    shaOf(repo, "feature-b"),
    middle.sha,
    "the skipped commit stays"
  );
  assert.equal(commitOn(after, "feature-b").parents[0], bottom.sha);
  assert.equal(statusOf(repo), "");
});
