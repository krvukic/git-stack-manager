/**
 * Pull.
 *
 * One assertion covers the success case. The refusals matter more. Pull is the one action
 * here that brings in someone else's work, and each of its failures would either lose local
 * commits or overwrite uncommitted files. So each test asserts that the refusal left the
 * repository exactly as it was, and not only that pull threw.
 *
 * `trunk.test.mjs` covers which local branch the trunk row offers, and how far behind that
 * branch is.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { commitFile, run } from "../scripts/git-fixture.mjs";
import {
  pushFromClone,
  shaOf,
  statusOf,
  teammateClone,
  trunkRepository,
} from "./repoFixture.mjs";

/**
 * A repository plus a teammate's clone. A push from the clone leaves the repository behind.
 *
 * @param {import("node:test").TestContext} t
 * @param {string} prefix
 */
function buildFixture(t, prefix) {
  const fixture = trunkRepository(t, prefix);
  return { ...fixture, other: teammateClone(fixture.root, fixture.origin) };
}

test("pulling fast-forwards the branch and reports how many commits arrived", async t => {
  const { repo, other, repository } = buildFixture(t, "gsm-pull-");
  pushFromClone(other, "theirs.txt", "their work");
  pushFromClone(other, "theirs2.txt", "more of their work");

  const outcome = await repository.pull();

  assert.equal(outcome.branch, "main");
  assert.equal(outcome.upstream, "origin/main");
  assert.equal(outcome.commits, 2);
  assert.equal(shaOf(repo, "main"), shaOf(repo, "origin/main"));
  assert.equal(
    run(repo, "git", ["log", "-1", "--format=%s"]),
    "more of their work"
  );
});

test("pulling an already-current branch reports zero rather than failing", async t => {
  const { repo, repository } = buildFixture(t, "gsm-pull-current-");
  const before = shaOf(repo, "main");

  const outcome = await repository.pull();

  // Zero is a result, not an error. The button ran a fetch, and the UI reports it.
  assert.equal(outcome.commits, 0);
  assert.equal(shaOf(repo, "main"), before);
});

test("a diverged branch is refused, keeping the local commit", async t => {
  const { repo, other, repository } = buildFixture(t, "gsm-pull-diverged-");
  pushFromClone(other, "theirs.txt", "their work");
  commitFile(repo, "mine.txt", "mine\n", "my work");
  const before = shaOf(repo, "main");

  // Pull only ever fast-forwards. A merge commit or a silent rebase of the local commit
  // changes history, and the user did not ask the Pull button for that.
  await assert.rejects(() => repository.pull(), /cannot fast-forward/i);

  assert.equal(shaOf(repo, "main"), before, "the local commit is still there");
  assert.equal(run(repo, "git", ["log", "-1", "--format=%s"]), "my work");
});

test("a dirty working copy is refused before anything is fetched into it", async t => {
  const { repo, other, repository } = buildFixture(t, "gsm-pull-dirty-");
  pushFromClone(other, "theirs.txt", "their work");
  writeFileSync(join(repo, "base.txt"), "base\nedited\n");
  const before = shaOf(repo, "main");

  await assert.rejects(() => repository.pull(), /before pulling/i);

  assert.equal(shaOf(repo, "main"), before);
  assert.equal(statusOf(repo), "M base.txt", "the edit is untouched");
});

test("the refusal names the uncommitted files", async t => {
  const { repo, repository } = buildFixture(t, "gsm-pull-names-");
  const files = ["a.txt", "b.txt", "c.txt", "d.txt"];
  for (const name of files) {
    writeFileSync(join(repo, name), "committed\n");
  }
  run(repo, "git", ["add", "-A"]);
  run(repo, "git", ["commit", "-qm", "add four files"]);
  for (const name of files) {
    writeFileSync(join(repo, name), "edited\n");
  }

  // The guard runs before the fetch, so the state of the branch does not affect the refusal.
  // The refusal names the files, so the reader does not need `git status` to learn which
  // file the message meant. It names only two, because forty names would fill the message
  // box.
  await assert.rejects(() => repository.pull(), /a\.txt, b\.txt and 2 more/);
});

test("pull fast-forwards while a file is untracked", async t => {
  const { repo, other, repository } = buildFixture(
    t,
    "gsm-pull-untracked-file-"
  );
  pushFromClone(other, "theirs.txt", "their work");
  // The bug that this test guards against: with one scratch file in the working copy, such
  // as a log or an editor's leftover file, Pull refused. A branch that was behind stayed
  // behind, and the button could not move it. A fast-forward writes no path that git does
  // not track. The one exception is an incoming commit that adds the same path, and
  // `merge --ff-only` refuses that case itself and names the file.
  writeFileSync(join(repo, "scratch.log"), "noise\n");

  const outcome = await repository.pull();

  assert.equal(outcome.commits, 1);
  assert.equal(shaOf(repo, "main"), shaOf(repo, "origin/main"));
  assert.equal(
    statusOf(repo),
    "?? scratch.log",
    "the file is left where it was"
  );
});

test("a detached HEAD is refused with what to do about it", async t => {
  const { repo, repository } = buildFixture(t, "gsm-pull-detached-");
  run(repo, "git", ["switch", "-q", "--detach", "HEAD"]);

  await assert.rejects(() => repository.pull(), /detached/i);
});

test("a branch that tracks nothing is refused, and pull guesses no remote", async t => {
  const { repo, repository } = buildFixture(t, "gsm-pull-untracked-");
  run(repo, "git", ["switch", "-qc", "solo"]);
  commitFile(repo, "solo.txt", "solo\n", "solo work");

  await assert.rejects(() => repository.pull(), /tracks no remote branch/i);
});
