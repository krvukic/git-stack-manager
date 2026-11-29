/**
 * Deleting the branches whose pull request merged, and reporting the ones that stay.
 *
 * The rule under test makes deletion safe: a branch is deleted only while its tip is the
 * commit that the pull request merged. Every test that keeps a branch covers one way that
 * this proof fails or does not apply. Each of those tests also checks the reason that the
 * branch reports, because a merged badge on a branch that stays looks like a broken setting
 * until the reader sees why. The other tests check that a deletion is complete and reversible.
 *
 * The tests hand pull request status to the cache through `remember`, which submit uses for a
 * status that it read outside the search index. So this suite about git refs never runs `gh`.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { deleteMergedBranches, mergedBranches } from "#history/pruneMerged";
import { commitFile, run } from "../scripts/git-fixture.mjs";
import { present } from "./present.mjs";
import {
  branchShas,
  scratchRoot,
  shaOf,
  stackBranches,
  trunkRepository,
  watchedController,
} from "./repoFixture.mjs";

/** @typedef {import("#github/pullRequests").PullRequestStatus} PullRequestStatus */
/** @typedef {import("#history/pruneMerged").MergedBranch} MergedBranch */
/** @typedef {import("#ui/renderModel").RenderModel} RenderModel */

/**
 * @param {string} state
 * @param {string} headSha
 * @returns {PullRequestStatus}
 */
function pullRequest(state, headSha) {
  return {
    number: 7,
    state,
    isDraft: false,
    title: "feat: B",
    url: "https://github.com/example/example/pull/7",
    headSha,
    reviewDecision: null,
    checks: null,
    stack: null,
  };
}

/**
 * Two stacked branches with trunk checked out, so neither is HEAD.
 *
 * @param {import("node:test").TestContext} t
 */
function buildFixture(t) {
  const fixture = trunkRepository(t, "gsm-delete-merged-");
  stackBranches(fixture.repo, [
    { branch: "feature-a", file: "a.txt", message: "feat: A" },
    { branch: "feature-b", file: "b.txt", message: "feat: B" },
  ]);
  run(fixture.repo, "git", ["switch", "-q", "main"]);
  return { ...fixture, ...watchedController(fixture.repository) };
}

/**
 * @param {ReturnType<typeof buildFixture>} fixture
 * @param {string} branch
 * @param {string} state
 * @param {string} [headSha] Defaults to the branch's current tip.
 */
function recordPullRequest(fixture, branch, state, headSha) {
  fixture.repository.pullRequests.remember(
    branch,
    pullRequest(state, headSha ?? shaOf(fixture.repo, branch))
  );
}

/** @param {RenderModel} model */
function subjects(model) {
  return model.rows.flatMap(row =>
    row.type === "commit" ? [row.commit.subject] : []
  );
}

/** The merged branches that the host reports as safe to delete. @param {RenderModel} model */
function deletableNames(model) {
  return model.mergedBranches
    .filter(branch => !branch.keptReason)
    .map(branch => branch.name);
}

/**
 * @param {MergedBranch[]} merged
 * @param {string} name
 */
function reasonFor(merged, name) {
  const found = present(
    merged.find(branch => branch.name === name),
    `merged branch ${name}`
  );
  return present(found.keptReason, `a reason for keeping ${name}`);
}

/**
 * @param {import("#ui/controller").Controller} controller
 * @param {string[]} branches
 */
async function requestDeletion(controller, branches) {
  const result = await controller.handle("deleteMergedBranches", { branches });
  assert.ok(result.ok, result.ok ? "" : result.error);
  return /** @type {{ deleted: string[], kept: MergedBranch[], model: RenderModel }} */ (
    result.data
  );
}

test("a branch merged at its tip is deleted, and its commit leaves the tree", async t => {
  const fixture = buildFixture(t);
  recordPullRequest(fixture, "feature-b", "MERGED");

  const before = await fixture.controller.model();
  assert.deepEqual(before.mergedBranches, [
    {
      name: "feature-b",
      sha: shaOf(fixture.repo, "feature-b"),
      keptReason: null,
    },
  ]);
  assert.ok(subjects(before).includes("feat: B"));

  const { deleted, kept, model } = await requestDeletion(fixture.controller, [
    "feature-b",
  ]);
  assert.deepEqual(deleted, ["feature-b"]);
  assert.deepEqual(kept, []);
  assert.equal(branchShas(fixture.repo).has("feature-b"), false);
  assert.deepEqual(model.mergedBranches, []);
  // The commit that only feature-b reached is gone, and the layer below keeps its own commit.
  assert.deepEqual(subjects(model), ["feat: A"]);
});

test("a branch amended after its pull request merged is kept, with both commits named", async t => {
  const fixture = buildFixture(t);
  const mergedSha = shaOf(fixture.repo, "feature-b");
  recordPullRequest(fixture, "feature-b", "MERGED", mergedSha);

  run(fixture.repo, "git", ["switch", "-q", "feature-b"]);
  run(fixture.repo, "git", ["commit", "-q", "--amend", "-m", "feat: B, v2"]);
  run(fixture.repo, "git", ["switch", "-q", "main"]);
  const amendedSha = shaOf(fixture.repo, "feature-b");
  assert.notEqual(amendedSha, mergedSha);

  const model = await fixture.controller.model();
  assert.deepEqual(deletableNames(model), []);
  const reason = reasonFor(model.mergedBranches, "feature-b");
  assert.match(reason, /holds commits its pull request never had/);
  // The reason prints both shas, so the reader can check the claim.
  assert.match(
    reason,
    new RegExp(`${amendedSha.slice(0, 8)}.*${mergedSha.slice(0, 8)}`)
  );

  // The request names the branch anyway, as a webview that holds an older model would.
  const { deleted } = await requestDeletion(fixture.controller, ["feature-b"]);
  assert.deepEqual(deleted, []);
  assert.equal(shaOf(fixture.repo, "feature-b"), amendedSha);
});

test("a branch that moved after the read is kept, and its reason is git's refusal", async t => {
  const fixture = buildFixture(t);
  recordPullRequest(fixture, "feature-b", "MERGED");
  const staleSnapshot = await fixture.repository.read();

  // The expected sha exists for this race: the branch moves between the read that qualified
  // it and the delete.
  run(fixture.repo, "git", ["switch", "-q", "feature-b"]);
  commitFile(fixture.repo, "c.txt", "C\n", "feat: C");
  run(fixture.repo, "git", ["switch", "-q", "main"]);
  const movedSha = shaOf(fixture.repo, "feature-b");

  const { deleted, kept } = await deleteMergedBranches(
    fixture.repository.git,
    staleSnapshot,
    fixture.repository.pullRequests.cached(),
    ["feature-b"]
  );
  assert.deepEqual(deleted, []);
  assert.match(reasonFor(kept, "feature-b"), /git refused to delete it/);
  assert.equal(shaOf(fixture.repo, "feature-b"), movedSha);
});

test("one moved branch is kept, and the rest of the batch is still deleted", async t => {
  const fixture = buildFixture(t);
  recordPullRequest(fixture, "feature-a", "MERGED");
  recordPullRequest(fixture, "feature-b", "MERGED");
  const staleSnapshot = await fixture.repository.read();

  run(fixture.repo, "git", ["switch", "-q", "feature-b"]);
  commitFile(fixture.repo, "c.txt", "C\n", "feat: C");
  run(fixture.repo, "git", ["switch", "-q", "main"]);

  // `update-ref` refuses the whole batch because one branch moved, so the retry deletes
  // branch by branch. A refusal of feature-a as well would leave it in the tree with nothing
  // wrong with it, and the webview would already have recorded it as asked for.
  const { deleted, kept } = await deleteMergedBranches(
    fixture.repository.git,
    staleSnapshot,
    fixture.repository.pullRequests.cached(),
    ["feature-a", "feature-b"]
  );
  assert.deepEqual(deleted, ["feature-a"]);
  assert.deepEqual(
    kept.map(branch => branch.name),
    ["feature-b"]
  );
  assert.equal(branchShas(fixture.repo).has("feature-a"), false);
  assert.ok(branchShas(fixture.repo).has("feature-b"));
});

test("a branch with an open or closed pull request is not listed as merged", async t => {
  const fixture = buildFixture(t);
  recordPullRequest(fixture, "feature-a", "OPEN");
  recordPullRequest(fixture, "feature-b", "CLOSED");
  assert.deepEqual((await fixture.controller.model()).mergedBranches, []);
});

test("a branch is kept when GitHub did not report the merged pull request's head", async t => {
  const fixture = buildFixture(t);
  // The pull request merged, but it has no head commit to compare, so nothing proves that the
  // branch is unchanged.
  recordPullRequest(fixture, "feature-b", "MERGED", "");

  const model = await fixture.controller.model();
  assert.deepEqual(deletableNames(model), []);
  assert.match(reasonFor(model.mergedBranches, "feature-b"), /no head commit/);
});

test("the checked-out branch is kept, and the reason names what to do", async t => {
  const fixture = buildFixture(t);
  recordPullRequest(fixture, "feature-b", "MERGED");
  run(fixture.repo, "git", ["switch", "-q", "feature-b"]);

  const model = await fixture.controller.model();
  assert.deepEqual(deletableNames(model), []);
  assert.match(
    reasonFor(model.mergedBranches, "feature-b"),
    /checked out — check out trunk first/
  );

  const { deleted } = await requestDeletion(fixture.controller, ["feature-b"]);
  assert.deepEqual(deleted, []);
  assert.ok(branchShas(fixture.repo).has("feature-b"));
});

test("a branch that another worktree holds is kept, and the reason names the worktree", async t => {
  const fixture = buildFixture(t);
  recordPullRequest(fixture, "feature-b", "MERGED");
  const elsewhere = join(scratchRoot(t, "gsm-delete-merged-worktree-"), "wt");
  run(fixture.repo, "git", ["worktree", "add", "-q", elsewhere, "feature-b"]);

  const model = await fixture.controller.model();
  assert.deepEqual(deletableNames(model), []);
  assert.match(
    reasonFor(model.mergedBranches, "feature-b"),
    /another worktree holds it/
  );
});

test("no branch qualifies while a rebase is stopped, and each reason names the rebase", async t => {
  const fixture = buildFixture(t);
  recordPullRequest(fixture, "feature-b", "MERGED");
  const snapshot = await fixture.repository.read();
  const pullRequests = fixture.repository.pullRequests.cached();
  assert.deepEqual(
    mergedBranches(snapshot, pullRequests).map(branch => branch.keptReason),
    [null]
  );

  const conflict = {
    branch: "feature-a",
    unmergedFiles: ["a.txt"],
    step: 1,
    totalSteps: 1,
  };
  const stopped = mergedBranches({ ...snapshot, conflict }, pullRequests);
  assert.match(reasonFor(stopped, "feature-b"), /a rebase is stopped/);
});

test("only the branches asked for are deleted", async t => {
  const fixture = buildFixture(t);
  recordPullRequest(fixture, "feature-a", "MERGED");
  recordPullRequest(fixture, "feature-b", "MERGED");

  const { deleted } = await requestDeletion(fixture.controller, ["feature-b"]);
  assert.deepEqual(deleted, ["feature-b"]);
  assert.ok(branchShas(fixture.repo).has("feature-a"));
});

test("undo restores a deleted branch at the commit that it held", async t => {
  const fixture = buildFixture(t);
  recordPullRequest(fixture, "feature-b", "MERGED");
  const before = branchShas(fixture.repo);

  const { model } = await requestDeletion(fixture.controller, ["feature-b"]);
  assert.equal(model.undoLabel, "Delete merged branches");

  const undone = await fixture.controller.handle("undo", {});
  assert.ok(undone.ok);
  assert.deepEqual(branchShas(fixture.repo), before);
  assert.ok(subjects(await fixture.controller.model()).includes("feat: B"));
});

test("a request that deletes nothing leaves nothing to undo", async t => {
  const fixture = buildFixture(t);
  // No pull request is recorded, so neither requested branch qualifies.
  const { deleted, model } = await requestDeletion(fixture.controller, [
    "feature-a",
    "feature-b",
  ]);

  assert.deepEqual(deleted, []);
  // Undo restores refs. A request that moved no ref would otherwise hide the edit that a
  // reader actually wants to undo.
  assert.equal(model.undoLabel, null);
});

test("deleting a branch removes its upstream config", async t => {
  const fixture = buildFixture(t);
  run(fixture.repo, "git", ["push", "-q", "-u", "origin", "feature-b"]);
  recordPullRequest(fixture, "feature-b", "MERGED");

  const result = await fixture.controller.handle("deleteMergedBranches", {
    branches: ["feature-b"],
  });
  assert.ok(result.ok);
  // If the config stayed, a branch created later under this name would silently track the
  // old upstream.
  assert.throws(() =>
    run(fixture.repo, "git", ["config", "--get", "branch.feature-b.remote"])
  );
  // The Activity panel lists the commands that ran, as it does for every other edit.
  const { commands } = present(
    fixture.operations.at(-1),
    "the deletion's operation"
  );
  assert.ok(commands.some(command => command.includes("update-ref")));
});
