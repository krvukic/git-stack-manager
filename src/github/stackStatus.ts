/**
 * stackStatus — what a stack's state against GitHub means, and what to do next.
 *
 * A per-branch sync badge counts commits, and a count cannot tell a rebase from a teammate's
 * push: both leave a branch ahead and behind. Three commits can. For each branch this compares
 * its local tip, the commit its remote-tracking ref was left on by the last fetch or push, and
 * the head of its open pull request, which is the newest thing known about GitHub:
 *
 *   - The tip is what GitHub has: in sync.
 *   - GitHub has not moved since the last fetch, and the tip has: only the local branch moved,
 *     which is what a rebase or an amend leaves.
 *   - GitHub moved and the tip did not: GitHub is newer.
 *   - Both moved: both changed.
 *
 * None of this fetches. The remote-tracking commit comes from the repository read, and the
 * pull request head from the query that already draws the badges.
 */
import { BranchSync } from "#git/snapshot";
import { PullRequestStatus } from "#github/pullRequests";

/** One branch of a stack, bottom first, with the three commits the comparison needs. */
export type StackStatusLayer = {
  branch: string;
  /** The local tip. */
  sha: string;
  sync: BranchSync | null;
  /** The commit the branch's own remote-tracking ref is on, or null when it has none. */
  upstreamSha: string | null;
  pullRequest: PullRequestStatus | null;
};

export type StackState =
  "in-sync" | "unpushed" | "local" | "remote" | "both" | "unlinked" | "closed";

export type StackStatus = {
  state: StackState;
  /** A few words for the badge on the stack's top row. */
  label: string;
  /** What the state means. */
  meaning: string;
  /** The action that resolves it. */
  nextStep: string;
};

type LayerState = Exclude<StackState, "unlinked" | "closed">;

function layerState(layer: StackStatusLayer): LayerState {
  const head =
    layer.pullRequest?.state === "OPEN" && layer.pullRequest.headSha
      ? layer.pullRequest.headSha
      : null;
  const pushed = layer.upstreamSha;
  if (!head && !pushed) {
    return "unpushed";
  }
  if ((head ?? pushed) === layer.sha) {
    return "in-sync";
  }
  const ahead = layer.sync?.ahead ?? 0;
  const behind = layer.sync?.behind ?? 0;
  if (!head) {
    // No pull request to say what GitHub has now, so the last fetch is all there is.
    if (ahead && behind) {
      return "both";
    }
    return behind ? "remote" : "local";
  }
  if (!pushed) {
    // Pushed under another name, which leaves nothing to compare the pull request head with.
    return "local";
  }
  if (head !== pushed) {
    // GitHub moved since the last fetch.
    return layer.sha === pushed ? "remote" : "both";
  }
  // GitHub is where the last fetch left it. A tip that is only behind was never moved here:
  // the fetch brought in commits that the branch has not taken yet.
  return behind && !ahead ? "remote" : "local";
}

/**
 * The status of the stack `layers` make up.
 *
 * `linked` says whether GitHub links the stack's pull requests in this order, which only
 * matters once every branch is in sync: a stack with changes to push gets linked by the
 * Submit stack that pushes them.
 *
 * When several states apply, the first of these is reported: a closed pull request, nothing
 * pushed, local changes, GitHub newer, both changed. A closed pull request comes first because
 * Submit stack stops at it, which makes every later sentence's advice wrong for the branches
 * above it. Local changes come next because Submit stack resolves the most.
 */
export function stackStatus(
  layers: StackStatusLayer[],
  linked: boolean
): StackStatus {
  const closed = layers.find(layer => layer.pullRequest?.state === "CLOSED");
  if (closed?.pullRequest) {
    return {
      state: "closed",
      label: "pull request closed",
      meaning: `Pull request #${closed.pullRequest.number} for ${closed.branch} is closed. Submit stack stops below it.`,
      nextStep:
        "Reopen it on GitHub, or right-click the commit and choose Submit as new pull request.",
    };
  }
  const states = layers.map(layerState);
  if (states.every(state => state === "unpushed")) {
    return {
      state: "unpushed",
      label: "not on GitHub",
      meaning: "The stack is not on GitHub yet.",
      nextStep: "Submit stack pushes it.",
    };
  }
  if (states.includes("unpushed") || states.includes("local")) {
    return {
      state: "local",
      label: "to submit",
      meaning: "Branches have local commits that are not on GitHub.",
      nextStep: "Submit stack pushes them.",
    };
  }
  if (states.includes("remote")) {
    return {
      state: "remote",
      label: "GitHub is newer",
      meaning: "GitHub has newer commits on the branches.",
      nextStep: "Take GitHub's version moves the local branches to them.",
    };
  }
  if (states.includes("both")) {
    return {
      state: "both",
      label: "both changed",
      meaning:
        "Branches changed locally, and GitHub has commits on them that are not local.",
      nextStep:
        "Take GitHub's version, or rebase each branch onto GitHub's branch.",
    };
  }
  if (!linked) {
    return {
      state: "unlinked",
      label: "not linked",
      meaning: "The pull requests are not linked as a stack on GitHub.",
      nextStep: "Link stack links them.",
    };
  }
  return {
    state: "in-sync",
    label: "in sync",
    meaning: "Every branch matches GitHub.",
    nextStep: "Nothing to do.",
  };
}
