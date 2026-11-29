/**
 * What replacing one copy of a branch with another would delete.
 *
 * GitHub restacks a stack on the server when one of its pull requests merges, which leaves
 * commits on the remote branch that no local reflog holds. `inspectReplacement` has to tell
 * those copies from commits that exist nowhere else, and each test here covers one way to
 * confuse the two.
 *
 * One repository holds both sides. `feature` is the local branch, and its reflog records what
 * the branch held. `server` is the branch on GitHub. It is a second branch name, so no commit
 * made on it enters `feature`'s reflog.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectReplacement } from "#git/lostCommits";
import { GitRunner } from "#git/runner";
import { amendFile, commitFile, OTHER, run } from "../scripts/git-fixture.mjs";
import { shaOf, trunkRepository } from "./repoFixture.mjs";

const NOTES = ["one", "two", "three", "four", "five", "six", ""].join("\n");

/** @param {string} from @param {string} to */
const edited = (from, to) => NOTES.replace(from, to);

/**
 * A trunk that holds `notes.txt`, and `feature` one commit above it. GitHub has the same
 * commit as `server`.
 *
 * @param {import("node:test").TestContext} t
 * @param {string} featureNotes What `feature`'s commit leaves in `notes.txt`
 */
function pushedFeature(t, featureNotes) {
  const { repo } = trunkRepository(t, "gsm-lost-", {
    file: "notes.txt",
    content: NOTES,
  });
  run(repo, "git", ["switch", "-qc", "feature"]);
  commitFile(repo, "notes.txt", featureNotes, "feat: edit the notes");
  run(repo, "git", ["branch", "server"]);
  return {
    repo,
    /** What replacing `server` with `feature` would delete, each commit by its subject. */
    inspect: async () => {
      const { lost, copies } = await inspectReplacement(new GitRunner(repo), {
        kept: "refs/heads/feature",
        dropped: shaOf(repo, "server"),
        trunkRefs: ["main", "upstream/absent"],
      });
      /** @param {import("#git/lostCommits").ReplacedCommit[]} commits */
      const named = commits =>
        commits.map(commit => `${commit.subject} by ${commit.authorName}`);
      return { lost: named(lost), copies: named(copies) };
    },
  };
}

/**
 * Moves trunk, as a merge on GitHub does.
 *
 * @param {string} repo
 * @param {string} notes
 */
function moveTrunk(repo, notes) {
  run(repo, "git", ["switch", "-q", "main"]);
  commitFile(repo, "notes.txt", notes, "trunk moves", OTHER);
}

/**
 * Rebases `branch` onto trunk. GitHub commits its restack under another committer, so the copy
 * never shares a sha with a local rebase of the same commit.
 *
 * @param {string} repo
 * @param {string} branch
 * @param {import("../scripts/git-fixture.mjs").CommitIdentity} [committer]
 */
function rebaseOntoTrunk(repo, branch, committer) {
  run(repo, "git", ["switch", "-q", branch]);
  run(repo, "git", ["rebase", "-q", "main"], committer);
}

test("a commit that the branch held is no loss, and needs no copy test", async t => {
  const { repo, inspect } = pushedFeature(t, edited("five", "FIVE"));
  // An amend: the commit that GitHub has is in the branch's reflog.
  amendFile(repo, "notes.txt", edited("five", "5"), "feat: edit the notes");

  assert.deepEqual(await inspect(), { lost: [], copies: [] });
});

test("GitHub's restack is a copy, though trunk changed a line beside the commit's own", async t => {
  const { repo, inspect } = pushedFeature(t, edited("five", "FIVE"));
  moveTrunk(repo, edited("three", "THREE"));
  rebaseOntoTrunk(repo, "server", OTHER);
  // Trunk moves again before the local rebase, so the two copies have different trunk
  // commits below them.
  moveTrunk(repo, edited("three", "3"));
  rebaseOntoTrunk(repo, "feature");

  // The reason the test compares trees: the diffs carry different context, so their patch
  // identifiers differ although both commits make the same change.
  const patchOf = (/** @type {string} */ ref) =>
    run(repo, "sh", [
      "-c",
      `git show ${ref} | git patch-id --stable | cut -d' ' -f1`,
    ]);
  assert.notEqual(patchOf("server"), patchOf("feature"));

  assert.deepEqual(await inspect(), {
    lost: [],
    copies: ["feat: edit the notes by Test Dev"],
  });
});

test("GitHub's restack of a commit that was amended since is still a copy", async t => {
  const { repo, inspect } = pushedFeature(t, `${NOTES}seven\neight\n`);
  moveTrunk(repo, edited("one", "ONE"));
  rebaseOntoTrunk(repo, "server", OTHER);
  // A review fix drops a line. Applying GitHub's older copy would put it back, so only the
  // commit that the branch held before the amend matches.
  run(repo, "git", ["switch", "-q", "feature"]);
  amendFile(repo, "notes.txt", `${NOTES}seven\n`, "feat: edit the notes");
  rebaseOntoTrunk(repo, "feature");

  assert.deepEqual(await inspect(), {
    lost: [],
    copies: ["feat: edit the notes by Test Dev"],
  });
});

test("a commit that someone added on GitHub is a loss, and the copy under it is not", async t => {
  const { repo, inspect } = pushedFeature(t, edited("five", "FIVE"));
  moveTrunk(repo, edited("one", "ONE"));
  rebaseOntoTrunk(repo, "server", OTHER);
  commitFile(repo, "theirs.txt", "theirs\n", "fix: a suggestion", OTHER);
  rebaseOntoTrunk(repo, "feature");

  assert.deepEqual(await inspect(), {
    lost: ["fix: a suggestion by Other Dev"],
    copies: ["feat: edit the notes by Test Dev"],
  });
});

test("a commit that someone amended on GitHub is a loss, though its author and date match", async t => {
  const { repo, inspect } = pushedFeature(t, edited("five", "FIVE"));
  // `--amend` keeps the author and the author date, which is what finds a candidate. The
  // replay then shows the change that the amend added.
  run(repo, "git", ["switch", "-q", "server"]);
  run(repo, "sh", ["-c", "echo extra > extra.txt && git add extra.txt"]);
  run(repo, "git", ["commit", "-q", "--amend", "--no-edit"], OTHER);
  run(repo, "git", ["switch", "-q", "feature"]);
  amendFile(repo, "notes.txt", edited("five", "5"), "feat: edit the notes");

  assert.deepEqual(await inspect(), {
    lost: ["feat: edit the notes by Test Dev"],
    copies: [],
  });
});
