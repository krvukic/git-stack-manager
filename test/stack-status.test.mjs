/**
 * Whether a stack matches GitHub, and what to do next.
 *
 * `stackStatus` judges each branch by three commits: its local tip, the commit that the last
 * fetch or push left its remote-tracking ref on, and the head of its open pull request. The
 * cases below are the ones that a count of commits ahead and behind cannot tell apart, and
 * the status exists for them. A branch that is both ahead and behind also carries its
 * `divergence`, which the repository read works out from the commits.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { stackStatus } from "#github/stackStatus";
import { present } from "./present.mjs";

/** @typedef {import("#github/stackStatus").StackStatusLayer} StackStatusLayer */

/**
 * One branch, named by its three commits: `local`, what the last fetch left (`fetched`), and
 * the open pull request's head on GitHub (`github`).
 *
 * @param {string} branch
 * @param {{ local: string, fetched?: string | null, github?: string | null, ahead?: number, behind?: number, divergence?: StackStatusLayer["divergence"] }} commits
 * @returns {StackStatusLayer}
 */
function layer(
  branch,
  {
    local,
    fetched = null,
    github = null,
    ahead = 0,
    behind = 0,
    divergence = null,
  }
) {
  return {
    branch,
    sha: local,
    divergence,
    upstreamSha: fetched,
    sync: fetched
      ? {
          name: branch,
          upstream: `origin/${branch}`,
          ahead,
          behind,
          gone: false,
        }
      : null,
    pullRequest: github
      ? {
          number: 1,
          state: "OPEN",
          isDraft: false,
          title: "",
          url: "",
          headSha: github,
          reviewDecision: null,
          checks: null,
          stack: null,
        }
      : null,
  };
}

const IN_SYNC = { local: "a1", fetched: "a1", github: "a1" };

test("every branch at the commit that GitHub has is in sync, once the stack is linked", () => {
  const layers = [layer("a", IN_SYNC), layer("b", IN_SYNC)];
  assert.deepEqual(stackStatus(layers, true), {
    state: "in-sync",
    label: "in sync",
    meaning: "Every branch matches GitHub.",
    nextStep: "Nothing to do.",
  });
});

test("an in-sync stack that GitHub does not link is reported as unlinked", () => {
  const layers = [layer("a", IN_SYNC), layer("b", IN_SYNC)];
  const status = stackStatus(layers, false);
  assert.equal(status.state, "unlinked");
  assert.equal(
    status.meaning,
    "The pull requests are not linked as a stack on GitHub."
  );
  assert.equal(status.nextStep, "Link stack links them.");
});

test("a stack that nobody pushed is reported as not on GitHub yet", () => {
  const status = stackStatus(
    [layer("a", { local: "a1" }), layer("b", { local: "b1" })],
    false
  );
  assert.equal(status.state, "unpushed");
  assert.equal(status.meaning, "The stack is not on GitHub yet.");
  assert.equal(status.nextStep, "Submit stack pushes it.");
});

test("a rebased branch is a local change, though it is both ahead and behind", () => {
  // A count gets this case wrong. GitHub has not moved since the last fetch, so only this
  // checkout rewrote the branch, and a push would lose nothing on GitHub.
  const rebased = layer("b", {
    local: "b2",
    fetched: "b1",
    github: "b1",
    ahead: 1,
    behind: 1,
  });
  const status = stackStatus([layer("a", IN_SYNC), rebased], true);
  assert.equal(status.state, "local");
  assert.equal(
    status.meaning,
    "Branches have local commits that are not on GitHub."
  );
  assert.equal(status.nextStep, "Submit stack pushes them.");
});

test("a pull request head that moved since the last fetch means GitHub is newer", () => {
  // Nothing was fetched: the branch still matches its remote-tracking ref. Only the pull
  // request head, from the query that draws the badges, shows that GitHub moved.
  const stale = layer("b", { local: "b1", fetched: "b1", github: "b2" });
  const status = stackStatus([layer("a", IN_SYNC), stale], true);
  assert.equal(status.state, "remote");
  assert.equal(status.meaning, "GitHub has newer commits on the branches.");
  assert.equal(
    status.nextStep,
    "Take GitHub's version moves the local branches to them."
  );
});

test("commits fetched and not yet taken also mean GitHub is newer", () => {
  const behind = layer("b", {
    local: "b1",
    fetched: "b2",
    github: "b2",
    behind: 1,
  });
  assert.equal(
    stackStatus([layer("a", IN_SYNC), behind], true).state,
    "remote"
  );
});

test("a branch that moved here and on GitHub, before any fetch, is reported as GitHub moved", () => {
  // All three commits differ, and GitHub's commits are not in this repository to inspect.
  // Submit stack fetches them.
  const moved = layer("b", {
    local: "b2",
    fetched: "b1",
    github: "b3",
    ahead: 1,
    behind: 1,
  });
  const status = stackStatus([layer("a", IN_SYNC), moved], true);
  assert.equal(status.state, "moved");
  assert.equal(status.label, "GitHub moved");
  assert.equal(
    status.meaning,
    "GitHub changed the branches since the last fetch."
  );
  assert.equal(
    status.nextStep,
    "Submit stack fetches them first, and pushes only when no GitHub commit would be lost."
  );
});

/** A branch rebased here after the fetch brought in GitHub's own rewrite of it. */
const FETCHED_AND_REBASED = {
  local: "b2",
  fetched: "b3",
  github: "b3",
  ahead: 1,
  behind: 1,
};

test("GitHub's restack under a local rebase is still to submit, and the next step names whose commits are kept", () => {
  const restacked = layer("b", {
    ...FETCHED_AND_REBASED,
    divergence: "copies",
  });
  const status = stackStatus([layer("a", IN_SYNC), restacked], true);
  assert.equal(status.state, "restacked");
  assert.equal(status.label, "to submit");
  assert.equal(status.meaning, "GitHub restacked the branches after a merge.");
  assert.equal(
    status.nextStep,
    "Submit stack pushes the local commits. Take GitHub's version keeps GitHub's commits instead."
  );
});

test("a commit that only GitHub has is reported as both changed", () => {
  const both = layer("b", { ...FETCHED_AND_REBASED, divergence: "foreign" });
  const status = stackStatus([layer("a", IN_SYNC), both], true);
  assert.equal(status.state, "both");
  assert.equal(
    status.meaning,
    "Branches changed locally, and GitHub has commits on them that are not local."
  );
  assert.equal(
    status.nextStep,
    "Take GitHub's version, or rebase each branch onto GitHub's branch."
  );
});

test("the states are reported in the order that Submit stack resolves them", () => {
  const local = layer("a", {
    local: "a2",
    fetched: "a1",
    github: "a1",
    ahead: 1,
  });
  const restacked = layer("b", {
    ...FETCHED_AND_REBASED,
    divergence: "copies",
  });
  const newer = layer("c", { local: "c1", fetched: "c1", github: "c2" });
  const both = layer("d", { ...FETCHED_AND_REBASED, divergence: "foreign" });
  const moved = layer("e", {
    local: "e2",
    fetched: "e1",
    github: "e3",
    ahead: 1,
    behind: 1,
  });
  const order = [local, restacked, newer, both, moved];
  assert.deepEqual(
    order.map((_, index) => stackStatus(order.slice(index), true).state),
    ["local", "restacked", "remote", "both", "moved"]
  );
});

test("local changes are reported before the others, and a never-pushed branch counts as one", () => {
  const layers = [
    layer("a", { local: "a2", fetched: "a1", github: "a1", ahead: 1 }),
    layer("b", { local: "b1", fetched: "b1", github: "b2" }),
    layer("c", { local: "c1" }),
  ];
  const status = stackStatus(layers, false);
  // The never-pushed branch and the amended one are both for Submit stack.
  assert.equal(status.state, "local");
});

test("without a pull request, the status relies on the counts from the last fetch", () => {
  const ahead = layer("b", { local: "b2", fetched: "b1", ahead: 1 });
  const diverged = layer("b", {
    local: "b2",
    fetched: "b3",
    ahead: 1,
    behind: 1,
  });
  const base = layer("a", { local: "a1", fetched: "a1" });
  assert.equal(stackStatus([base, ahead], false).state, "local");
  // The counts show that both sides moved, and the divergence shows what GitHub's side holds.
  assert.equal(stackStatus([base, diverged], false).state, "local");
  assert.equal(
    stackStatus([base, { ...diverged, divergence: "foreign" }], false).state,
    "both"
  );
});

test("a closed pull request is reported before the rest, because Submit stack stops at it", () => {
  // b moved here too, which alone would make the status read "Submit stack pushes them".
  // Submit stack refuses b, so that sentence would point the reader at a button that does
  // nothing for b.
  const moved = layer("b", { local: "b2", fetched: "b1", ahead: 1 });
  const closed = {
    ...moved,
    pullRequest: {
      ...present(layer("x", IN_SYNC).pullRequest, "a pull request"),
      number: 12,
      state: "CLOSED",
    },
  };
  const status = stackStatus([layer("a", IN_SYNC), closed], false);
  assert.deepEqual(status, {
    state: "closed",
    label: "pull request closed",
    meaning: "Pull request #12 for b is closed. Submit stack stops below it.",
    nextStep:
      "Reopen it on GitHub, or right-click the commit and choose Submit as new pull request.",
  });
});
