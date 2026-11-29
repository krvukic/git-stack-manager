/**
 * The questions that the webview asks about a render model that it already holds.
 *
 * The webview derives selection, the rebase menu's count, the submit target, and the message
 * that the editor opens with from rows and not from git, so a hand-built model is the
 * fixture. The rows here are the shapes that the real model produces: one commit per branch,
 * and a fork where one commit has two children.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  amendTargets,
  commitsInOrder,
  countDescendants,
  findCommit,
  gotoTarget,
  rebaseRefusal,
  splitMessage,
  stackBaseSha,
  stackBranchesUpTo,
  stackStop,
  submitMode,
  submitTarget,
  truncate,
} from "../src/webview/model/commits.mts";
import { present } from "./present.mjs";

/** @typedef {import("#ui/renderModel").RenderModel} RenderModel */
/** @typedef {import("#ui/renderModel").UIBranch} UIBranch */
/** @typedef {import("#ui/renderModel").UICommit} UICommit */

/**
 * @param {string} sha
 * @param {string[]} parents
 * @param {string[]} [branches]
 * @returns {Extract<import("#ui/renderModel").Row, { type: "commit" }>}
 */
function commitRow(sha, parents, branches = []) {
  return {
    type: "commit",
    commit: {
      sha,
      shortSha: sha.slice(0, 8),
      subject: `subject ${sha}`,
      body: `subject ${sha}`,
      branches,
      branchDetails: branches.map(
        name =>
          /** @type {UIBranch} */ ({
            name,
            sync: null,
            pullRequest: null,
          })
      ),
      parents,
      isHead: false,
      isMine: true,
      authorName: "Test Dev",
      authorEmail: "dev@example.com",
      date: "2026-01-01T00:00:00Z",
    },
  };
}

const MODEL = /** @type {RenderModel} */ ({
  rows: [
    commitRow("aa", ["bb"]),
    commitRow("bb", ["tt"]),
    { type: "trunk-tip", sha: "tt" },
  ],
});

test("a commit is found by sha, and an absent one yields null", () => {
  assert.equal(present(findCommit(MODEL, "aa"), "the commit aa").sha, "aa");
  assert.equal(findCommit(MODEL, "nope"), null);
});

test("navigation order covers the commits and skips the rest", () => {
  assert.deepEqual(
    commitsInOrder(MODEL).map(commit => commit.sha),
    ["aa", "bb"]
  );
});

/** What the rebase menu's "this commit + N above" counts. */
test("descendants count the commit itself and everything above it", () => {
  assert.equal(countDescendants(MODEL, "aa"), 1);
  assert.equal(countDescendants(MODEL, "bb"), 2);
});

test("descendants follow every branch of a fork", () => {
  const forked = /** @type {RenderModel} */ ({
    rows: [
      commitRow("a2", ["a1"]),
      commitRow("a1", ["bs"]),
      commitRow("b1", ["bs"]),
      { type: "base", sha: "bs" },
    ],
  });
  assert.equal(countDescendants(forked, "bs"), 4);
  assert.equal(countDescendants(forked, "a1"), 2);
});

/**
 * A three-commit stack beside a one-commit one, both on the same base:
 *
 *   s3 → s2 → s1 → bs      o1 → bs
 */
const TWO_STACKS = /** @type {RenderModel} */ ({
  rows: [
    commitRow("s3", ["s2"]),
    commitRow("s2", ["s1"]),
    commitRow("s1", ["bs"]),
    commitRow("o1", ["bs"]),
    { type: "base", sha: "bs" },
  ],
});

/** @param {string} sha */
function inTwoStacks(sha) {
  return present(findCommit(TWO_STACKS, sha), `the commit ${sha}`);
}

/** The cases that dim a rebase entry before the click. The host refuses the same two after it. */
test("a rebase onto a commit that would move with it is refused", () => {
  assert.equal(
    rebaseRefusal(TWO_STACKS, inTwoStacks("s1"), "s3"),
    "moves-destination"
  );
  assert.equal(
    rebaseRefusal(TWO_STACKS, inTwoStacks("s2"), "s2"),
    "moves-destination"
  );
});

test("a rebase onto the commit's own parent is refused as already there", () => {
  assert.equal(
    rebaseRefusal(TWO_STACKS, inTwoStacks("s2"), "s1"),
    "already-there"
  );
  assert.equal(
    rebaseRefusal(TWO_STACKS, inTwoStacks("o1"), "bs"),
    "already-there"
  );
});

test("a rebase onto another stack, or onto an ancestor further down, is allowed", () => {
  assert.equal(rebaseRefusal(TWO_STACKS, inTwoStacks("s1"), "o1"), null);
  assert.equal(rebaseRefusal(TWO_STACKS, inTwoStacks("o1"), "s3"), null);
  // Skips s2, which stays on s1 under its own branch.
  assert.equal(rebaseRefusal(TWO_STACKS, inTwoStacks("s3"), "s1"), null);
});

test("the stack base is the first ancestor that is not a local commit", () => {
  assert.equal(stackBaseSha(TWO_STACKS, inTwoStacks("s3")), "bs");
  assert.equal(stackBaseSha(TWO_STACKS, inTwoStacks("o1")), "bs");
  const rootless = /** @type {RenderModel} */ ({ rows: [commitRow("r1", [])] });
  assert.equal(
    stackBaseSha(
      rootless,
      present(findCommit(rootless, "r1"), "the commit r1")
    ),
    null
  );
});

/** The overlay's amend picker, which may offer only commits that the working copy is based on. */
test("amend targets run from HEAD down its first parents", () => {
  const head = commitRow("a2", ["a1"]);
  head.commit.isHead = true;
  const forked = /** @type {RenderModel} */ ({
    rows: [
      commitRow("b1", ["a1"]),
      head,
      commitRow("a1", ["bs"]),
      { type: "base", sha: "bs" },
    ],
  });
  const targets = amendTargets(forked).map(commit => commit.sha);
  assert.equal(targets.length, 2);
  assert.deepEqual(targets, ["a2", "a1"]);
});

test("nothing can be amended into when HEAD is not a local commit", () => {
  assert.equal(amendTargets(MODEL).length, 0);
});

test("text shorter than the limit is left whole, and a cut is marked", () => {
  assert.equal(truncate("short", 10), "short");
  assert.equal(truncate("a longer subject", 10), "a longer …");
  assert.equal(truncate(null, 10), "");
});

test("a commit with no branch cannot be submitted", () => {
  assert.equal(submitTarget(commitRow("aa", []).commit), null);
});

/**
 * A commit can carry several pills, and a second submit has to update the pull request that
 * exists. It must not open a second pull request under another branch name on the same commit.
 */
test("submit prefers the branch that already has a pull request", () => {
  const commit = /** @type {UICommit} */ ({
    branchDetails: [
      { name: "plain", sync: null, pullRequest: null },
      {
        name: "has-pr",
        sync: null,
        pullRequest: { number: 7 },
      },
    ],
  });
  assert.equal(present(submitTarget(commit), "a submit target").name, "has-pr");
});

test("submit falls back to the first branch when none has a pull request", () => {
  const commit = /** @type {UICommit} */ ({
    branchDetails: [
      { name: "first", sync: null, pullRequest: null },
      { name: "second", sync: null, pullRequest: null },
    ],
  });
  assert.equal(present(submitTarget(commit), "a submit target").name, "first");
});

/**
 * A commit carrying `branches`, and the worktree holding each of them.
 *
 * @param {string[]} branches
 * @param {Record<string, string>} [heldBy]
 * @returns {UICommit}
 */
function commitWithBranches(branches, heldBy = {}) {
  return /** @type {UICommit} */ ({
    sha: "abcdef1234567890",
    shortSha: "abcdef12",
    branches,
    branchDetails: branches.map(
      name =>
        /** @type {UIBranch} */ ({
          name,
          sync: null,
          pullRequest: null,
          tracksTrunk: false,
          worktree: heldBy[name] ?? null,
        })
    ),
  });
}

test("Goto on a commit with one branch checks that branch out", () => {
  assert.deepEqual(gotoTarget(commitWithBranches(["mask-utils"])), {
    ref: "mask-utils",
    detach: false,
    heldBy: null,
  });
});

/**
 * A commit that no branch points at is reachable only by its sha, and `detach` makes the
 * message report that. Without that report, the reader is on a HEAD that no branch follows,
 * and no ref reaches the next commit that they make.
 */
test("a branchless commit is reached by its sha, which detaches HEAD", () => {
  assert.deepEqual(gotoTarget(commitWithBranches([])), {
    ref: "abcdef1234567890",
    detach: true,
    heldBy: null,
  });
});

/** Nothing distinguishes two pills, so a choice of either would be a guess. */
test("Goto on a commit with several branches detaches and does not pick one of them", () => {
  const target = gotoTarget(commitWithBranches(["first", "second"]));
  assert.equal(target.ref, "abcdef1234567890");
  assert.equal(target.detach, true);
});

/**
 * Git allows a branch in one worktree only, so this checkout cannot succeed. The row's
 * disabled button and the keyboard path both report the directory. Letting the click through
 * produced git's own refusal as a red message.
 */
test("Goto on a branch that another worktree holds reports that worktree's directory", () => {
  assert.deepEqual(
    gotoTarget(commitWithBranches(["main"], { main: "/work/other-worktree" })),
    { ref: "main", detach: false, heldBy: "/work/other-worktree" }
  );
});

/** A worktree holds a branch, not a commit, so the detaching path is never blocked. */
test("a held branch among several does not block the detached checkout", () => {
  const target = gotoTarget(
    commitWithBranches(["held", "free"], { held: "/work/other-worktree" })
  );
  assert.equal(target.detach, true);
  assert.equal(target.heldBy, null);
});

/** git's `body` repeats the subject, so the editor would open with it printed twice. */
test("the editor's description drops the subject git repeats", () => {
  assert.deepEqual(
    splitMessage(
      /** @type {UICommit} */ ({
        subject: "feat: add words",
        body: "feat: add words\n\nwhy",
      })
    ),
    { subject: "feat: add words", body: "why" }
  );
});

test("a body that does not repeat the subject is left alone", () => {
  assert.deepEqual(
    splitMessage(
      /** @type {UICommit} */ ({ subject: "subject", body: "unrelated" })
    ),
    { subject: "subject", body: "unrelated" }
  );
});

/**
 * Submit stack names every branch that it will push, so the walk has to match the host's
 * walk. A commit without a branch in between is skipped, not treated as the stack's bottom.
 */
test("submit stack lists the branches below, bottom first, past a branchless commit", () => {
  const model = /** @type {RenderModel} */ ({
    rows: [
      commitRow("top", ["mid"], ["upper"]),
      commitRow("mid", ["low"]),
      commitRow("low", ["tt"], ["lower"]),
      { type: "trunk-tip", sha: "tt" },
    ],
  });
  const top = present(findCommit(model, "top"), "the top commit");
  const low = present(findCommit(model, "low"), "the low commit");
  assert.deepEqual(stackBranchesUpTo(model, top), ["lower", "upper"]);
  assert.deepEqual(
    stackBranchesUpTo(model, low),
    ["lower"],
    "a bottom layer has nothing below it, so the menu offers no stack submit"
  );
});

/**
 * @param {string | null} state
 * @returns {UIBranch}
 */
function branchWithPullRequest(state) {
  return /** @type {UIBranch} */ ({
    name: "feature",
    sync: null,
    pullRequest: state === null ? null : { number: 12, state },
  });
}

test("Submit updates an open pull request, refuses a closed one, and opens one beside a merged one", () => {
  assert.deepEqual(submitMode(branchWithPullRequest("OPEN")), {
    kind: "update",
    number: 12,
  });
  assert.deepEqual(submitMode(branchWithPullRequest("CLOSED")), {
    kind: "closed",
    number: 12,
  });
  assert.deepEqual(submitMode(branchWithPullRequest("MERGED")), {
    kind: "create",
  });
  assert.deepEqual(submitMode(branchWithPullRequest(null)), {
    kind: "create",
  });
});

test("Submit stack stops at the lowest layer whose pull request is closed", () => {
  const rows = [
    commitRow("top", ["mid"], ["upper"]),
    commitRow("mid", ["low"], ["middle"]),
    commitRow("low", ["tt"], ["lower"]),
  ];
  const model = /** @type {RenderModel} */ ({
    rows: [...rows, { type: "trunk-tip", sha: "tt" }],
  });
  /**
   * @param {number} index
   * @param {number} number
   */
  const close = (index, number) => {
    const detail = present(
      rows[index]?.commit.branchDetails?.[0],
      "the row's branch"
    );
    detail.pullRequest = /** @type {UIBranch["pullRequest"]} */ ({
      number,
      state: "CLOSED",
    });
  };
  const layers = ["lower", "middle", "upper"];
  assert.equal(stackStop(model, layers), null);

  close(1, 12);
  assert.deepEqual(stackStop(model, layers), {
    branch: "middle",
    number: 12,
    index: 1,
  });

  close(2, 9);
  assert.deepEqual(
    stackStop(model, layers),
    { branch: "lower", number: 9, index: 0 },
    "the walk goes bottom first, so the lowest closed layer is where it stops"
  );
});
